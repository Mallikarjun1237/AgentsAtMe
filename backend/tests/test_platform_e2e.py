from __future__ import annotations

from datetime import datetime, timedelta, timezone
import pytest
from sqlalchemy import select


async def _register_and_accept_legal(client):
    reg = await client.post(
        "/api/auth/register",
        json={
            "full_name": "Priya Sharma",
            "email": "priya@acmefinance.in",
            "password": "StrongPassword!123",
            "phone": "+91-9876543210",
            "job_title": "Managing Partner",
            "org_name": "Acme Finance",
            "org_legal_name": "Acme Regional Finance Pvt Ltd",
            "registration_number": "CIN-U65999KA2024PTC123456",
            "industry": "NBFC / Lending",
            "size_band": "10-50",
            "deployment_mode": "on_premise_lan",
        },
    )
    assert reg.status_code == 200, reg.text
    data = reg.json()
    token = data["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Before accepting legal agreements, workspace endpoints must block with 403
    blocked = await client.get("/api/studio/blueprints", headers=headers)
    assert blocked.status_code == 403
    assert blocked.json()["detail"]["code"] == "LEGAL_ACCEPTANCE_REQUIRED"

    # Fetch live legal documents from legal/
    docs_resp = await client.get("/api/legal/documents", headers=headers)
    assert docs_resp.status_code == 200
    docs = docs_resp.json()["documents"]
    assert len(docs) == 4
    doc_ids = [d["document_id"] for d in docs]

    # Accept all 4 legal agreements
    acc = await client.post(
        "/api/legal/accept",
        headers=headers,
        json={
            "accepted_document_ids": doc_ids,
            "signer_confirmation_name": "Priya Sharma",
            "acknowledged_platform_only_liability": True,
        },
    )
    assert acc.status_code == 200, acc.text
    cert = acc.json()["certificate"]
    assert cert["receipt_sha256"]
    assert cert["platform_only_liability_acknowledged"] is True

    return headers, data


@pytest.mark.asyncio
async def test_licensing_and_3_worker_lease_recovery(client):
    headers, _ = await _register_and_accept_legal(client)

    # 1. Verify Ed25519 offline license rejects tampering and accepts valid signature
    gen = await client.post(
        "/api/license/demo-generate",
        headers=headers,
        json={"tier": "business_cluster", "days_valid": 365},
    )
    assert gen.status_code == 200
    signed_lic = gen.json()

    tampered = {**signed_lic, "license_payload": {**signed_lic["license_payload"], "max_lan_nodes": 999}}
    bad_act = await client.post("/api/license/activate", headers=headers, json=tampered)
    assert bad_act.status_code == 400

    good_act = await client.post("/api/license/activate", headers=headers, json=signed_lic)
    assert good_act.status_code == 200
    assert good_act.json()["tier"] == "business_cluster"

    # 2. Pair 3 LAN workers with different RAM specs
    pair_resp = await client.post("/api/cluster/pairing-tokens", headers=headers)
    assert pair_resp.status_code == 200
    pairing_token = pair_resp.json()["pairing_token"]

    w1_resp = await client.post(
        "/api/cluster/workers/register",
        json={
            "pairing_token": pairing_token,
            "node_name": "Laptop-Big-16GB",
            "ip_address": "192.168.1.10",
            "cpu_cores": 8,
            "ram_total_gb": 16.0,
            "ram_free_gb": 12.0,
            "capabilities": ["OCR_EXTRACT", "DOC_CHUNK_EMBED", "ML_TRAIN_PREDICT"],
        },
    )
    assert w1_resp.status_code == 200
    w1_id = w1_resp.json()["worker"]["id"]
    w1_headers = {"X-Worker-Id": w1_id, "X-Worker-Secret": w1_resp.json()["worker_secret"]}

    w2_resp = await client.post(
        "/api/cluster/workers/register",
        json={
            "pairing_token": pairing_token,
            "node_name": "Laptop-Small-8GB",
            "ip_address": "192.168.1.11",
            "cpu_cores": 4,
            "ram_total_gb": 8.0,
            "ram_free_gb": 4.0,
            "capabilities": ["OCR_EXTRACT", "DOC_CHUNK_EMBED", "ML_TRAIN_PREDICT"],
        },
    )
    assert w2_resp.status_code == 200
    w2_id = w2_resp.json()["worker"]["id"]
    w2_headers = {"X-Worker-Id": w2_id, "X-Worker-Secret": w2_resp.json()["worker_secret"]}

    w3_resp = await client.post(
        "/api/cluster/workers/register",
        json={
            "pairing_token": pairing_token,
            "node_name": "Laptop-IdleOnly-16GB",
            "ip_address": "192.168.1.12",
            "cpu_cores": 8,
            "ram_total_gb": 16.0,
            "ram_free_gb": 10.5,
            "capabilities": ["OCR_EXTRACT", "DOC_CHUNK_EMBED"],
            "idle_only": True,
        },
    )
    assert w3_resp.status_code == 200
    w3_id = w3_resp.json()["worker"]["id"]
    w3_headers = {"X-Worker-Id": w3_id, "X-Worker-Secret": w3_resp.json()["worker_secret"]}

    # Enqueue a high-RAM task requiring >= 10 GB free RAM
    t_resp = await client.post(
        "/api/cluster/tasks",
        headers=headers,
        json={"task_type": "DOC_CHUNK_EMBED", "priority": 9, "min_ram_gb": 10.0, "payload": {"texts": ["a"]}},
    )
    assert t_resp.status_code == 200
    task_id = t_resp.json()["id"]

    # 8GB worker cannot pull the 10GB task
    p2 = await client.post("/api/cluster/tasks/pull", headers=w2_headers)
    assert p2.json()["task"] is None

    # Busy idle_only worker cannot pull either
    await client.post(
        "/api/cluster/workers/heartbeat",
        headers=w3_headers,
        json={"ram_free_gb": 10.5, "cpu_load_pct": 85.0, "loaded_models": [], "is_busy_user": True},
    )
    p3_busy = await client.post("/api/cluster/tasks/pull", headers=w3_headers)
    assert p3_busy.json()["task"] is None

    # Big 16GB worker pulls it
    p1 = await client.post("/api/cluster/tasks/pull", headers=w1_headers)
    assert p1.json()["task"]["id"] == task_id

    # Simulate Laptop-Big-16GB sleeping/crashing mid-task past lease expiry
    from app import db as db_mod
    from app.models import DistributedTask, WorkerNode

    async with db_mod.AsyncSessionLocal() as session:
        t_row = (await session.execute(select(DistributedTask).where(DistributedTask.id == task_id))).scalar_one()
        w1_row = (await session.execute(select(WorkerNode).where(WorkerNode.id == w1_id))).scalar_one()
        past = datetime.now(timezone.utc) - timedelta(seconds=40)
        t_row.lease_expires_at = past
        w1_row.last_heartbeat_at = past
        await session.commit()

    # Now Laptop-3 becomes idle and pulls — lease recovery automatically reassigns task!
    await client.post(
        "/api/cluster/workers/heartbeat",
        headers=w3_headers,
        json={"ram_free_gb": 11.0, "cpu_load_pct": 12.0, "loaded_models": [], "is_busy_user": False},
    )
    p3_recovered = await client.post("/api/cluster/tasks/pull", headers=w3_headers)
    assert p3_recovered.json()["task"]["id"] == task_id

    done = await client.post(
        f"/api/cluster/tasks/{task_id}/complete",
        headers=w3_headers,
        json={"status": "completed", "result": {"ok": True}},
    )
    assert done.status_code == 200
    assert done.json()["task"]["status"] == "completed"

    # Toggle drain on w3 and verify draining status
    drain_resp = await client.post(f"/api/cluster/workers/{w3_id}/drain", headers=headers)
    assert drain_resp.json()["status"] == "draining"

    # Regression check: audit chain including PAIRING_TOKEN_CREATED must verify valid
    chain_resp = await client.get("/api/governance/audit-logs/verify", headers=headers)
    assert chain_resp.status_code == 200
    assert chain_resp.json()["valid"] is True


@pytest.mark.asyncio
async def test_hybrid_knowledge_rbac_studio_rollback_runtime_and_governance(client):
    headers, reg_data = await _register_and_accept_legal(client)
    depts = {d["name"]: d["id"] for d in reg_data["departments"]}
    finance_dept = depts["Finance & Accounts"]
    hr_dept = depts["Compliance & HR"]

    # Create a Department_Operator strictly scoped to Compliance & HR
    hr_user = await client.post(
        "/api/org/users",
        headers=headers,
        json={
            "full_name": "Rohan HR",
            "email": "rohan@acmefinance.in",
            "password": "StrongPassword!123",
            "department_id": hr_dept,
            "role": "Department_Operator",
        },
    )
    assert hr_user.status_code == 200
    hr_login = await client.post(
        "/api/auth/login",
        json={"email": "rohan@acmefinance.in", "password": "StrongPassword!123"},
    )
    hr_headers = {"Authorization": f"Bearer {hr_login.json()['access_token']}"}

    # Upload CSV ledger and Policy TXT into Finance & Accounts
    csv_bytes = (
        b"invoice_no,vendor,amount,status\n"
        b"INV-101,Alpha Logistics,50000,approved\n"
        b"INV-102,Beta Supplies,7500,approved\n"
        b"INV-103,Gamma Traders,100000,pending\n"
    )
    up_csv = await client.post(
        "/api/knowledge/upload",
        headers=headers,
        data={"department_id": finance_dept},
        files={"file": ("ledger.csv", csv_bytes, "text/csv")},
    )
    assert up_csv.status_code == 200
    assert up_csv.json()["file"]["duckdb_table"] == "ledger"
    assert up_csv.json()["file"]["row_count"] == 3

    # Duplicate upload is deduplicated by SHA-256
    dup_csv = await client.post(
        "/api/knowledge/upload",
        headers=headers,
        data={"department_id": finance_dept},
        files={"file": ("ledger.csv", csv_bytes, "text/csv")},
    )
    assert dup_csv.json()["deduplicated"] is True

    txt_bytes = (
        b"Acme Finance Approval Policy\n"
        b"Any vendor invoice exceeding 50000 INR requires secondary Finance Partner sign-off and GSTIN verification."
    )
    up_txt = await client.post(
        "/api/knowledge/upload",
        headers=headers,
        data={"department_id": finance_dept},
        files={"file": ("approval_policy.txt", txt_bytes, "text/plain")},
    )
    assert up_txt.status_code == 200

    # Exact DuckDB read-only SQL + rejection of DROP TABLE
    sql_ok = await client.post(
        "/api/knowledge/sql",
        headers=headers,
        json={"department_id": finance_dept, "sql": "SELECT SUM(amount) AS total_amount FROM ledger"},
    )
    assert sql_ok.status_code == 200
    assert sql_ok.json()["rows"][0]["total_amount"] == 157500

    sql_bad = await client.post(
        "/api/knowledge/sql",
        headers=headers,
        json={"department_id": finance_dept, "sql": "DROP TABLE ledger"},
    )
    assert sql_bad.status_code == 400

    # HR operator must be blocked from Finance knowledge & SQL
    hr_blocked = await client.post(
        "/api/knowledge/sql",
        headers=hr_headers,
        json={"department_id": finance_dept, "sql": "SELECT COUNT(*) FROM ledger"},
    )
    assert hr_blocked.status_code == 403

    # Draft Auto-Save & Resume
    draft_resp = await client.post(
        "/api/studio/drafts",
        headers=headers,
        json={
            "title": "Invoice Auditor WIP",
            "mode": "wizard",
            "cursor_stage": "step_2",
            "draft_state": {"name": "Invoice Auditor", "department_id": finance_dept},
        },
    )
    assert draft_resp.status_code == 200
    drafts_list = await client.get("/api/studio/drafts", headers=headers)
    assert len(drafts_list.json()) == 1

    # Publish v1, update to v2, and time-travel rollback to v1 -> produces v3
    v1_spec = {
        "name": "Finance Invoice Auditor",
        "description": "Checks invoices against ledger and policy",
        "department_id": finance_dept,
        "model_preference": "qwen3:8b",
        "system_instructions": "Verify invoice totals via DuckDB and cite policy rules.",
        "allowed_tools": ["rag_search", "duckdb_sql", "ml_anomaly"],
        "require_citations": True,
        "enforce_zero_egress": True,
        "require_human_approval": False,
        "nodes": [
            {"id": "n1", "node_type": "trigger_manual", "label": "Start", "position": {"x": 50, "y": 50}},
            {"id": "n2", "node_type": "duckdb_analyst", "label": "Ledger Check", "position": {"x": 250, "y": 50}},
        ],
        "edges": [{"id": "e1", "source": "n1", "target": "n2"}],
    }
    a_resp = await client.post(
        "/api/studio/agents",
        headers=headers,
        json={"template_id": "invoice_gst_auditor", "spec": v1_spec},
    )
    assert a_resp.status_code == 200
    agent_id = a_resp.json()["id"]

    v2_spec = {
        **v1_spec,
        "require_human_approval": True,
        "system_instructions": "v2 updated strict instructions with human signoff.",
    }
    u_resp = await client.put(
        f"/api/studio/agents/{agent_id}",
        headers=headers,
        json={"spec": v2_spec, "commit_message": "Enable human approval gate"},
    )
    assert u_resp.status_code == 200
    assert u_resp.json()["active_version"]["version_number"] == 2

    # Rollback to v1 -> creates v3 preserving full history
    rb_resp = await client.post(
        f"/api/studio/agents/{agent_id}/rollback",
        headers=headers,
        json={"target_version_number": 1, "reason": "Test rollback"},
    )
    assert rb_resp.status_code == 200
    assert rb_resp.json()["active_version"]["version_number"] == 3
    assert rb_resp.json()["active_version"]["spec"]["require_human_approval"] is False

    # Re-publish v4 with human approval gate enabled and test live run + approval queue
    v4_resp = await client.put(
        f"/api/studio/agents/{agent_id}",
        headers=headers,
        json={"spec": v2_spec, "commit_message": "Enable approval gate for production"},
    )
    assert v4_resp.json()["active_version"]["version_number"] == 4

    run_resp = await client.post(
        f"/api/runtime/agents/{agent_id}/run",
        headers=headers,
        json={"query": "What is the total amount across invoices and GSTIN verification policy?"},
    )
    assert run_resp.status_code == 200
    run_data = run_resp.json()
    assert run_data["run"]["status"] == "awaiting_approval"
    assert len(run_data["run"]["citations"]) >= 2
    approval_id = run_data["approval_request"]["id"]

    approve_resp = await client.post(
        f"/api/runtime/approvals/{approval_id}/decide",
        headers=headers,
        json={"decision": "approved", "review_note": "Verified by Finance Partner"},
    )
    assert approve_resp.status_code == 200
    assert approve_resp.json()["run"]["status"] == "completed"

    # Run IT Security & Compatibility Scan + Certify Production Clearance
    scan_resp = await client.post(f"/api/governance/agents/{agent_id}/security-scan", headers=headers)
    assert scan_resp.status_code == 200
    scan = scan_resp.json()
    assert scan["overall_passed"] is True
    assert all(p["blocked"] for p in scan["probe_results"])

    cert_resp = await client.post(
        f"/api/governance/security-reports/{scan['id']}/decide",
        headers=headers,
        json={"decision": "approved", "review_note": "Passed IT airgap & injection checks"},
    )
    assert cert_resp.status_code == 200
    assert cert_resp.json()["clearance_hash"]

    # Verify tamper-evident hash chain across all events
    chain_resp = await client.get("/api/governance/audit-logs/verify", headers=headers)
    assert chain_resp.status_code == 200
    assert chain_resp.json()["valid"] is True
    assert chain_resp.json()["total_events"] >= 10
