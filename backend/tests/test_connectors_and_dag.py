from __future__ import annotations

import asyncio
from pathlib import Path
import pytest


async def _setup_org_and_agent(client):
    reg = await client.post(
        "/api/auth/register",
        json={
            "full_name": "Ops Lead",
            "email": "ops@sme.local",
            "password": "StrongPassword!123",
            "org_name": "Ops SME",
            "org_legal_name": "Ops SME Pvt Ltd",
        },
    )
    data = reg.json()
    headers = {"Authorization": f"Bearer {data['access_token']}"}
    dept_id = data["departments"][1]["id"]

    docs = (await client.get("/api/legal/documents", headers=headers)).json()["documents"]
    await client.post(
        "/api/legal/accept",
        headers=headers,
        json={
            "accepted_document_ids": [d["document_id"] for d in docs],
            "signer_confirmation_name": "Ops Lead",
            "acknowledged_platform_only_liability": True,
        },
    )

    spec = {
        "name": "Watch Folder Auditor",
        "description": "Audits incoming invoices and ledgers",
        "department_id": dept_id,
        "model_preference": "qwen3:8b",
        "system_instructions": "Verify amounts and cite documents.",
        "allowed_tools": ["rag_search", "duckdb_sql", "ml_anomaly"],
        "require_citations": True,
        "enforce_zero_egress": True,
        "require_human_approval": False,
        "nodes": [
            {"id": "n1", "node_type": "trigger_folder_watch", "label": "Watch Trigger", "position": {"x": 50, "y": 80}},
            {"id": "n2", "node_type": "rag_retriever", "label": "RAG Search", "position": {"x": 250, "y": 40}},
            {"id": "n3", "node_type": "duckdb_analyst", "label": "DuckDB Check", "position": {"x": 250, "y": 140}},
            {"id": "n4", "node_type": "ml_anomaly_predictor", "label": "Anomaly Scan", "position": {"x": 450, "y": 90}},
            {"id": "n5", "node_type": "llm_reasoner", "label": "Reasoner", "position": {"x": 650, "y": 90}},
            {"id": "n6", "node_type": "report_output", "label": "Report", "position": {"x": 850, "y": 90}},
        ],
        "edges": [
            {"id": "e1", "source": "n1", "target": "n2"},
            {"id": "e2", "source": "n1", "target": "n3"},
            {"id": "e3", "source": "n2", "target": "n4"},
            {"id": "e4", "source": "n3", "target": "n4"},
            {"id": "e5", "source": "n4", "target": "n5"},
            {"id": "e6", "source": "n5", "target": "n6"},
        ],
    }
    agent = (
        await client.post("/api/studio/agents", headers=headers, json={"spec": spec})
    ).json()
    return headers, dept_id, agent["id"]


@pytest.mark.asyncio
async def test_watch_folder_and_schedule_automations(client, tmp_path: Path):
    headers, dept_id, agent_id = await _setup_org_and_agent(client)
    watch_dir = tmp_path / "office_inbox"
    watch_dir.mkdir()

    # Reject remote HTTP watch paths (air-gap policy)
    bad = await client.post(
        "/api/connectors/watch-folders",
        headers=headers,
        json={"name": "Bad Remote", "department_id": dept_id, "local_path": "https://evil.example/files"},
    )
    assert bad.status_code == 400

    # Create valid local watch folder linked to agent
    wf = await client.post(
        "/api/connectors/watch-folders",
        headers=headers,
        json={
            "name": "Office Invoices Inbox",
            "department_id": dept_id,
            "local_path": str(watch_dir),
            "agent_id": agent_id,
        },
    )
    assert wf.status_code == 200
    wf_id = wf.json()["id"]

    # Drop 2 files into the watch folder and scan
    (watch_dir / "batch_1.csv").write_text(
        "vendor,amount\nV1,1000\nV2,1100\nV3,1050\nV4,95000\n", encoding="utf-8"
    )
    (watch_dir / "note_1.txt").write_text(
        "Invoice audit memo: check outliers above 50000 INR.", encoding="utf-8"
    )

    scan1 = await client.post(f"/api/connectors/watch-folders/{wf_id}/scan", headers=headers)
    assert scan1.status_code == 200
    s1 = scan1.json()
    assert s1["scanned_files"] == 2
    assert len(s1["newly_ingested"]) == 2
    assert len(s1["triggered_runs"]) == 2

    # Second scan skips unchanged files via SHA-256 deduplication
    scan2 = await client.post(f"/api/connectors/watch-folders/{wf_id}/scan", headers=headers)
    s2 = scan2.json()
    assert s2["deduplicated_skipped"] == 2
    assert len(s2["newly_ingested"]) == 0
    assert len(s2["triggered_runs"]) == 0

    # Create and trigger scheduled workflow
    sched = await client.post(
        "/api/connectors/schedules",
        headers=headers,
        json={
            "name": "Hourly Ledger Check",
            "agent_id": agent_id,
            "interval_minutes": 60,
            "default_query": "Compute total amount and detect outliers",
        },
    )
    assert sched.status_code == 200
    sched_id = sched.json()["id"]

    trig = await client.post(f"/api/connectors/schedules/{sched_id}/trigger", headers=headers)
    assert trig.status_code == 200
    assert trig.json()["run_status"] == "completed"


@pytest.mark.asyncio
async def test_dag_execution_trace_and_lan_worker_llm_ml_routing(client):
    headers, dept_id, agent_id = await _setup_org_and_agent(client)

    # Upload dataset for DuckDB + ML
    csv_bytes = b"vendor,amount\nA,1000\nB,1050\nC,1100\nD,88000\n"
    await client.post(
        "/api/knowledge/upload",
        headers=headers,
        data={"department_id": dept_id},
        files={"file": ("ledger.csv", csv_bytes, "text/csv")},
    )

    # Register a GPU worker capable of ML_TRAIN_PREDICT & LLM_INFERENCE
    pair_tok = (await client.post("/api/cluster/pairing-tokens", headers=headers)).json()["pairing_token"]
    w = (
        await client.post(
            "/api/cluster/workers/register",
            json={
                "pairing_token": pair_tok,
                "node_name": "Friend-GPU-Laptop",
                "ip_address": "192.168.1.99",
                "cpu_cores": 12,
                "ram_total_gb": 16.0,
                "ram_free_gb": 11.0,
                "gpu_name": "RTX 4060",
                "vram_gb": 8.0,
                "loaded_models": ["qwen3:8b"],
                "capabilities": ["ML_TRAIN_PREDICT", "LLM_INFERENCE"],
            },
        )
    ).json()
    w_id = w["worker"]["id"]
    w_hdrs = {"X-Worker-Id": w_id, "X-Worker-Secret": w["worker_secret"]}

    stop_worker = False

    async def simulated_gpu_worker():
        while not stop_worker:
            pull = await client.post("/api/cluster/tasks/pull", headers=w_hdrs)
            task = pull.json().get("task")
            if task:
                if task["task_type"] == "ML_TRAIN_PREDICT":
                    import sys
                    from pathlib import Path
                    sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "worker"))
                    import worker_daemon
                    res = worker_daemon.execute_task(task, "http://127.0.0.1:19999")
                elif task["task_type"] == "LLM_INFERENCE":
                    res = {
                        "response": "LAN GPU Worker Summary: Total ledger amount checked via DuckDB; anomaly detected at row 3 (88000).",
                        "model": "qwen3:8b",
                    }
                else:
                    res = {}
                await client.post(
                    f"/api/cluster/tasks/{task['id']}/complete",
                    headers=w_hdrs,
                    json={"status": "completed", "result": res},
                )
            await asyncio.sleep(0.05)

    worker_task = asyncio.create_task(simulated_gpu_worker())
    try:
        run_resp = await client.post(
            f"/api/runtime/agents/{agent_id}/run",
            headers=headers,
            json={"query": "Compute total amount and flag anomalies", "extra_context": {"worker_timeout_s": 5.0}},
        )
        assert run_resp.status_code == 200, run_resp.text
        run = run_resp.json()["run"]
    finally:
        stop_worker = True
        await worker_task

    assert run["status"] == "completed"
    assert run["output"]["inference_mode"].startswith(f"lan_worker:{w_id[:8]}")
    assert "LAN GPU Worker Summary" in run["output"]["answer"]
    assert run["output"]["ml_result"]["executed_on_worker_id"] == w_id
    assert w_id in run["worker_ids"]

    trace_types = [t["node_type"] for t in run["checkpoint"]["trace"]]
    assert trace_types == [
        "trigger_folder_watch",
        "rag_retriever",
        "duckdb_analyst",
        "ml_anomaly_predictor",
        "llm_reasoner",
        "report_output",
    ]
