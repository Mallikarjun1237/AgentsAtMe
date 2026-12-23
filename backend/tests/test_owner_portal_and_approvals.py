from __future__ import annotations

import pytest


async def _register_owner(client):
    reg = await client.post(
        "/api/auth/register",
        json={
            "full_name": "Boss Owner",
            "email": "boss@ownerqa.local",
            "password": "StrongPassword!123",
            "phone": "+91-9800000009",
            "job_title": "Managing Director",
            "org_name": "OwnerQA Corp",
            "org_legal_name": "OwnerQA Corporation Pvt Ltd",
            "registration_number": "CIN-998877",
            "industry": "Finance",
            "size_band": "10-50",
            "deployment_mode": "on_premise_lan",
        },
    )
    assert reg.status_code == 200, reg.text
    data = reg.json()
    headers = {"Authorization": f"Bearer {data['access_token']}"}
    docs = (await client.get("/api/legal/documents", headers=headers)).json()["documents"]
    acc = await client.post(
        "/api/legal/accept",
        headers=headers,
        json={
            "accepted_document_ids": [d["document_id"] for d in docs],
            "signer_confirmation_name": "Boss Owner",
            "acknowledged_platform_only_liability": True,
        },
    )
    assert acc.status_code == 200
    return headers, data


async def _verify_email_otp(client, email: str, full_name: str) -> str:
    req_otp = await client.post(
        "/api/auth/otp/request",
        json={"email": email, "full_name": full_name, "length": 6},
    )
    assert req_otp.status_code == 200, req_otp.text
    challenge_id = req_otp.json()["challenge_id"]
    code = req_otp.json()["local_dispatch_code"]
    ver = await client.post(
        "/api/auth/otp/verify",
        json={"challenge_id": challenge_id, "code": code},
    )
    assert ver.status_code == 200 and ver.json()["valid"] is True
    return challenge_id


@pytest.mark.asyncio
async def test_owner_console_approval_gated_registration_invites_and_transfer(client):
    owner_headers, reg = await _register_owner(client)
    join_code = reg["organization"]["join_code"]
    assert join_code.startswith("AM-")

    # 1. Public workspace lookup returns org & departments cleanly
    ws = await client.post("/api/auth/lookup-workspace", json={"code": join_code.lower()})
    assert ws.status_code == 200, ws.text
    assert ws.json()["org_name"] == "OwnerQA Corp"
    assert ws.json()["kind"] == "workspace"

    # 2. IT applicant submits self-registration on /it AFTER OTP verification
    it_otp = await _verify_email_otp(client, "it.applicant@ownerqa.local", "Rohan IT")
    it_req = await client.post(
        "/api/auth/request-access",
        json={
            "full_name": "Rohan IT",
            "email": "it.applicant@ownerqa.local",
            "password": "StrongPassword!123",
            "workspace_or_invite_code": join_code,
            "requested_role": "IT_Security_Officer",
            "request_note": "Security auditor joining IT portal",
            "otp_challenge_id": it_otp,
        },
    )
    assert it_req.status_code == 200, it_req.text
    assert it_req.json()["approval_status"] == "pending"
    it_user_id = it_req.json()["user"]["id"]

    # Infra applicant submits self-registration on /admin AFTER OTP verification
    infra_otp = await _verify_email_otp(client, "infra.applicant@ownerqa.local", "Meera Infra")
    infra_req = await client.post(
        "/api/auth/request-access",
        json={
            "full_name": "Meera Infra",
            "email": "infra.applicant@ownerqa.local",
            "password": "StrongPassword!123",
            "workspace_or_invite_code": join_code,
            "requested_role": "Infra_Admin",
            "request_note": "Sysadmin joining LAN workers",
            "otp_challenge_id": infra_otp,
        },
    )
    assert infra_req.status_code == 200
    infra_user_id = infra_req.json()["user"]["id"]

    # Rejected applicant submits self-registration on /
    bad_otp = await _verify_email_otp(client, "unknown.person@ownerqa.local", "Random User")
    bad_req = await client.post(
        "/api/auth/request-access",
        json={
            "full_name": "Random User",
            "email": "unknown.person@ownerqa.local",
            "password": "StrongPassword!123",
            "workspace_or_invite_code": join_code,
            "requested_role": "Department_Operator",
            "otp_challenge_id": bad_otp,
        },
    )
    assert bad_req.status_code == 200
    bad_user_id = bad_req.json()["user"]["id"]

    # 3. Pending applicants CANNOT log in before Owner approval
    pending_login = await client.post(
        "/api/auth/login",
        json={"email": "it.applicant@ownerqa.local", "password": "StrongPassword!123"},
    )
    assert pending_login.status_code == 403
    assert pending_login.json()["detail"]["code"] == "PENDING_APPROVAL"

    # 4. Owner Console lists all 3 pending requests and approves IT + Infra, declines Random
    dash = await client.get("/api/owner/dashboard", headers=owner_headers)
    assert dash.status_code == 200
    assert len(dash.json()["pending_requests"]) == 3

    approve_it = await client.post(
        f"/api/owner/requests/{it_user_id}/decide",
        headers=owner_headers,
        json={"decision": "approved", "decision_note": "Approved IT auditor"},
    )
    assert approve_it.status_code == 200
    assert approve_it.json()["role"] == "IT_Security_Officer"

    approve_infra = await client.post(
        f"/api/owner/requests/{infra_user_id}/decide",
        headers=owner_headers,
        json={"decision": "approved", "decision_note": "Approved LAN sysadmin"},
    )
    assert approve_infra.status_code == 200
    assert approve_infra.json()["role"] == "Infra_Admin"

    decline_bad = await client.post(
        f"/api/owner/requests/{bad_user_id}/decide",
        headers=owner_headers,
        json={"decision": "rejected", "decision_note": "Not part of company directory"},
    )
    assert decline_bad.status_code == 200
    assert decline_bad.json()["approval_status"] == "rejected"

    rejected_login = await client.post(
        "/api/auth/login",
        json={"email": "unknown.person@ownerqa.local", "password": "StrongPassword!123"},
    )
    assert rejected_login.status_code == 403
    assert rejected_login.json()["detail"]["code"] == "REQUEST_REJECTED"

    # 5. Approved IT and Infra Admins log in cleanly AND are blocked from Owner Console & user creation!
    it_tok = (
        await client.post(
            "/api/auth/login",
            json={"email": "it.applicant@ownerqa.local", "password": "StrongPassword!123"},
        )
    ).json()["access_token"]
    infra_tok = (
        await client.post(
            "/api/auth/login",
            json={"email": "infra.applicant@ownerqa.local", "password": "StrongPassword!123"},
        )
    ).json()["access_token"]

    it_headers = {"Authorization": f"Bearer {it_tok}"}
    infra_headers = {"Authorization": f"Bearer {infra_tok}"}

    assert (await client.get("/api/owner/dashboard", headers=it_headers)).status_code == 403
    assert (await client.get("/api/owner/dashboard", headers=infra_headers)).status_code == 403
    assert (
        await client.post(
            "/api/infra/users",
            headers=infra_headers,
            json={
                "full_name": "Rogue",
                "email": "rogue@ownerqa.local",
                "password": "StrongPassword!123",
                "role": "IT_Security_Officer",
            },
        )
    ).status_code == 403

    # 6. Owner mints an email-locked pre-approved invite code + verifies OTP & email lock
    inv = await client.post(
        "/api/owner/invite-codes",
        headers=owner_headers,
        json={
            "assigned_role": "Agent_Builder",
            "target_email": "invited.builder@ownerqa.local",
            "max_uses": 1,
            "expires_hours": 24,
            "require_owner_final_approval": False,
        },
    )
    assert inv.status_code == 200
    raw_inv = inv.json()["raw_code"]

    # Wrong email against locked invite must be denied
    wrong_otp = await _verify_email_otp(client, "wrong@ownerqa.local", "Wrong Email")
    wrong_use = await client.post(
        "/api/auth/request-access",
        json={
            "full_name": "Wrong Email",
            "email": "wrong@ownerqa.local",
            "password": "StrongPassword!123",
            "workspace_or_invite_code": raw_inv,
            "requested_role": "Agent_Builder",
            "otp_challenge_id": wrong_otp,
        },
    )
    assert wrong_use.status_code == 403

    good_otp = await _verify_email_otp(client, "invited.builder@ownerqa.local", "Maya Builder")
    good_use = await client.post(
        "/api/auth/request-access",
        json={
            "full_name": "Maya Builder",
            "email": "invited.builder@ownerqa.local",
            "password": "StrongPassword!123",
            "workspace_or_invite_code": raw_inv,
            "requested_role": "Department_Operator",  # invite overrides cleanly to Agent_Builder
            "otp_challenge_id": good_otp,
        },
    )
    assert good_use.status_code == 200
    assert good_use.json()["approval_status"] == "approved"
    assert good_use.json()["user"]["role"] == "Agent_Builder"

    # 7. Owner transfers leadership to Maya Builder -> Maya unlocks /owner while former owner steps down
    maya_id = good_use.json()["user"]["id"]
    xfer = await client.post(
        "/api/owner/transfer-ownership",
        headers=owner_headers,
        json={
            "target_user_id": maya_id,
            "confirm_password": "StrongPassword!123",
            "demote_self_to": "IT_Security_Officer",
        },
    )
    assert xfer.status_code == 200
    assert xfer.json()["new_owner_email"] == "invited.builder@ownerqa.local"

    # Former boss (now IT_Security_Officer) is blocked from /owner; Maya can now open /owner!
    assert (await client.get("/api/owner/dashboard", headers=owner_headers)).status_code == 403
    maya_tok = (
        await client.post(
            "/api/auth/login",
            json={"email": "invited.builder@ownerqa.local", "password": "StrongPassword!123"},
        )
    ).json()["access_token"]
    assert (
        await client.get("/api/owner/dashboard", headers={"Authorization": f"Bearer {maya_tok}"})
    ).status_code == 200
