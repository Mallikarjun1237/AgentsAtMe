from __future__ import annotations

import base64
import io
import sys
from pathlib import Path

import pytest
from docx import Document

ROOT_DIR = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT_DIR / "worker"))
import worker_daemon  # noqa: E402


def _build_text_pdf_bytes(page_texts: list[str]) -> bytes:
    """Construct a valid multi-page PDF with extractable Helvetica text streams."""
    objects: list[bytes] = []

    # Object 1: Catalog, Object 2: Pages, Object 3: Font
    page_obj_nums = [4 + i * 2 for i in range(len(page_texts))]
    kids_ref = " ".join(f"{n} 0 R" for n in page_obj_nums)

    objects.append(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n")
    objects.append(
        f"2 0 obj\n<< /Type /Pages /Kids [{kids_ref}] /Count {len(page_texts)} >>\nendobj\n".encode("ascii")
    )
    objects.append(
        b"3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n"
    )

    for idx, text in enumerate(page_texts):
        p_num = 4 + idx * 2
        c_num = p_num + 1
        escaped = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        stream_str = f"BT /F1 12 Tf 72 720 Td ({escaped}) Tj ET"
        stream_bytes = stream_str.encode("latin-1", errors="replace")
        objects.append(
            f"{p_num} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 3 0 R >> >> /Contents {c_num} 0 R >>\nendobj\n".encode("ascii")
        )
        objects.append(
            f"{c_num} 0 obj\n<< /Length {len(stream_bytes)} >>\nstream\n".encode("ascii")
            + stream_bytes
            + b"\nendstream\nendobj\n"
        )

    out = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objects:
        offsets.append(len(out))
        out.extend(obj)

    xref_pos = len(out)
    out.extend(f"xref\n0 {len(offsets)}\n".encode("ascii"))
    out.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(
        f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii")
    )
    return bytes(out)


def test_worker_daemon_executors():
    # 1. PDF page-range extraction
    pdf_bytes = _build_text_pdf_bytes([
        "Page One Governance Rule",
        "Page Two GST Invoice Total 45000",
        "Page Three Final Compliance Signoff",
    ])
    pdf_b64 = base64.b64encode(pdf_bytes).decode("ascii")
    res_p2 = worker_daemon.execute_task(
        {
            "task_type": "OCR_EXTRACT",
            "payload_json": {
                "filename": "policy.pdf",
                "file_b64": pdf_b64,
                "page_start": 2,
                "page_end": 2,
            },
        },
        "http://127.0.0.1:19999",
    )
    assert res_p2["page_count"] == 1
    assert res_p2["pages"][0]["page"] == 2
    assert "45000" in res_p2["pages"][0]["text"]

    # 2. DOCX table extraction as Markdown
    doc = Document()
    doc.add_paragraph("Vendor Summary")
    tbl = doc.add_table(rows=2, cols=2)
    tbl.cell(0, 0).text = "Vendor"
    tbl.cell(0, 1).text = "GSTIN"
    tbl.cell(1, 0).text = "Acme"
    tbl.cell(1, 1).text = "29ABCDE1234F1Z5"
    buf = io.BytesIO()
    doc.save(buf)
    docx_res = worker_daemon.execute_task(
        {
            "task_type": "OCR_EXTRACT",
            "payload_json": {
                "filename": "vendors.docx",
                "file_b64": base64.b64encode(buf.getvalue()).decode("ascii"),
            },
        },
        "http://127.0.0.1:19999",
    )
    assert "| Vendor | GSTIN |" in docx_res["pages"][0]["text"]
    assert "29ABCDE1234F1Z5" in docx_res["pages"][0]["text"]

    # 3. Read-only DuckDB analytics & rejection of write queries
    sql_res = worker_daemon.execute_task(
        {
            "task_type": "DUCKDB_ANALYTICS",
            "payload_json": {
                "table_name": "sales",
                "rows": [{"item": "A", "qty": "10"}, {"item": "B", "qty": "25"}],
                "sql": "SELECT COUNT(*) AS cnt FROM sales",
            },
        },
        "http://127.0.0.1:19999",
    )
    assert sql_res["rows"][0]["cnt"] == 2

    with pytest.raises(ValueError):
        worker_daemon.execute_task(
            {
                "task_type": "DUCKDB_ANALYTICS",
                "payload_json": {"table_name": "sales", "rows": [], "sql": "DROP TABLE sales"},
            },
            "http://127.0.0.1:19999",
        )


@pytest.mark.asyncio
async def test_distributed_pdf_ingestion_and_duckdb_worker_offload(client):
    reg = await client.post(
        "/api/auth/register",
        json={
            "full_name": "Cluster Tester",
            "email": "cluster@test.in",
            "password": "StrongPassword!123",
            "org_name": "Cluster SME",
            "org_legal_name": "Cluster SME Pvt Ltd",
        },
    )
    data = reg.json()
    headers = {"Authorization": f"Bearer {data['access_token']}"}
    dept_id = data["departments"][1]["id"]  # Finance & Accounts

    docs = (await client.get("/api/legal/documents", headers=headers)).json()["documents"]
    await client.post(
        "/api/legal/accept",
        headers=headers,
        json={
            "accepted_document_ids": [d["document_id"] for d in docs],
            "signer_confirmation_name": "Cluster Tester",
            "acknowledged_platform_only_liability": True,
        },
    )

    # Register 2 LAN workers
    pair_tok = (await client.post("/api/cluster/pairing-tokens", headers=headers)).json()["pairing_token"]
    w1 = (
        await client.post(
            "/api/cluster/workers/register",
            json={
                "pairing_token": pair_tok,
                "node_name": "Node-Alpha",
                "ip_address": "192.168.1.51",
                "cpu_cores": 8,
                "ram_total_gb": 16.0,
                "ram_free_gb": 12.0,
                "gpu_name": "NVIDIA RTX 4060",
                "vram_gb": 8.0,
                "benchmark_tok_s": 38.5,
            },
        )
    ).json()
    w2 = (
        await client.post(
            "/api/cluster/workers/register",
            json={
                "pairing_token": pair_tok,
                "node_name": "Node-Beta",
                "ip_address": "192.168.1.52",
                "cpu_cores": 4,
                "ram_total_gb": 8.0,
                "ram_free_gb": 4.5,
            },
        )
    ).json()
    h1 = {"X-Worker-Id": w1["worker"]["id"], "X-Worker-Secret": w1["worker_secret"]}
    h2 = {"X-Worker-Id": w2["worker"]["id"], "X-Worker-Secret": w2["worker_secret"]}

    # Upload 3-page PDF in distributed mode (1 page per batch => 3 tasks!)
    pdf_bytes = _build_text_pdf_bytes([
        "Page 1 Executive Summary for SME Audit",
        "Page 2 Discrepancy found on Invoice 8821",
        "Page 3 Final reconciliation approved by CA team",
    ])
    up = await client.post(
        "/api/knowledge/upload-distributed",
        headers=headers,
        data={"department_id": dept_id, "pages_per_batch": "1"},
        files={"file": ("audit_pack.pdf", pdf_bytes, "application/pdf")},
    )
    assert up.status_code == 200, up.text
    up_json = up.json()
    assert up_json["distributed"] is True
    assert len(up_json["task_ids"]) == 3
    file_id = up_json["file"]["id"]
    assert up_json["file"]["status"] == "processing"

    # Both workers pull and execute the 3 OCR_EXTRACT tasks
    worker_rot = [h1, h2, h1]
    for wh in worker_rot:
        pulled = (await client.post("/api/cluster/tasks/pull", headers=wh)).json()["task"]
        assert pulled is not None
        assert pulled["task_type"] == "OCR_EXTRACT"
        result = worker_daemon.execute_task(pulled, "http://127.0.0.1:19999")
        comp = await client.post(
            f"/api/cluster/tasks/{pulled['id']}/complete",
            headers=wh,
            json={"status": "completed", "result": result},
        )
        assert comp.status_code == 200

    # Polling job-status assembles chunks and marks file indexed!
    status_resp = await client.get(f"/api/knowledge/files/{file_id}/job-status", headers=headers)
    assert status_resp.status_code == 200
    st = status_resp.json()
    assert st["status"] == "indexed"
    assert st["completed_tasks"] == 3
    assert st["chunk_count"] >= 3
    assert len(st["worker_ids_used"]) == 2

    # Hybrid search finds page 2 invoice discrepancy
    search = await client.post(
        "/api/knowledge/search",
        headers=headers,
        json={"department_id": dept_id, "query": "Invoice 8821 discrepancy", "top_k": 3},
    )
    assert search.status_code == 200
    hits = search.json()["hits"]
    assert any(h["page_number"] == 2 and "8821" in h["content"] for h in hits)

    # Also test distributed DuckDB analytics offload
    csv_bytes = b"vendor,amount\nAlpha,25000\nBeta,75000\n"
    await client.post(
        "/api/knowledge/upload",
        headers=headers,
        data={"department_id": dept_id},
        files={"file": ("vendors.csv", csv_bytes, "text/csv")},
    )
    sql_dist = await client.post(
        "/api/knowledge/sql-distributed",
        headers=headers,
        json={"department_id": dept_id, "sql": "SELECT SUM(amount) AS total FROM vendors"},
    )
    assert sql_dist.status_code == 200
    sql_task_id = sql_dist.json()["task_id"]

    pulled_sql = (await client.post("/api/cluster/tasks/pull", headers=h2)).json()["task"]
    assert pulled_sql["id"] == sql_task_id
    sql_out = worker_daemon.execute_task(pulled_sql, "http://127.0.0.1:19999")
    await client.post(
        f"/api/cluster/tasks/{sql_task_id}/complete",
        headers=h2,
        json={"status": "completed", "result": sql_out},
    )

    task_check = (await client.get(f"/api/cluster/tasks/{sql_task_id}", headers=headers)).json()
    assert task_check["status"] == "completed"
    assert task_check["result"]["rows"][0]["total"] == 100000

    # Verify telemetry counters updated on workers
    overview = (await client.get("/api/cluster/overview", headers=headers)).json()
    total_done = sum(w["tasks_completed"] for w in overview["workers"])
    assert total_done == 4
