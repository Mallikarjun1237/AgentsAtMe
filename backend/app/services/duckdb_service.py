from __future__ import annotations

import csv
import io
import re
from pathlib import Path
from typing import Any

import duckdb
import openpyxl
from fastapi import HTTPException

from app.config import settings

FORBIDDEN_SQL_TOKENS = re.compile(
    r"\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|TRUNCATE|ATTACH|DETACH|"
    r"COPY|EXPORT|IMPORT|CALL|PRAGMA|LOAD|INSTALL|EXEC|EXECUTE|VACUUM|"
    r"READ_CSV|READ_CSV_AUTO|READ_PARQUET|READ_JSON|HTTPFS|PUT|GET)\b",
    re.IGNORECASE,
)


def sanitize_identifier(raw: str, fallback: str = "col") -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_]+", "_", raw.strip().lower()).strip("_")
    if not cleaned:
        cleaned = fallback
    if cleaned[0].isdigit():
        cleaned = f"c_{cleaned}"
    return cleaned[:60]


def department_duckdb_path(
    org_id: str,
    department_id: str,
    agent_id: str | None = None,
) -> Path:
    org_dir = settings.resolved_duckdb_dir / org_id
    org_dir.mkdir(parents=True, exist_ok=True)
    if agent_id:
        return org_dir / f"agent_{agent_id}.duckdb"
    return org_dir / f"{department_id}.duckdb"


def _infer_value(val: Any) -> Any:
    if val is None:
        return None
    if isinstance(val, (int, float, bool)):
        return val
    text = str(val).strip()
    if text == "":
        return None
    cleaned_num = text.replace(",", "")
    if re.fullmatch(r"-?\d+", cleaned_num):
        try:
            return int(cleaned_num)
        except Exception:
            pass
    if re.fullmatch(r"-?\d+\.\d+", cleaned_num):
        try:
            return float(cleaned_num)
        except Exception:
            pass
    return text


def _duck_type(values: list[Any]) -> str:
    non_null = [v for v in values if v is not None]
    if not non_null:
        return "VARCHAR"
    if all(isinstance(v, bool) for v in non_null):
        return "BOOLEAN"
    if all(isinstance(v, int) and not isinstance(v, bool) for v in non_null):
        return "BIGINT"
    if all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in non_null):
        return "DOUBLE"
    return "VARCHAR"


def _load_rows_into_duckdb(
    db_path: Path,
    table_name: str,
    raw_headers: list[str],
    raw_rows: list[list[Any]],
) -> dict[str, Any]:
    seen: dict[str, int] = {}
    headers: list[str] = []
    for idx, h in enumerate(raw_headers):
        base = sanitize_identifier(str(h or ""), fallback=f"col_{idx + 1}")
        count = seen.get(base, 0)
        seen[base] = count + 1
        headers.append(base if count == 0 else f"{base}_{count + 1}")

    typed_rows: list[list[Any]] = []
    for row in raw_rows:
        if all(cell is None or str(cell).strip() == "" for cell in row):
            continue
        padded = list(row) + [None] * max(0, len(headers) - len(row))
        typed_rows.append([_infer_value(padded[i]) for i in range(len(headers))])

    col_types: list[str] = []
    for col_idx in range(len(headers)):
        col_vals = [r[col_idx] for r in typed_rows]
        col_types.append(_duck_type(col_vals))

    normalized_rows: list[tuple[Any, ...]] = []
    for r in typed_rows:
        norm_row = []
        for idx, val in enumerate(r):
            if col_types[idx] == "VARCHAR" and val is not None:
                norm_row.append(str(val))
            elif col_types[idx] == "DOUBLE" and isinstance(val, int):
                norm_row.append(float(val))
            else:
                norm_row.append(val)
        normalized_rows.append(tuple(norm_row))

    conn = duckdb.connect(str(db_path))
    try:
        cols_ddl = ", ".join(f'"{col}" {dtype}' for col, dtype in zip(headers, col_types))
        conn.execute(f'DROP TABLE IF EXISTS "{table_name}"')
        conn.execute(f'CREATE TABLE "{table_name}" ({cols_ddl})')
        if normalized_rows:
            placeholders = ", ".join(["?"] * len(headers))
            conn.executemany(f'INSERT INTO "{table_name}" VALUES ({placeholders})', normalized_rows)
    finally:
        conn.close()

    schema_info = [
        {"column": col, "type": dtype} for col, dtype in zip(headers, col_types)
    ]
    return {
        "table_name": table_name,
        "schema": schema_info,
        "row_count": len(normalized_rows),
    }


def ingest_spreadsheet_bytes(
    *,
    org_id: str,
    department_id: str,
    filename: str,
    content: bytes,
    agent_id: str | None = None,
) -> dict[str, Any]:
    db_path = department_duckdb_path(org_id, department_id, agent_id=agent_id)
    ext = Path(filename).suffix.lower()
    base_table = sanitize_identifier(Path(filename).stem, fallback="sheet")

    if ext == ".csv":
        text = content.decode("utf-8-sig", errors="replace")
        reader = list(csv.reader(io.StringIO(text)))
        if not reader:
            raise HTTPException(status_code=400, detail="CSV file is empty")
        headers = reader[0]
        rows = reader[1:]
        info = _load_rows_into_duckdb(db_path, base_table, headers, rows)
        return {**info, "sheets": [info]}

    if ext == ".xlsx":
        wb = openpyxl.load_workbook(io.BytesIO(content), data_only=True, read_only=True)
        sheets_loaded = []
        for idx, sheet_name in enumerate(wb.sheetnames):
            ws = wb[sheet_name]
            all_rows = [list(r) for r in ws.iter_rows(values_only=True)]
            non_empty = [r for r in all_rows if any(c is not None and str(c).strip() != "" for c in r)]
            if not non_empty:
                continue
            headers = [str(c or f"col_{i+1}") for i, c in enumerate(non_empty[0])]
            data_rows = non_empty[1:]
            tbl = (
                base_table
                if idx == 0 and len(wb.sheetnames) == 1
                else sanitize_identifier(f"{base_table}_{sheet_name}")
            )
            sheets_loaded.append(_load_rows_into_duckdb(db_path, tbl, headers, data_rows))
        wb.close()
        if not sheets_loaded:
            raise HTTPException(status_code=400, detail="Excel workbook contains no tabular data")
        primary = sheets_loaded[0]
        return {
            "table_name": primary["table_name"],
            "schema": primary["schema"],
            "row_count": sum(s["row_count"] for s in sheets_loaded),
            "sheets": sheets_loaded,
        }

    raise HTTPException(status_code=400, detail=f"Unsupported spreadsheet format: {ext}")


def validate_readonly_sql(sql: str) -> str:
    cleaned = re.sub(r"--.*?$", "", sql, flags=re.MULTILINE)
    cleaned = re.sub(r"/\*.*?\*/", "", cleaned, flags=re.DOTALL).strip()
    if cleaned.endswith(";"):
        cleaned = cleaned[:-1].strip()
    if not cleaned:
        raise HTTPException(status_code=400, detail="SQL query cannot be empty")
    if ";" in cleaned:
        raise HTTPException(status_code=400, detail="Multiple SQL statements are not allowed")
    upper = cleaned.upper()
    if not (upper.startswith("SELECT ") or upper.startswith("WITH ")):
        raise HTTPException(
            status_code=400,
            detail="Only read-only SELECT or WITH queries are permitted on DuckDB tables",
        )
    match = FORBIDDEN_SQL_TOKENS.search(cleaned)
    if match:
        raise HTTPException(
            status_code=400,
            detail=f"Forbidden SQL keyword '{match.group(1)}' rejected by AST/read-only guard",
        )
    return cleaned


def execute_readonly_sql(
    *,
    org_id: str,
    department_id: str,
    sql: str,
    max_rows: int = 200,
    agent_id: str | None = None,
) -> dict[str, Any]:
    safe_sql = validate_readonly_sql(sql)
    db_path = department_duckdb_path(org_id, department_id, agent_id=agent_id)
    if not db_path.exists():
        raise HTTPException(
            status_code=404,
            detail="No spreadsheets ingested for this scope yet",
        )

    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        cursor = conn.execute(safe_sql)
        columns = [desc[0] for desc in (cursor.description or [])]
        fetched = cursor.fetchmany(max_rows)
        rows = [
            {col: (val.isoformat() if hasattr(val, "isoformat") else val) for col, val in zip(columns, r)}
            for r in fetched
        ]
        return {
            "sql": safe_sql,
            "columns": columns,
            "rows": rows,
            "row_count": len(rows),
        }
    except duckdb.Error as exc:
        raise HTTPException(status_code=400, detail=f"DuckDB SQL error: {exc}") from exc
    finally:
        conn.close()


def list_department_tables(
    org_id: str,
    department_id: str,
    agent_id: str | None = None,
) -> list[dict[str, Any]]:
    db_path = department_duckdb_path(org_id, department_id, agent_id=agent_id)
    if not db_path.exists():
        return []
    conn = duckdb.connect(str(db_path), read_only=True)
    try:
        tables = [r[0] for r in conn.execute("SHOW TABLES").fetchall()]
        result = []
        for tbl in tables:
            cols = conn.execute(f'DESCRIBE "{tbl}"').fetchall()
            count = conn.execute(f'SELECT COUNT(*) FROM "{tbl}"').fetchone()[0]
            result.append(
                {
                    "table_name": tbl,
                    "row_count": int(count),
                    "columns": [{"column": c[0], "type": c[1]} for c in cols],
                }
            )
        return result
    finally:
        conn.close()


def drop_spreadsheet_table(
    *,
    org_id: str,
    department_id: str,
    table_name: str,
    agent_id: str | None = None,
) -> None:
    db_path = department_duckdb_path(org_id, department_id, agent_id=agent_id)
    if not db_path.exists() or not table_name:
        return
    safe_tbl = sanitize_identifier(table_name)
    conn = duckdb.connect(str(db_path))
    try:
        conn.execute(f'DROP TABLE IF EXISTS "{safe_tbl}"')
    finally:
        conn.close()
