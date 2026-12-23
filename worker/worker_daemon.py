#!/usr/bin/env python3
"""
AgentsAtMe LAN Worker Daemon
Run this on any paired office PC or workstation to join the local compute mesh.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import math
import os
import platform
import re
import shutil
import signal
import socket
import statistics
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any

import duckdb
import httpx
import psutil


FORBIDDEN_SQL_TOKENS = re.compile(
    r"\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|TRUNCATE|ATTACH|DETACH|"
    r"COPY|EXPORT|IMPORT|CALL|PRAGMA|LOAD|INSTALL|EXEC|EXECUTE|VACUUM|"
    r"READ_CSV|READ_CSV_AUTO|READ_PARQUET|READ_JSON|HTTPFS|PUT|GET)\b",
    re.IGNORECASE,
)

_STOP_REQUESTED = False


def _handle_signal(_signum, _frame) -> None:
    global _STOP_REQUESTED
    _STOP_REQUESTED = True


def _local_ip() -> str:
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.connect(("10.255.255.255", 1))
        ip = sock.getsockname()[0]
        sock.close()
        return ip
    except Exception:
        return "127.0.0.1"


def discover_master_mdns(timeout: float = 4.0) -> str | None:
    try:
        from zeroconf import ServiceBrowser, Zeroconf

        found: list[str] = []

        class Listener:
            def add_service(self, zc: Zeroconf, type_: str, name: str) -> None:
                info = zc.get_service_info(type_, name)
                if info and info.addresses:
                    ip = socket.inet_ntoa(info.addresses[0])
                    found.append(f"http://{ip}:{info.port}")

            def update_service(self, zc: Zeroconf, type_: str, name: str) -> None:
                pass

            def remove_service(self, zc: Zeroconf, type_: str, name: str) -> None:
                pass

        zc = Zeroconf()
        ServiceBrowser(zc, "_sovereignforge._tcp.local.", Listener())
        time.sleep(timeout)
        zc.close()
        return found[0] if found else None
    except Exception:
        return None


def probe_gpu_info() -> tuple[str, float]:
    if shutil.which("nvidia-smi"):
        try:
            proc = subprocess.run(
                ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
                capture_output=True,
                text=True,
                timeout=2.0,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                first_line = proc.stdout.strip().splitlines()[0]
                parts = [p.strip() for p in first_line.split(",")]
                gpu_name = parts[0]
                vram_gb = round(float(parts[1]) / 1024.0, 2) if len(parts) > 1 else 0.0
                return gpu_name, vram_gb
        except Exception:
            pass
    if platform.system() == "Darwin" and platform.machine() == "arm64":
        return "Apple Silicon Unified Memory", 0.0
    return "CPU-Only", 0.0


def probe_local_ollama(ollama_url: str) -> list[str]:
    try:
        resp = httpx.get(f"{ollama_url.rstrip('/')}/api/tags", timeout=1.5)
        if resp.status_code == 200:
            data = resp.json()
            return [m["name"] for m in data.get("models", []) if "name" in m]
    except Exception:
        pass
    return []


def benchmark_local_ollama(ollama_url: str, models: list[str]) -> float:
    if not models:
        return 0.0
    try:
        start = time.perf_counter()
        resp = httpx.post(
            f"{ollama_url.rstrip('/')}/api/generate",
            json={
                "model": models[0],
                "prompt": "Reply with OK.",
                "stream": False,
                "options": {"num_predict": 8},
            },
            timeout=12.0,
        )
        elapsed = max(time.perf_counter() - start, 0.01)
        if resp.status_code == 200:
            data = resp.json()
            eval_count = data.get("eval_count")
            eval_dur_ns = data.get("eval_duration")
            if eval_count and eval_dur_ns:
                return round(float(eval_count) / (float(eval_dur_ns) / 1e9), 1)
            return round(8.0 / elapsed, 1)
    except Exception:
        pass
    return 0.0


def collect_telemetry(ollama_url: str, idle_only: bool) -> dict[str, Any]:
    mem = psutil.virtual_memory()
    cpu_pct = psutil.cpu_percent(interval=0.15)
    models = probe_local_ollama(ollama_url)
    gpu_name, vram_gb = probe_gpu_info()
    return {
        "cpu_cores": psutil.cpu_count(logical=True) or 1,
        "ram_total_gb": round(mem.total / (1024**3), 2),
        "ram_free_gb": round(mem.available / (1024**3), 2),
        "cpu_load_pct": round(float(cpu_pct), 1),
        "gpu_name": gpu_name if not models or gpu_name != "CPU-Only" else "Local Ollama Ready",
        "vram_gb": vram_gb,
        "loaded_models": models,
        "is_busy_user": idle_only and cpu_pct > 65.0,
    }


def _hashed_embedding(text: str, dims: int = 64) -> list[float]:
    vec = [0.0] * dims
    tokens = re.findall(r"[a-zA-Z0-9_]+", text.lower())
    for token in tokens:
        if len(token) <= 1:
            continue
        digest = hashlib.sha256(token.encode("utf-8")).hexdigest()
        idx = int(digest[:8], 16) % dims
        sign = 1.0 if int(digest[8:10], 16) % 2 == 0 else -1.0
        vec[idx] += sign
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [round(v / norm, 5) for v in vec]


def _validate_readonly_sql(sql: str) -> str:
    cleaned = re.sub(r"--.*?$", "", sql, flags=re.MULTILINE)
    cleaned = re.sub(r"/\*.*?\*/", "", cleaned, flags=re.DOTALL).strip()
    if cleaned.endswith(";"):
        cleaned = cleaned[:-1].strip()
    if not cleaned or ";" in cleaned:
        raise ValueError("Only a single non-empty SQL statement is allowed")
    upper = cleaned.upper()
    if not (upper.startswith("SELECT ") or upper.startswith("WITH ")):
        raise ValueError("Only read-only SELECT or WITH queries are permitted")
    match = FORBIDDEN_SQL_TOKENS.search(cleaned)
    if match:
        raise ValueError(f"Forbidden SQL keyword '{match.group(1)}'")
    return cleaned


def _extract_docx_with_tables(raw_bytes: bytes) -> str:
    from docx import Document

    doc = Document(io.BytesIO(raw_bytes))
    blocks: list[str] = []
    for para in doc.paragraphs:
        if para.text.strip():
            blocks.append(para.text.strip())
    for table in doc.tables:
        rows_md = []
        for r_idx, row in enumerate(table.rows):
            cells = [c.text.strip().replace("\n", " ") for c in row.cells]
            rows_md.append("| " + " | ".join(cells) + " |")
            if r_idx == 0:
                rows_md.append("| " + " | ".join(["---"] * len(cells)) + " |")
        if rows_md:
            blocks.append("\n".join(rows_md))
    return "\n\n".join(blocks)


def execute_task(task: dict[str, Any], ollama_url: str) -> dict[str, Any]:
    task_type = task["task_type"]
    payload = task.get("payload_json", {})

    if task_type == "OCR_EXTRACT":
        raw_b64 = payload.get("file_b64", "")
        filename = payload.get("filename", "doc.txt")
        raw_bytes = base64.b64decode(raw_b64) if raw_b64 else b""
        ext = Path(filename).suffix.lower()
        pages: list[dict[str, Any]] = []
        if ext == ".pdf":
            from pypdf import PdfReader

            reader = PdfReader(io.BytesIO(raw_bytes))
            total = len(reader.pages)
            p_start = max(1, int(payload.get("page_start", 1)))
            p_end = min(total, int(payload.get("page_end", total)))
            for page_num in range(p_start, p_end + 1):
                text = (reader.pages[page_num - 1].extract_text() or "").strip()
                pages.append({"page": page_num, "text": text})
        elif ext == ".docx":
            pages.append({"page": 1, "text": _extract_docx_with_tables(raw_bytes)})
        else:
            pages.append({"page": 1, "text": raw_bytes.decode("utf-8", errors="replace")})
        return {"filename": filename, "pages": pages, "page_count": len(pages)}

    if task_type == "DOC_CHUNK_EMBED":
        texts: list[str] = payload.get("texts", [])
        model = payload.get("embed_model", "nomic-embed-text")
        vectors: list[list[float]] = []
        used_backend = "deterministic_hash_64"
        try:
            for item in texts:
                r = httpx.post(
                    f"{ollama_url.rstrip('/')}/api/embeddings",
                    json={"model": model, "prompt": item},
                    timeout=5.0,
                )
                if r.status_code == 200 and "embedding" in r.json():
                    vectors.append(r.json()["embedding"])
                    used_backend = f"ollama:{model}"
                else:
                    vectors.append(_hashed_embedding(item))
        except Exception:
            vectors = [_hashed_embedding(item) for item in texts]
        return {"embeddings": vectors, "count": len(vectors), "backend": used_backend}

    if task_type == "DUCKDB_ANALYTICS":
        safe_sql = _validate_readonly_sql(str(payload.get("sql", "")))
        duck_b64 = payload.get("duckdb_b64")
        if duck_b64:
            raw_db = base64.b64decode(duck_b64)
            with tempfile.NamedTemporaryFile(suffix=".duckdb", delete=False) as tf:
                tf.write(raw_db)
                temp_path = tf.name
            try:
                conn = duckdb.connect(temp_path, read_only=True)
                try:
                    cur = conn.execute(safe_sql)
                    columns = [d[0] for d in (cur.description or [])]
                    rows = [
                        {c: (v.isoformat() if hasattr(v, "isoformat") else v) for c, v in zip(columns, r)}
                        for r in cur.fetchmany(200)
                    ]
                    return {"sql": safe_sql, "columns": columns, "rows": rows, "row_count": len(rows)}
                finally:
                    conn.close()
            finally:
                try:
                    os.unlink(temp_path)
                except OSError:
                    pass

        inline_rows = payload.get("rows", [])
        table_name = re.sub(r"[^a-zA-Z0-9_]", "_", str(payload.get("table_name", "dataset")))
        conn = duckdb.connect(":memory:")
        try:
            if inline_rows:
                cols = list(inline_rows[0].keys())
                cols_sql = ", ".join(f'"{c}" VARCHAR' for c in cols)
                conn.execute(f'CREATE TABLE "{table_name}" ({cols_sql})')
                placeholders = ", ".join(["?"] * len(cols))
                conn.executemany(
                    f'INSERT INTO "{table_name}" VALUES ({placeholders})',
                    [tuple(str(r.get(c, "")) for c in cols) for r in inline_rows],
                )
            cur = conn.execute(safe_sql)
            columns = [d[0] for d in (cur.description or [])]
            rows = [dict(zip(columns, r)) for r in cur.fetchmany(200)]
            return {"sql": safe_sql, "columns": columns, "rows": rows, "row_count": len(rows)}
        finally:
            conn.close()

    if task_type == "ML_TRAIN_PREDICT":
        rows: list[dict[str, Any]] = payload.get("rows", [])
        column = str(payload.get("target_column", "amount"))
        values: list[tuple[int, float]] = []
        for idx, row in enumerate(rows):
            try:
                values.append((idx, float(row[column])))
            except Exception:
                continue
        if len(values) < 3:
            return {"anomalies": [], "mean": 0.0, "stdev": 0.0, "checked": len(values)}
        nums = [v for _, v in values]
        mean = statistics.mean(nums)
        stdev = statistics.pstdev(nums) or 1.0
        anomalies = [
            {"row_index": idx, "value": val, "z_score": round((val - mean) / stdev, 2)}
            for idx, val in values
            if abs(val - mean) / stdev >= 2.0
        ]
        return {
            "target_column": column,
            "mean": round(mean, 2),
            "stdev": round(stdev, 2),
            "anomalies": anomalies,
            "checked": len(values),
        }

    if task_type == "LLM_INFERENCE":
        prompt = payload.get("prompt", "")
        model = payload.get("model", "qwen3:8b")
        resp = httpx.post(
            f"{ollama_url.rstrip('/')}/api/generate",
            json={"model": model, "prompt": prompt, "stream": False},
            timeout=60.0,
        )
        resp.raise_for_status()
        data = resp.json()
        return {"response": data.get("response", ""), "model": model}

    return {"note": f"No-op completed for {task_type}", "payload": payload}


def _cred_file_for(node_name: str) -> Path:
    safe = re.sub(r"[^a-zA-Z0-9._-]+", "_", node_name)
    return Path.home() / f".sovereignforge_worker_{safe}.json"


def register_or_resume(
    client: httpx.Client,
    *,
    master_url: str,
    node_name: str,
    token: str | None,
    ollama_url: str,
    idle_only: bool,
    skip_benchmark: bool,
) -> tuple[str, str, float]:
    cred_path = _cred_file_for(node_name)
    tele = collect_telemetry(ollama_url, idle_only)
    tok_s = 0.0 if skip_benchmark else benchmark_local_ollama(ollama_url, tele["loaded_models"])

    if not token and cred_path.exists():
        saved = json.loads(cred_path.read_text(encoding="utf-8"))
        if saved.get("master_url") == master_url:
            headers = {"X-Worker-Id": saved["worker_id"], "X-Worker-Secret": saved["worker_secret"]}
            hb = {
                "ram_free_gb": tele["ram_free_gb"],
                "cpu_load_pct": tele["cpu_load_pct"],
                "loaded_models": tele["loaded_models"],
                "benchmark_tok_s": tok_s,
                "is_busy_user": tele["is_busy_user"],
            }
            resp = client.post(f"{master_url}/api/cluster/workers/heartbeat", json=hb, headers=headers)
            if resp.status_code == 200:
                print(f"[Worker '{node_name}'] Resumed existing session ({saved['worker_id'][:8]}).")
                return saved["worker_id"], saved["worker_secret"], tok_s

    if not token:
        raise SystemExit("No saved worker credentials for this Master; pass --token <PAIRING_TOKEN>.")

    caps = ["OCR_EXTRACT", "DOC_CHUNK_EMBED", "DUCKDB_ANALYTICS", "ML_TRAIN_PREDICT"]
    if tele["loaded_models"]:
        caps.append("LLM_INFERENCE")

    reg_payload = {
        "pairing_token": token,
        "node_name": node_name,
        "hostname": socket.gethostname(),
        "ip_address": _local_ip(),
        "os_platform": f"{platform.system()} {platform.release()}",
        "cpu_cores": tele["cpu_cores"],
        "ram_total_gb": tele["ram_total_gb"],
        "ram_free_gb": tele["ram_free_gb"],
        "cpu_load_pct": tele["cpu_load_pct"],
        "gpu_name": tele["gpu_name"],
        "vram_gb": tele["vram_gb"],
        "benchmark_tok_s": tok_s,
        "loaded_models": tele["loaded_models"],
        "capabilities": caps,
        "idle_only": idle_only,
    }
    reg_resp = client.post(f"{master_url}/api/cluster/workers/register", json=reg_payload)
    reg_resp.raise_for_status()
    reg_data = reg_resp.json()
    worker_id = reg_data["worker"]["id"]
    worker_secret = reg_data["worker_secret"]

    cred_path.write_text(
        json.dumps({"master_url": master_url, "worker_id": worker_id, "worker_secret": worker_secret}),
        encoding="utf-8",
    )
    return worker_id, worker_secret, tok_s


def main() -> None:
    signal.signal(signal.SIGINT, _handle_signal)
    signal.signal(signal.SIGTERM, _handle_signal)

    parser = argparse.ArgumentParser(description="AgentsAtMe LAN Worker Daemon")
    parser.add_argument("--master", help="Master URL, e.g. http://192.168.1.20:8000")
    parser.add_argument("--discover", action="store_true", help="Auto-discover Master over LAN via mDNS")
    parser.add_argument("--token", help="Pairing token from Cluster Monitor (optional if resuming)")
    parser.add_argument("--name", default=socket.gethostname(), help="Worker display name")
    parser.add_argument("--ollama", default="http://127.0.0.1:11434", help="Local Ollama URL")
    parser.add_argument("--idle-only", action="store_true", help="Skip tasks when laptop CPU > 65%%")
    parser.add_argument("--skip-benchmark", action="store_true", help="Skip startup Ollama tok/s probe")
    parser.add_argument("--pause-file", default=str(Path.home() / ".sovereignforge_pause"))
    args = parser.parse_args()

    master_url = args.master
    if not master_url and args.discover:
        print("[Worker] Discovering Master over LAN via mDNS...")
        master_url = discover_master_mdns()
    if not master_url:
        raise SystemExit("Provide --master http://<IP>:8000 or --discover")
    master_url = master_url.rstrip("/")

    client = httpx.Client(timeout=20.0)
    worker_id, worker_secret, tok_s = register_or_resume(
        client,
        master_url=master_url,
        node_name=args.name,
        token=args.token,
        ollama_url=args.ollama,
        idle_only=args.idle_only,
        skip_benchmark=args.skip_benchmark,
    )
    headers = {"X-Worker-Id": worker_id, "X-Worker-Secret": worker_secret}

    tele = collect_telemetry(args.ollama, args.idle_only)
    print(
        f"[Worker '{args.name}'] Online ({worker_id[:8]}) -> {master_url} | "
        f"RAM {tele['ram_free_gb']}/{tele['ram_total_gb']} GB | GPU: {tele['gpu_name']} | "
        f"Models: {tele['loaded_models']} ({tok_s} tok/s)"
    )
    print(f"[Worker] Create '{args.pause_file}' anytime to pause tasks on this machine.")

    backoff = 3
    while not _STOP_REQUESTED:
        try:
            paused = os.path.exists(args.pause_file)
            tele = collect_telemetry(args.ollama, args.idle_only)
            hb = {
                "ram_free_gb": tele["ram_free_gb"],
                "cpu_load_pct": tele["cpu_load_pct"],
                "loaded_models": tele["loaded_models"],
                "is_busy_user": paused or tele["is_busy_user"],
            }
            hb_resp = client.post(f"{master_url}/api/cluster/workers/heartbeat", json=hb, headers=headers)
            remote_disabled = False
            if hb_resp.status_code == 200:
                cfg = hb_resp.json().get("desired_config") or {}
                remote_disabled = bool(cfg.get("admin_disabled", False))
            backoff = 3

            if paused or remote_disabled:
                time.sleep(5)
                continue

            pull_resp = client.post(f"{master_url}/api/cluster/tasks/pull", headers=headers)
            if pull_resp.status_code == 200 and pull_resp.json().get("task"):
                task = pull_resp.json()["task"]
                print(f"[Worker '{args.name}'] Executing {task['task_type']} ({task['id'][:8]})...")
                try:
                    result = execute_task(task, args.ollama)
                    client.post(
                        f"{master_url}/api/cluster/tasks/{task['id']}/complete",
                        json={"status": "completed", "result": result},
                        headers=headers,
                    )
                    print(f"[Worker '{args.name}'] Completed {task['id'][:8]}")
                except Exception as exc:
                    client.post(
                        f"{master_url}/api/cluster/tasks/{task['id']}/complete",
                        json={"status": "failed", "error_message": str(exc)},
                        headers=headers,
                    )
                    print(f"[Worker '{args.name}'] Failed {task['id'][:8]}: {exc}")
            else:
                time.sleep(2.5)
        except KeyboardInterrupt:
            break
        except Exception as exc:
            print(f"[Worker '{args.name}'] Connection hiccup ({exc}); retrying in {backoff}s...")
            time.sleep(backoff)
            backoff = min(backoff * 2, 30)

    print(f"\n[Worker '{args.name}'] Stopped cleanly.")


if __name__ == "__main__":
    main()
