from __future__ import annotations

import pytest


async def _setup_org(client):
    reg = await client.post(
        "/api/auth/register",
        json={
            "full_name": "Ananya Founder",
            "email": "ananya@agentsatme.local",
            "password": "StrongPassword!123",
            "phone": "+91-9811122233",
            "job_title": "Director",
            "org_name": "BrightBooks CA",
            "org_legal_name": "BrightBooks Advisory LLP",
            "registration_number": "LLP-998811",
            "industry": "CA / Accounting",
            "size_band": "10-50",
            "deployment_mode": "on_premise_lan",
        },
    )
    assert reg.status_code == 200, reg.text
    data = reg.json()
    headers = {"Authorization": f"Bearer {data['access_token']}"}

    docs_resp = await client.get("/api/legal/documents", headers=headers)
    assert docs_resp.status_code == 200
    doc_ids = [d["document_id"] for d in docs_resp.json()["documents"]]
    acc = await client.post(
        "/api/legal/accept",
        headers=headers,
        json={
            "accepted_document_ids": doc_ids,
            "signer_confirmation_name": "Ananya Founder",
            "acknowledged_platform_only_liability": True,
        },
    )
    assert acc.status_code == 200
    return headers, data


@pytest.mark.asyncio
async def test_per_agent_knowledge_isolation_and_it_verifier_flow(client):
    headers, reg_data = await _setup_org(client)
    gen_dept = reg_data["departments"][0]["id"]

    # 1. Create two isolated agents in the SAME department
    def _spec(name: str, desc: str):
        return {
            "name": name,
            "description": desc,
            "department_id": gen_dept,
            "model_preference": "qwen3:8b",
            "system_instructions": f"You are {name}. Answer strictly using your own uploaded files.",
            "allowed_tools": ["rag_search", "duckdb_sql", "report_generator"],
            "knowledge_file_ids": [],
            "isolated_knowledge": True,
            "require_citations": True,
            "enforce_zero_egress": True,
            "require_human_approval": False,
            "nodes": [
                {"id": "n1", "node_type": "trigger_manual", "label": "Start", "position": {"x": 50, "y": 80}},
                {"id": "n2", "node_type": "rag_retriever", "label": "Read My Docs", "position": {"x": 260, "y": 80}},
                {"id": "n3", "node_type": "duckdb_analyst", "label": "Check My Tables", "position": {"x": 460, "y": 80}},
            ],
            "edges": [
                {"id": "e1", "source": "n1", "target": "n2"},
                {"id": "e2", "source": "n2", "target": "n3"},
            ],
        }

    resp_a = await client.post(
        "/api/studio/agents",
        headers=headers,
        json={
            "spec": _spec("Agent A - Leave Helper", "Helps employees check HR leave rules"),
            "purpose": "Created so staff can check annual leave entitlement without bothering HR",
            "allowed_roles": ["Org_Admin", "Agent_Builder", "Department_Operator", "IT_Security_Officer"],
        },
    )
    assert resp_a.status_code == 200, resp_a.text
    agent_a_id = resp_a.json()["id"]

    resp_b = await client.post(
        "/api/studio/agents",
        headers=headers,
        json={
            "spec": _spec("Agent B - GST Checker", "Reconciles vendor invoices and GST ledger"),
            "purpose": "Created to validate GST ledger totals before monthly filing",
        },
    )
    assert resp_b.status_code == 200, resp_b.text
    agent_b_id = resp_b.json()["id"]

    # Create Agent C with NO files to prove deployed/fresh agents never leak peers' knowledge
    resp_c = await client.post(
        "/api/studio/agents",
        headers=headers,
        json={
            "spec": _spec("Agent C - Blank Isolate", "Fresh agent with zero files"),
            "purpose": "Verify strict empty isolation",
        },
    )
    assert resp_c.status_code == 200
    agent_c_id = resp_c.json()["id"]

    # 2. Upload separate docs & spreadsheets into Agent A vs Agent B (same file name ledger.csv!)
    up_a_txt = await client.post(
        "/api/knowledge/upload",
        headers=headers,
        data={"agent_id": agent_a_id},
        files={"file": ("leave_policy.txt", b"Annual earned leave is 24 paid days per year.", "text/plain")},
    )
    assert up_a_txt.status_code == 200

    up_a_csv = await client.post(
        "/api/knowledge/upload",
        headers=headers,
        data={"agent_id": agent_a_id},
        files={"file": ("ledger.csv", b"employee,days\nMaya,24\nKiran,18\n", "text/csv")},
    )
    assert up_a_csv.status_code == 200

    up_b_txt = await client.post(
        "/api/knowledge/upload",
        headers=headers,
        data={"agent_id": agent_b_id},
        files={"file": ("gst_guide.txt", b"GST input tax credit requires vendor GSTIN verification.", "text/plain")},
    )
    assert up_b_txt.status_code == 200

    up_b_csv = await client.post(
        "/api/knowledge/upload",
        headers=headers,
        data={"agent_id": agent_b_id},
        files={"file": ("ledger.csv", b"vendor,amount\nApex,40000\nZenith,65000\n", "text/csv")},
    )
    assert up_b_csv.status_code == 200

    # Verify per-agent file lists & DuckDB tables do NOT cross over even with identical ledger.csv filename
    files_a = (await client.get(f"/api/knowledge/files?agent_id={agent_a_id}", headers=headers)).json()
    files_b = (await client.get(f"/api/knowledge/files?agent_id={agent_b_id}", headers=headers)).json()
    assert {f["filename"] for f in files_a} == {"leave_policy.txt", "ledger.csv"}
    assert {f["filename"] for f in files_b} == {"gst_guide.txt", "ledger.csv"}

    tables_a = (
        await client.get(f"/api/knowledge/tables?department_id={gen_dept}&agent_id={agent_a_id}", headers=headers)
    ).json()
    tables_b = (
        await client.get(f"/api/knowledge/tables?department_id={gen_dept}&agent_id={agent_b_id}", headers=headers)
    ).json()
    assert [c["column"] for c in tables_a[0]["columns"]] == ["employee", "days"]
    assert [c["column"] for c in tables_b[0]["columns"]] == ["vendor", "amount"]

    # 3. Runtime cross-contamination check
    run_a_cross = await client.post(
        f"/api/runtime/agents/{agent_a_id}/run",
        headers=headers,
        json={"query": "What does gst_guide say about vendor GSTIN?"},
    )
    assert run_a_cross.status_code == 200
    a_cites = run_a_cross.json()["run"]["citations"]
    assert all(c.get("filename") != "gst_guide.txt" for c in a_cites)

    run_b_ok = await client.post(
        f"/api/runtime/agents/{agent_b_id}/run",
        headers=headers,
        json={"query": "What is the total amount across ledger and gst_guide policy?"},
    )
    assert run_b_ok.status_code == 200
    b_run = run_b_ok.json()["run"]
    assert b_run["output"]["sql_result"]["rows"][0]["total_amount"] == 105000
    assert all(c.get("filename") != "leave_policy.txt" for c in b_run["citations"])

    run_c_empty = await client.post(
        f"/api/runtime/agents/{agent_c_id}/run",
        headers=headers,
        json={"query": "Check leave policy or ledger amount"},
    )
    assert run_c_empty.status_code == 200
    assert "Insufficient Local Evidence" in run_c_empty.json()["run"]["output"]["answer"]
    assert run_c_empty.json()["run"]["citations"] == []

    # Verify an agent whose visual graph omits duckdb_analyst still produces DuckDB narrative (not Insufficient Evidence)
    sql_only_spec = {
        **_spec("Agent B - GST Checker", "Reconciles vendor invoices and GST ledger"),
        "allowed_tools": ["rag_search", "duckdb_sql", "report_generator"],
        "nodes": [
            {"id": "n1", "node_type": "trigger_manual", "label": "Start", "position": {"x": 50, "y": 80}},
            {"id": "n2", "node_type": "rag_retriever", "label": "Read Docs", "position": {"x": 260, "y": 80}},
            {"id": "n3", "node_type": "llm_reasoner", "label": "Reason", "position": {"x": 460, "y": 80}},
        ],
        "edges": [
            {"id": "e1", "source": "n1", "target": "n2"},
            {"id": "e2", "source": "n2", "target": "n3"},
        ],
    }
    await client.put(
        f"/api/studio/agents/{agent_b_id}",
        headers=headers,
        json={"spec": sql_only_spec, "commit_message": "Remove explicit DuckDB node"},
    )
    sql_only_run = await client.post(
        f"/api/runtime/agents/{agent_b_id}/run",
        headers=headers,
        json={"query": "zzzznomatchwhatisthetotalamount"},
    )
    assert sql_only_run.status_code == 200
    sql_only_ans = sql_only_run.json()["run"]["output"]["answer"]
    assert "Insufficient Local Evidence" not in sql_only_ans
    assert "105000" in sql_only_ans

    # 4. Availability toggle + Role access enforcement
    pause_resp = await client.patch(
        f"/api/studio/agents/{agent_b_id}/settings",
        headers=headers,
        json={"is_available": False},
    )
    assert pause_resp.status_code == 200
    assert pause_resp.json()["is_available"] is False

    paused_run = await client.post(
        f"/api/runtime/agents/{agent_b_id}/run",
        headers=headers,
        json={"query": "Test while paused"},
    )
    assert paused_run.status_code == 403

    resume_resp = await client.patch(
        f"/api/studio/agents/{agent_b_id}/settings",
        headers=headers,
        json={"is_available": True, "allowed_roles": ["Org_Admin", "IT_Security_Officer"]},
    )
    assert resume_resp.status_code == 200
    assert resume_resp.json()["is_available"] is True

    # Create a Builder and an IT Verifier user
    builder_res = await client.post(
        "/api/org/users",
        headers=headers,
        json={
            "full_name": "Karan Builder",
            "email": "karan.builder@agentsatme.local",
            "password": "StrongPassword!123",
            "department_id": gen_dept,
            "role": "Agent_Builder",
        },
    )
    assert builder_res.status_code == 200
    it_res = await client.post(
        "/api/org/users",
        headers=headers,
        json={
            "full_name": "Meera IT Verifier",
            "email": "meera.it@agentsatme.local",
            "password": "StrongPassword!123",
            "department_id": gen_dept,
            "role": "IT_Security_Officer",
        },
    )
    assert it_res.status_code == 200
    it_user_id = it_res.json()["id"]

    builder_login = await client.post(
        "/api/auth/login",
        json={"email": "karan.builder@agentsatme.local", "password": "StrongPassword!123"},
    )
    builder_headers = {"Authorization": f"Bearer {builder_login.json()['access_token']}"}

    # Builder is excluded from Agent B's allowed_roles -> 403
    denied_run = await client.post(
        f"/api/runtime/agents/{agent_b_id}/run",
        headers=builder_headers,
        json={"query": "Can I run restricted agent?"},
    )
    assert denied_run.status_code == 403

    # Builder can list org IT verifiers and submit Agent A for IT review
    verifiers = (await client.get("/api/org/verifiers", headers=builder_headers)).json()
    assert any(v["email"] == "meera.it@agentsatme.local" for v in verifiers)

    submit_res = await client.post(
        f"/api/studio/agents/{agent_a_id}/submit-it-review",
        headers=builder_headers,
        json={
            "builder_note": "Please verify Leave Helper only accesses its own HR leave docs before wide rollout.",
            "assigned_to_user_id": it_user_id,
        },
    )
    assert submit_res.status_code == 200, submit_res.text
    report_id = submit_res.json()["report"]["id"]
    assert submit_res.json()["review_path"].startswith(f"/it?agent={agent_a_id}")

    # IT Officer logs in and approves Agent A
    it_login = await client.post(
        "/api/auth/login",
        json={"email": "meera.it@agentsatme.local", "password": "StrongPassword!123"},
    )
    it_headers = {"Authorization": f"Bearer {it_login.json()['access_token']}"}

    decide = await client.post(
        f"/api/governance/security-reports/{report_id}/decide",
        headers=it_headers,
        json={"decision": "approved", "review_note": "Approved for company-wide HR rollout"},
    )
    assert decide.status_code == 200
    assert decide.json()["clearance_hash"]

    # 5. Check rich per-agent detail endpoint + file deletion
    detail = (await client.get(f"/api/studio/agents/{agent_a_id}", headers=headers)).json()
    assert detail["agent"]["creator_name"] == "Ananya Founder"
    assert detail["agent"]["approver_name"] == "Meera IT Verifier"
    assert detail["agent"]["approved_at"] is not None
    assert "annual leave" in detail["agent"]["purpose"]
    assert detail["analytics"]["total_runs"] >= 1
    assert len(detail["knowledge_files"]) == 2
    assert len(detail["security_reports"]) == 1
    assert detail["security_reports"][0]["assigned_to_name"] == "Meera IT Verifier"

    # Delete a file cleanly from Agent A
    csv_id = next(f["id"] for f in detail["knowledge_files"] if f["filename"] == "ledger.csv")
    del_res = await client.delete(f"/api/knowledge/files/{csv_id}", headers=headers)
    assert del_res.status_code == 200
    tables_after_del = (
        await client.get(f"/api/knowledge/tables?department_id={gen_dept}&agent_id={agent_a_id}", headers=headers)
    ).json()
    assert tables_after_del == []


@pytest.mark.asyncio
async def test_agent_delete_otp_and_complete_pdf_report(client):
    import io
    from pypdf import PdfReader

    headers, reg_data = await _setup_org(client)
    gen_dept = reg_data["departments"][0]["id"]

    # Create a full workflow agent with custom nodes, edges, purpose, files, and run
    spec = {
        "name": "Archive Test Auditor",
        "description": "Reconciles monthly vendor expenses and checks compliance notes.",
        "department_id": gen_dept,
        "model_preference": "qwen3:8b",
        "system_instructions": "Cross-verify all uploaded vendor expense tables and policy docs.",
        "allowed_tools": ["rag_search", "duckdb_sql", "report_generator"],
        "knowledge_file_ids": [],
        "isolated_knowledge": True,
        "require_citations": True,
        "enforce_zero_egress": True,
        "require_human_approval": False,
        "nodes": [
            {"id": "n1", "node_type": "trigger_manual", "label": "Start Trigger", "position": {"x": 50, "y": 80}},
            {"id": "n2", "node_type": "rag_retriever", "label": "Read Policy Docs", "position": {"x": 260, "y": 80}},
            {"id": "n3", "node_type": "duckdb_analyst", "label": "Check Expense Sheet", "position": {"x": 460, "y": 80}},
        ],
        "edges": [
            {"id": "e1", "source": "n1", "target": "n2"},
            {"id": "e2", "source": "n2", "target": "n3"},
        ],
    }
    created = await client.post(
        "/api/studio/agents",
        headers=headers,
        json={
            "spec": spec,
            "purpose": "Created to automate vendor audit trails before tax signoff",
        },
    )
    assert created.status_code == 200, created.text
    agent_id = created.json()["id"]

    await client.post(
        "/api/knowledge/upload",
        headers=headers,
        data={"agent_id": agent_id},
        files={"file": ("audit_rules.txt", b"All expenses over 10000 INR need manager vouchers.", "text/plain")},
    )
    await client.post(
        "/api/knowledge/upload",
        headers=headers,
        data={"agent_id": agent_id},
        files={"file": ("expenses.csv", b"vendor,amount\nNordic,15000\nPixel,8000\n", "text/csv")},
    )
    await client.post(
        f"/api/runtime/agents/{agent_id}/run",
        headers=headers,
        json={"query": "What is the total expense amount and voucher rule?"},
    )

    # 1. Request delete email OTP
    otp_req = await client.post(f"/api/studio/agents/{agent_id}/delete-otp/request", headers=headers)
    assert otp_req.status_code == 200, otp_req.text
    otp_data = otp_req.json()
    assert otp_data["length"] == 6
    assert otp_data["purpose"] == "agent_delete"
    code = otp_data["local_dispatch_code"]

    # 2. Deleting before OTP verification fails
    premature = await client.post(
        f"/api/studio/agents/{agent_id}/delete",
        headers=headers,
        json={"challenge_id": otp_data["challenge_id"]},
    )
    assert premature.status_code == 400

    # 3. Verify wrong code fails, valid code verifies
    wrong_code = "000000" if code != "000000" else "999999"
    bad_v = await client.post(
        "/api/auth/otp/verify",
        json={"challenge_id": otp_data["challenge_id"], "code": wrong_code},
    )
    assert bad_v.status_code == 200 and bad_v.json()["valid"] is False

    good_v = await client.post(
        "/api/auth/otp/verify",
        json={"challenge_id": otp_data["challenge_id"], "code": code},
    )
    assert good_v.status_code == 200 and good_v.json()["valid"] is True

    # 4. Delete agent cleanly & get archival PDF info
    del_res = await client.post(
        f"/api/studio/agents/{agent_id}/delete",
        headers=headers,
        json={"challenge_id": otp_data["challenge_id"]},
    )
    assert del_res.status_code == 200, del_res.text
    del_payload = del_res.json()
    assert del_payload["deleted"] is True
    assert del_payload["summary"]["files_count"] == 2
    assert del_payload["summary"]["nodes_count"] == 3
    assert del_payload["summary"]["edges_count"] == 2

    # Confirm agent is completely removed
    after_get = await client.get(f"/api/studio/agents/{agent_id}", headers=headers)
    assert after_get.status_code == 404
    after_list = (await client.get("/api/studio/agents", headers=headers)).json()
    assert all(a["id"] != agent_id for a in after_list)

    # 5. Download & inspect generated PDF content using pypdf
    pdf_resp = await client.get(del_payload["download_url"], headers=headers)
    assert pdf_resp.status_code == 200
    assert pdf_resp.headers["content-type"].startswith("application/pdf")
    assert pdf_resp.content.startswith(b"%PDF-")

    reader = PdfReader(io.BytesIO(pdf_resp.content))
    assert len(reader.pages) >= 1
    full_text = "\n".join(page.extract_text() or "" for page in reader.pages)
    assert "Archive Test Auditor" in full_text
    assert "vendor audit trails before tax signoff" in full_text
    assert "Start Trigger (n1) -> Read Policy Docs (n2)" in full_text
    assert "audit_rules.txt" in full_text
    assert "expenses.csv" in full_text
    assert "DuckDB Table: expenses" in full_text

    # 6. Audit chain still verifies cleanly
    chain = (await client.get("/api/governance/audit-logs/verify", headers=headers)).json()
    assert chain["valid"] is True
