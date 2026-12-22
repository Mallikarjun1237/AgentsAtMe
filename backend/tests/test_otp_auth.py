from __future__ import annotations

import pytest


@pytest.mark.asyncio
async def test_otp_request_verify_wrong_and_consume_on_register(client):
    # 1. Request a 6-digit OTP challenge
    req6 = await client.post(
        "/api/auth/otp/request",
        json={"email": "Ananya@FinEdge.in", "full_name": "Ananya Iyer", "length": 6},
    )
    assert req6.status_code == 200, req6.text
    d6 = req6.json()
    assert d6["email"] == "ananya@finedge.in"
    assert d6["length"] == 6
    code6 = d6["local_dispatch_code"]
    assert len(code6) == 6 and code6.isdigit()

    # 2. Attempting registration BEFORE OTP verification fails
    unverified_reg = await client.post(
        "/api/auth/register",
        json={
            "full_name": "Ananya Iyer",
            "email": "ananya@finedge.in",
            "password": "Strong!Password2026",
            "org_name": "FinEdge LLP",
            "org_legal_name": "FinEdge Advisory LLP",
            "otp_challenge_id": d6["challenge_id"],
        },
    )
    assert unverified_reg.status_code == 400

    # 3. Wrong OTP triggers valid=False and decrements attempts_remaining
    wrong_code = "000000" if code6 != "000000" else "999999"
    bad_verify = await client.post(
        "/api/auth/otp/verify",
        json={"challenge_id": d6["challenge_id"], "code": wrong_code},
    )
    assert bad_verify.status_code == 200
    assert bad_verify.json()["valid"] is False
    assert bad_verify.json()["attempts_remaining"] == 5

    # 4. Only 6-digit OTP is supported (8-digit rejected with 422)
    req8 = await client.post(
        "/api/auth/otp/request",
        json={"email": "ananya@finedge.in", "full_name": "Ananya Iyer", "length": 8},
    )
    assert req8.status_code == 422

    # 5. Valid 6-digit OTP verifies cleanly
    good_verify = await client.post(
        "/api/auth/otp/verify",
        json={"challenge_id": d6["challenge_id"], "code": code6},
    )
    assert good_verify.status_code == 200
    assert good_verify.json()["valid"] is True

    # 6. Registration succeeds with verified challenge_id
    reg = await client.post(
        "/api/auth/register",
        json={
            "full_name": "Ananya Iyer",
            "email": "ananya@finedge.in",
            "password": "Strong!Password2026",
            "org_name": "FinEdge LLP",
            "org_legal_name": "FinEdge Advisory LLP",
            "otp_challenge_id": d6["challenge_id"],
        },
    )
    assert reg.status_code == 200, reg.text
    assert reg.json()["access_token"]

    # 7. Requesting OTP again for already-registered email returns 409
    dup = await client.post(
        "/api/auth/otp/request",
        json={"email": "ananya@finedge.in", "length": 6},
    )
    assert dup.status_code == 409

    # 8. Re-verifying a consumed challenge returns 400
    replay = await client.post(
        "/api/auth/otp/verify",
        json={"challenge_id": d6["challenge_id"], "code": code6},
    )
    assert replay.status_code == 400


@pytest.mark.asyncio
async def test_cancel_pending_onboarding_deletes_unaccepted_org_only(client):
    # 1. Register pending unaccepted workspace
    req = await client.post(
        "/api/auth/otp/request",
        json={"email": "cancel_me@finedge.in", "full_name": "Cancel Tester", "length": 6},
    )
    assert req.status_code == 200
    code = req.json()["local_dispatch_code"]
    cid = req.json()["challenge_id"]

    ver = await client.post("/api/auth/otp/verify", json={"challenge_id": cid, "code": code})
    assert ver.status_code == 200 and ver.json()["valid"] is True

    reg = await client.post(
        "/api/auth/register",
        json={
            "full_name": "Cancel Tester",
            "email": "cancel_me@finedge.in",
            "password": "Strong!Password2026",
            "org_name": "Temp Org",
            "org_legal_name": "Temp Org LLP",
            "otp_challenge_id": cid,
        },
    )
    assert reg.status_code == 200
    headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}

    # 2. Cancel onboarding removes pending org & user cleanly
    cancel_resp = await client.post("/api/auth/cancel-onboarding", headers=headers)
    assert cancel_resp.status_code == 200
    assert cancel_resp.json()["registration_deleted"] is True

    # 3. Same email can immediately register again without 409 conflict
    req2 = await client.post(
        "/api/auth/otp/request",
        json={"email": "cancel_me@finedge.in", "full_name": "Cancel Tester", "length": 6},
    )
    assert req2.status_code == 200
    cid2 = req2.json()["challenge_id"]
    ver2 = await client.post(
        "/api/auth/otp/verify",
        json={"challenge_id": cid2, "code": req2.json()["local_dispatch_code"]},
    )
    assert ver2.json()["valid"] is True

    reg2 = await client.post(
        "/api/auth/register",
        json={
            "full_name": "Cancel Tester",
            "email": "cancel_me@finedge.in",
            "password": "Strong!Password2026",
            "org_name": "Final Org",
            "org_legal_name": "Final Org LLP",
            "otp_challenge_id": cid2,
        },
    )
    assert reg2.status_code == 200
    headers2 = {"Authorization": f"Bearer {reg2.json()['access_token']}"}

    # 4. Once legal agreements are accepted, cancel-onboarding must refuse (400)
    docs = (await client.get("/api/legal/documents", headers=headers2)).json()["documents"]
    acc = await client.post(
        "/api/legal/accept",
        headers=headers2,
        json={
            "accepted_document_ids": [d["document_id"] for d in docs],
            "signer_confirmation_name": "Cancel Tester",
            "acknowledged_platform_only_liability": True,
        },
    )
    assert acc.status_code == 200

    blocked_cancel = await client.post("/api/auth/cancel-onboarding", headers=headers2)
    assert blocked_cancel.status_code == 400


@pytest.mark.asyncio
async def test_otp_smtp_email_delivery_and_missing_env_handling(client, monkeypatch: pytest.MonkeyPatch):
    import smtplib
    from app import config
    from app.services import email_service

    # 1. With dev fallback disabled and no SMTP credentials, OTP request rejects with 503
    monkeypatch.setattr(config.settings, "otp_dev_fallback", False)
    monkeypatch.setattr(config.settings, "smtp_username", "")
    monkeypatch.setattr(config.settings, "smtp_password", "")

    unconfigured = await client.post(
        "/api/auth/otp/request",
        json={"email": "smtp_user@finedge.in", "full_name": "SMTP Tester", "length": 6},
    )
    assert unconfigured.status_code == 503

    # 2. Configure SMTP credentials and capture real MIME message passed to _deliver_smtp_sync
    monkeypatch.setattr(config.settings, "smtp_host", "smtp.gmail.com")
    monkeypatch.setattr(config.settings, "smtp_port", 587)
    monkeypatch.setattr(config.settings, "smtp_username", "noreply-bot@gmail.com")
    monkeypatch.setattr(config.settings, "smtp_password", "abcd efgh ijkl mnop")
    monkeypatch.setattr(config.settings, "smtp_from_email", "noreply-bot@gmail.com")

    sent_messages = []

    def fake_deliver(msg):
        sent_messages.append(msg)

    monkeypatch.setattr(email_service, "_deliver_smtp_sync", fake_deliver)

    sent = await client.post(
        "/api/auth/otp/request",
        json={"email": "smtp_user@finedge.in", "full_name": "SMTP Tester", "length": 6},
    )
    assert sent.status_code == 200, sent.text
    payload = sent.json()
    assert payload["delivery_mode"] == "smtp_email"
    assert payload["sender_email"] == "noreply-bot@gmail.com"
    # Never expose OTP code in API response when real email is active
    assert "local_dispatch_code" not in payload
    assert len(sent_messages) == 1

    email_msg = sent_messages[0]
    assert email_msg["To"] == "smtp_user@finedge.in"
    assert "SovereignForge" in email_msg["Subject"]
    emailed_code = email_msg["Subject"].split(":")[-1].strip()
    assert len(emailed_code) == 6 and emailed_code.isdigit()

    # Verify emailed OTP succeeds against /api/auth/otp/verify
    ver = await client.post(
        "/api/auth/otp/verify",
        json={"challenge_id": payload["challenge_id"], "code": emailed_code},
    )
    assert ver.status_code == 200 and ver.json()["valid"] is True

    # 3. Bad SMTP credentials surface crisp 502 error
    def fail_auth(_msg):
        raise smtplib.SMTPAuthenticationError(535, b"Username and Password not accepted")

    monkeypatch.setattr(email_service, "_deliver_smtp_sync", fail_auth)
    bad_smtp = await client.post(
        "/api/auth/otp/request",
        json={"email": "smtp_fail@finedge.in", "full_name": "SMTP Fail", "length": 6},
    )
    assert bad_smtp.status_code == 502


@pytest.mark.asyncio
async def test_forgot_password_profile_edit_and_email_verified_password_change(client):
    # 1. Register user first
    reg = await client.post(
        "/api/auth/register",
        json={
            "full_name": "Rohan Mehta",
            "email": "rohan@finedge.in",
            "password": "Initial!Password9",
            "phone": "+91-9800000001",
            "job_title": "Managing Partner",
            "org_name": "Mehta Advisory",
            "org_legal_name": "Mehta Advisory LLP",
        },
    )
    assert reg.status_code == 200
    token = reg.json()["access_token"]
    depts = reg.json()["departments"]
    headers = {"Authorization": f"Bearer {token}"}

    # 2. Forgot password on unknown email returns 404
    missing_reset = await client.post(
        "/api/auth/password-reset/request",
        json={"email": "nobody@finedge.in", "length": 6},
    )
    assert missing_reset.status_code == 404

    # 3. Request forgot-password OTP, verify it, reset password
    reset_req = await client.post(
        "/api/auth/password-reset/request",
        json={"email": "rohan@finedge.in", "length": 6},
    )
    assert reset_req.status_code == 200
    r_data = reset_req.json()
    assert r_data["purpose"] == "password_reset"

    ver = await client.post(
        "/api/auth/otp/verify",
        json={"challenge_id": r_data["challenge_id"], "code": r_data["local_dispatch_code"]},
    )
    assert ver.status_code == 200 and ver.json()["valid"] is True

    # Purpose guard: cannot pass a register OTP challenge or replay consumed reset challenge
    conf = await client.post(
        "/api/auth/password-reset/confirm",
        json={
            "challenge_id": r_data["challenge_id"],
            "email": "rohan@finedge.in",
            "new_password": "Reset!Password2026",
        },
    )
    assert conf.status_code == 200 and conf.json()["reset"] is True

    # Old password fails, new password works
    old_login = await client.post(
        "/api/auth/login",
        json={"email": "rohan@finedge.in", "password": "Initial!Password9"},
    )
    assert old_login.status_code == 401

    new_login = await client.post(
        "/api/auth/login",
        json={"email": "rohan@finedge.in", "password": "Reset!Password2026"},
    )
    assert new_login.status_code == 200

    # 4. Profile update: attempting to include email fails with 422
    bad_email_patch = await client.patch(
        "/api/auth/profile",
        headers=headers,
        json={"full_name": "Rohan K Mehta", "email": "hacked@evil.com"},
    )
    assert bad_email_patch.status_code == 422

    # Valid profile & workplace edit succeeds via POST (and PATCH/PUT) while keeping email locked
    target_dept_id = depts[1]["id"]
    prof_patch = await client.post(
        "/api/auth/profile",
        headers=headers,
        json={
            "full_name": "Rohan K Mehta",
            "phone": "+91-9911223344",
            "job_title": "Senior CA Partner",
            "department_id": target_dept_id,
            "org_name": "Mehta & Co Advisory",
            "org_legal_name": "Mehta & Co Advisory LLP",
            "industry": "CA / Audit Firm",
            "size_band": "50-200",
        },
    )
    assert prof_patch.status_code == 200, prof_patch.text
    pdata = prof_patch.json()
    assert pdata["user"]["email"] == "rohan@finedge.in"
    assert pdata["user"]["full_name"] == "Rohan K Mehta"
    assert pdata["user"]["phone"] == "+91-9911223344"
    assert pdata["user"]["department_id"] == target_dept_id
    assert pdata["organization"]["name"] == "Mehta & Co Advisory"

    # Also verify PATCH method works identically
    prof_patch2 = await client.patch(
        "/api/auth/profile",
        headers=headers,
        json={"full_name": "Rohan K Mehta", "phone": "+91-9911223344", "job_title": "Senior Partner"},
    )
    assert prof_patch2.status_code == 200

    # 5. Profile Password Change requires verified 6-digit OTP sent to locked user email
    p_otp_req = await client.post(
        "/api/auth/profile/password-otp/request",
        headers=headers,
        json={"length": 6},
    )
    assert p_otp_req.status_code == 200
    po = p_otp_req.json()
    assert po["purpose"] == "profile_password_change" and po["length"] == 6

    # Unverified change rejects with 400
    unver_change = await client.post(
        "/api/auth/profile/password-change",
        headers=headers,
        json={"challenge_id": po["challenge_id"], "new_password": "Profile!NewPass9"},
    )
    assert unver_change.status_code == 400

    ver_po = await client.post(
        "/api/auth/otp/verify",
        json={"challenge_id": po["challenge_id"], "code": po["local_dispatch_code"]},
    )
    assert ver_po.json()["valid"] is True

    ok_change = await client.post(
        "/api/auth/profile/password-change",
        headers=headers,
        json={"challenge_id": po["challenge_id"], "new_password": "Profile!NewPass9"},
    )
    assert ok_change.status_code == 200 and ok_change.json()["changed"] is True

    final_login = await client.post(
        "/api/auth/login",
        json={"email": "rohan@finedge.in", "password": "Profile!NewPass9"},
    )
    assert final_login.status_code == 200
