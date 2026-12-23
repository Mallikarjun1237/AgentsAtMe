from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hmac
import re
import secrets
import smtplib
from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.db import get_db
from app.models import Department, EmailOtpChallenge, Organization, RoleInviteCode, User
from app.schemas import (
    AcceptLegalRequest,
    AccessRequestSubmitPayload,
    ActivateLicenseRequest,
    CreateDepartmentRequest,
    CreateUserRequest,
    GenerateDemoLicenseRequest,
    LoginRequest,
    OtpRequestPayload,
    OtpVerifyPayload,
    PasswordResetConfirmPayload,
    PasswordResetRequestPayload,
    ProfilePasswordChangePayload,
    ProfilePasswordOtpRequest,
    RegisterOrgRequest,
    UpdateProfileRequest,
    WorkspaceLookupRequest,
)
from app.security import (
    client_ip_from_request,
    create_access_token,
    get_current_org,
    get_current_user,
    hash_password,
    require_roles,
    sha256_text,
    verify_password,
)
from app.services.audit_service import record_audit_event
from app.services.email_service import send_access_notification_email, send_otp_email
from app.services.legal_service import accept_legal_documents, get_org_legal_status
from app.services.license_service import (
    activate_signed_license,
    build_signed_offline_license,
    ensure_default_pilot_license,
    get_license_usage,
)

router = APIRouter(prefix="/api", tags=["auth-legal-license"])


def _user_dict(u: User) -> dict:
    return {
        "id": u.id,
        "org_id": u.org_id,
        "department_id": u.department_id,
        "full_name": u.full_name,
        "email": u.email,
        "phone": u.phone,
        "job_title": u.job_title,
        "role": u.role,
        "requested_role": getattr(u, "requested_role", u.role),
        "approval_status": getattr(u, "approval_status", "approved"),
        "is_active": getattr(u, "is_active", True),
    }


def _org_dict(org: Organization) -> dict:
    return {
        "id": org.id,
        "name": org.name,
        "legal_name": org.legal_name,
        "registration_number": org.registration_number,
        "industry": org.industry,
        "size_band": org.size_band,
        "deployment_mode": org.deployment_mode,
        "airgap_enforced": org.airgap_enforced,
        "join_code": getattr(org, "join_code", ""),
    }


def _as_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


async def _issue_otp_challenge(
    db: AsyncSession,
    *,
    email: str,
    full_name: str,
    length: int,
    purpose: str,
) -> dict:
    """Create, hash, and dispatch an OTP verification challenge for register, reset, or profile password change."""
    if not settings.smtp_configured and not settings.otp_dev_fallback:
        raise HTTPException(
            status_code=503,
            detail=(
                "Email OTP sender is not configured yet. Open .env in the project root, set "
                "SMTP_USER and SMTP_PASSWORD (use a Gmail 16-character App Password), and restart the backend."
            ),
        )

    code = f"{secrets.randbelow(10 ** length):0{length}d}"
    challenge = EmailOtpChallenge(
        purpose=purpose,
        email=email,
        full_name=full_name.strip(),
        code_length=length,
        code_hash="",
        expires_at=datetime.now(timezone.utc) + timedelta(minutes=10),
    )
    db.add(challenge)
    await db.flush()
    challenge.code_hash = sha256_text(f"{challenge.id}:{code}")

    if settings.smtp_configured:
        try:
            sender_email = await send_otp_email(
                to_email=email,
                full_name=full_name,
                code=code,
                length=length,
                purpose=purpose,
            )
        except smtplib.SMTPAuthenticationError as exc:
            await db.rollback()
            raise HTTPException(
                status_code=502,
                detail=(
                    "SMTP authentication failed while sending OTP email. "
                    "Verify SMTP_USER and use a 16-character Gmail App Password in .env."
                ),
            ) from exc
        except Exception as exc:
            await db.rollback()
            raise HTTPException(
                status_code=502,
                detail=f"Failed to send verification email via SMTP ({exc}). Check your .env SMTP settings.",
            ) from exc

        await db.commit()
        return {
            "challenge_id": challenge.id,
            "email": email,
            "length": length,
            "purpose": purpose,
            "expires_in_seconds": 600,
            "delivery_mode": "smtp_email",
            "sender_email": sender_email,
        }

    await db.commit()
    print(f"[AgentsAtMe Auth OTP:{purpose}] email={email} code={code} length={length}")
    return {
        "challenge_id": challenge.id,
        "email": email,
        "length": length,
        "purpose": purpose,
        "expires_in_seconds": 600,
        "delivery_mode": "local_office_dispatch",
        "local_dispatch_code": code,
    }


async def _consume_verified_otp(
    db: AsyncSession,
    *,
    challenge_id: str,
    email: str,
    expected_purpose: str,
) -> EmailOtpChallenge:
    challenge = (
        await db.execute(select(EmailOtpChallenge).where(EmailOtpChallenge.id == challenge_id))
    ).scalar_one_or_none()
    if (
        challenge is None
        or challenge.purpose != expected_purpose
        or challenge.email != email
        or not challenge.verified
        or challenge.consumed
    ):
        raise HTTPException(status_code=400, detail="Valid verified OTP challenge is required")
    if datetime.now(timezone.utc) > _as_utc(challenge.expires_at):
        raise HTTPException(status_code=400, detail="Verification code expired. Request a new code.")
    challenge.consumed = True
    return challenge


@router.post("/auth/otp/request")
async def request_registration_otp(req: OtpRequestPayload, db: AsyncSession = Depends(get_db)):
    existing = (await db.execute(select(User).where(User.email == req.email))).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(status_code=409, detail="Email is already registered")
    return await _issue_otp_challenge(
        db,
        email=req.email,
        full_name=req.full_name,
        length=req.length,
        purpose="register",
    )


@router.post("/auth/otp/verify")
async def verify_registration_otp(req: OtpVerifyPayload, db: AsyncSession = Depends(get_db)):
    challenge = (
        await db.execute(select(EmailOtpChallenge).where(EmailOtpChallenge.id == req.challenge_id))
    ).scalar_one_or_none()
    if challenge is None:
        raise HTTPException(status_code=404, detail="Verification session not found. Request a new code.")
    if challenge.consumed:
        raise HTTPException(status_code=400, detail="Verification code already used.")
    if datetime.now(timezone.utc) > _as_utc(challenge.expires_at):
        raise HTTPException(status_code=400, detail="Verification code expired. Request a new code.")
    if challenge.attempts >= challenge.max_attempts:
        raise HTTPException(status_code=429, detail="Too many incorrect tries. Request a fresh code.")

    submitted = re.sub(r"\s+", "", req.code)
    expected_hash = challenge.code_hash
    actual_hash = sha256_text(f"{challenge.id}:{submitted}")
    if len(submitted) != challenge.code_length or not hmac.compare_digest(actual_hash, expected_hash):
        challenge.attempts += 1
        await db.commit()
        remaining = max(0, challenge.max_attempts - challenge.attempts)
        return {
            "valid": False,
            "challenge_id": challenge.id,
            "attempts_remaining": remaining,
            "message": "Wrong code. Try again.",
        }

    challenge.verified = True
    await db.commit()
    return {
        "valid": True,
        "challenge_id": challenge.id,
        "attempts_remaining": max(0, challenge.max_attempts - challenge.attempts),
        "message": "Verified!",
    }


@router.post("/auth/register")
async def register_organization(req: RegisterOrgRequest, db: AsyncSession = Depends(get_db)):
    existing = (await db.execute(select(User).where(User.email == req.email))).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(status_code=409, detail="Email is already registered")

    if req.otp_challenge_id:
        await _consume_verified_otp(
            db,
            challenge_id=req.otp_challenge_id,
            email=req.email,
            expected_purpose="register",
        )

    org = Organization(
        name=req.org_name,
        legal_name=req.org_legal_name,
        registration_number=req.registration_number,
        industry=req.industry,
        size_band=req.size_band,
        deployment_mode=req.deployment_mode,
        airgap_enforced=(req.deployment_mode != "single_node_pilot"),
    )
    db.add(org)
    await db.flush()

    default_depts = [
        ("General Operations", "general-ops", "Default shared operations workspace"),
        ("Finance & Accounts", "finance-accounts", "Invoices, GST, ledgers, and spreadsheets"),
        ("Compliance & HR", "compliance-hr", "Policies, KYC, and employee manuals"),
    ]
    created_depts: list[Department] = []
    for name, slug, desc in default_depts:
        dept = Department(org_id=org.id, name=name, slug=slug, description=desc)
        db.add(dept)
        created_depts.append(dept)
    await db.flush()

    admin = User(
        org_id=org.id,
        department_id=created_depts[0].id,
        full_name=req.full_name,
        email=req.email,
        phone=req.phone,
        job_title=req.job_title,
        role="Org_Admin",
        requested_role="Org_Admin",
        approval_status="approved",
        password_hash=hash_password(req.password),
    )
    db.add(admin)
    await db.flush()

    await ensure_default_pilot_license(db, org)
    await record_audit_event(
        db,
        org_id=org.id,
        action="ORGANIZATION_REGISTERED",
        resource_type="organization",
        resource_id=org.id,
        details={"legal_name": org.legal_name, "deployment_mode": org.deployment_mode},
        actor_user_id=admin.id,
        actor_email=admin.email,
    )
    await db.commit()

    token = create_access_token({"sub": admin.id, "org_id": org.id, "role": admin.role})
    legal_status = await get_org_legal_status(db, org.id)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": _user_dict(admin),
        "organization": _org_dict(org),
        "departments": [{"id": d.id, "name": d.name, "slug": d.slug} for d in created_depts],
        "legal_status": legal_status,
    }


async def _resolve_workspace_or_invite(db: AsyncSession, raw_code: str) -> tuple[Organization, RoleInviteCode | None]:
    norm = raw_code.strip().upper()
    org = (await db.execute(select(Organization).where(Organization.join_code == norm))).scalar_one_or_none()
    if org is not None:
        return org, None

    invite = (
        await db.execute(select(RoleInviteCode).where(RoleInviteCode.code_hash == sha256_text(norm)))
    ).scalar_one_or_none()
    if invite is None:
        raise HTTPException(status_code=404, detail="Workspace or Invite Code not recognized")
    if invite.revoked:
        raise HTTPException(status_code=400, detail="This invite code has been revoked by the Organization Owner")
    if datetime.now(timezone.utc) > _as_utc(invite.expires_at):
        raise HTTPException(status_code=400, detail="This invite code has expired. Request a new one from your Owner.")
    if invite.used_count >= invite.max_uses:
        raise HTTPException(status_code=400, detail="This invite code has already reached its maximum uses.")

    org = (await db.execute(select(Organization).where(Organization.id == invite.org_id))).scalar_one_or_none()
    if org is None:
        raise HTTPException(status_code=404, detail="Workspace not found")
    return org, invite


@router.post("/auth/lookup-workspace")
async def lookup_workspace(req: WorkspaceLookupRequest, db: AsyncSession = Depends(get_db)):
    org, invite = await _resolve_workspace_or_invite(db, req.code)
    depts = (await db.execute(select(Department).where(Department.org_id == org.id))).scalars().all()
    return {
        "valid": True,
        "kind": "invite" if invite is not None else "workspace",
        "org_id": org.id,
        "org_name": org.name,
        "legal_name": org.legal_name,
        "departments": [{"id": d.id, "name": d.name, "slug": d.slug} for d in depts],
        "locked_role": invite.assigned_role if invite is not None else None,
        "locked_email": invite.target_email if (invite is not None and invite.target_email) else None,
        "require_owner_final_approval": invite.require_owner_final_approval if invite is not None else True,
    }


@router.post("/auth/request-access")
async def submit_access_request(req: AccessRequestSubmitPayload, db: AsyncSession = Depends(get_db)):
    existing = (await db.execute(select(User).where(User.email == req.email))).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(status_code=409, detail="An account or access request already exists for this email")

    org, invite = await _resolve_workspace_or_invite(db, req.workspace_or_invite_code)
    if invite is not None and invite.target_email and invite.target_email.lower() != req.email:
        raise HTTPException(
            status_code=403,
            detail=f"This invite code is locked to {invite.target_email}",
        )

    await _consume_verified_otp(
        db,
        challenge_id=req.otp_challenge_id,
        email=req.email,
        expected_purpose="register",
    )

    depts = (await db.execute(select(Department).where(Department.org_id == org.id))).scalars().all()
    dept_ids = {d.id for d in depts}
    chosen_dept_id = req.department_id if req.department_id in dept_ids else (depts[0].id if depts else None)

    if invite is not None:
        target_role = invite.assigned_role
        if invite.department_id and invite.department_id in dept_ids:
            chosen_dept_id = invite.department_id
        needs_approval = bool(invite.require_owner_final_approval)
        invite.used_count += 1
    else:
        target_role = req.requested_role
        needs_approval = True

    approval_status = "pending" if needs_approval else "approved"
    assigned_role_now = target_role if not needs_approval else "Department_Operator"

    applicant = User(
        org_id=org.id,
        department_id=chosen_dept_id,
        full_name=req.full_name.strip(),
        email=req.email,
        phone=req.phone.strip(),
        job_title=(req.job_title.strip() or target_role.replace("_", " ")),
        role=assigned_role_now,
        requested_role=target_role,
        approval_status=approval_status,
        request_note=req.request_note.strip(),
        reviewed_by_user_id=(invite.created_by if (invite is not None and not needs_approval) else None),
        reviewed_at=(datetime.now(timezone.utc) if not needs_approval else None),
        decision_note=(
            "Activated via Owner pre-approved invite code + Email OTP verification."
            if not needs_approval
            else ""
        ),
        password_hash=hash_password(req.password),
    )
    db.add(applicant)
    await db.flush()

    await record_audit_event(
        db,
        org_id=org.id,
        action="ACCESS_REQUEST_APPROVED_VIA_INVITE" if not needs_approval else "ACCESS_REQUEST_SUBMITTED",
        resource_type="user",
        resource_id=applicant.id,
        details={
            "email": applicant.email,
            "requested_role": target_role,
            "approval_status": approval_status,
            "via_invite": invite is not None,
        },
        actor_user_id=applicant.id,
        actor_email=applicant.email,
    )
    await db.commit()

    if needs_approval:
        owners = (
            await db.execute(
                select(User).where(
                    User.org_id == org.id,
                    User.role == "Org_Admin",
                    User.approval_status == "approved",
                    User.is_active.is_(True),
                )
            )
        ).scalars().all()
        for owner in owners:
            await send_access_notification_email(
                to_email=owner.email,
                subject=f"[AgentsAtMe] Access request: {applicant.full_name} ({target_role})",
                heading=f"New {target_role.replace('_', ' ')} Request",
                body_text=(
                    f"{applicant.full_name} ({applicant.email}) verified their email and requested "
                    f"{target_role} access for {org.name}.\n\n"
                    f"Note: {applicant.request_note or 'None provided'}\n\n"
                    "Open your Owner Console (/owner) to approve or decline this request."
                ),
            )

    return {
        "requested": True,
        "approval_status": approval_status,
        "requested_role": target_role,
        "org_name": org.name,
        "user": _user_dict(applicant),
        "message": (
            f"Verified! {org.name} activated your {target_role} account via Owner invite. You can sign in now."
            if not needs_approval
            else f"Email verified! Your {target_role.replace('_', ' ')} request for {org.name} is now queued for Organization Owner approval on /owner."
        ),
    }


@router.post("/auth/login")
async def login(req: LoginRequest, db: AsyncSession = Depends(get_db)):
    email = req.email.strip().lower()
    user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    if user is None or not verify_password(req.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password")

    org = (await db.execute(select(Organization).where(Organization.id == user.org_id))).scalar_one()
    if getattr(user, "approval_status", "approved") == "pending":
        raise HTTPException(
            status_code=403,
            detail={
                "code": "PENDING_APPROVAL",
                "approval_status": "pending",
                "requested_role": getattr(user, "requested_role", user.role),
                "org_name": org.name,
                "message": (
                    f"Your email is verified, and your request for {getattr(user, 'requested_role', user.role)} "
                    f"access at {org.name} is awaiting Organization Owner approval on /owner."
                ),
            },
        )
    if getattr(user, "approval_status", "approved") == "rejected":
        raise HTTPException(
            status_code=403,
            detail={
                "code": "REQUEST_REJECTED",
                "approval_status": "rejected",
                "org_name": org.name,
                "decision_note": getattr(user, "decision_note", ""),
                "message": (
                    f"Your access request for {org.name} was declined by the Organization Owner."
                    + (f" Note: {user.decision_note}" if getattr(user, "decision_note", "") else "")
                ),
            },
        )
    if not user.is_active:
        raise HTTPException(status_code=403, detail="This account has been deactivated by the Organization Owner.")
    await record_audit_event(
        db,
        org_id=org.id,
        action="USER_LOGIN",
        resource_type="user",
        resource_id=user.id,
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()

    token = create_access_token({"sub": user.id, "org_id": org.id, "role": user.role})
    legal_status = await get_org_legal_status(db, org.id)
    depts = (await db.execute(select(Department).where(Department.org_id == org.id))).scalars().all()
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": _user_dict(user),
        "organization": _org_dict(org),
        "departments": [{"id": d.id, "name": d.name, "slug": d.slug} for d in depts],
        "legal_status": legal_status,
    }


@router.post("/auth/password-reset/request")
async def request_password_reset_otp(
    req: PasswordResetRequestPayload,
    db: AsyncSession = Depends(get_db),
):
    user = (await db.execute(select(User).where(User.email == req.email))).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=404, detail="No registered account found for that email")
    return await _issue_otp_challenge(
        db,
        email=user.email,
        full_name=user.full_name,
        length=req.length,
        purpose="password_reset",
    )


@router.post("/auth/password-reset/confirm")
async def confirm_password_reset(
    req: PasswordResetConfirmPayload,
    db: AsyncSession = Depends(get_db),
):
    user = (await db.execute(select(User).where(User.email == req.email))).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=404, detail="No registered account found for that email")

    await _consume_verified_otp(
        db,
        challenge_id=req.challenge_id,
        email=user.email,
        expected_purpose="password_reset",
    )
    user.password_hash = hash_password(req.new_password)
    await record_audit_event(
        db,
        org_id=user.org_id,
        action="USER_PASSWORD_RESET",
        resource_type="user",
        resource_id=user.id,
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()
    return {"reset": True, "message": "Password reset successfully. Sign in with your new password."}


@router.get("/auth/me")
async def me(
    user: User = Depends(get_current_user),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    depts = (await db.execute(select(Department).where(Department.org_id == org.id))).scalars().all()
    legal_status = await get_org_legal_status(db, org.id)
    return {
        "user": _user_dict(user),
        "organization": _org_dict(org),
        "departments": [{"id": d.id, "name": d.name, "slug": d.slug} for d in depts],
        "legal_status": legal_status,
    }


@router.post("/auth/cancel-onboarding")
async def cancel_pending_onboarding(
    user: User = Depends(get_current_user),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    legal_status = await get_org_legal_status(db, org.id)
    if legal_status["all_accepted"]:
        raise HTTPException(
            status_code=400,
            detail="Workspace agreements are already accepted. Use Sign Out instead.",
        )

    if user.role == "Org_Admin":
        user_email = user.email
        org_id = org.id
        db.expunge_all()
        await db.execute(delete(EmailOtpChallenge).where(EmailOtpChallenge.email == user_email))
        await db.execute(delete(Organization).where(Organization.id == org_id))
        await db.commit()
        return {
            "cancelled": True,
            "registration_deleted": True,
            "message": "Pending workspace registration cancelled cleanly.",
        }

    return {
        "cancelled": True,
        "registration_deleted": False,
        "message": "Signed out of pending session.",
    }


@router.patch("/auth/profile")
@router.post("/auth/profile")
@router.put("/auth/profile")
async def update_profile(
    req: UpdateProfileRequest,
    user: User = Depends(get_current_user),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    if req.department_id:
        dept = (
            await db.execute(
                select(Department).where(
                    Department.id == req.department_id,
                    Department.org_id == org.id,
                )
            )
        ).scalar_one_or_none()
        if dept is None:
            raise HTTPException(status_code=404, detail="Selected department was not found")
        user.department_id = dept.id

    user.full_name = req.full_name.strip()
    user.phone = req.phone.strip()
    user.job_title = req.job_title.strip()

    if user.role == "Org_Admin":
        if req.org_name is not None:
            org.name = req.org_name.strip()
        if req.org_legal_name is not None:
            org.legal_name = req.org_legal_name.strip()
        if req.industry is not None:
            org.industry = req.industry.strip()
        if req.size_band is not None:
            org.size_band = req.size_band.strip()
        if req.registration_number is not None:
            org.registration_number = req.registration_number.strip()
        if req.deployment_mode is not None:
            org.deployment_mode = req.deployment_mode
            org.airgap_enforced = req.deployment_mode != "single_node_pilot"

    await record_audit_event(
        db,
        org_id=org.id,
        action="USER_PROFILE_UPDATED",
        resource_type="user",
        resource_id=user.id,
        details={"email_locked": user.email, "department_id": user.department_id},
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()
    await db.refresh(user)
    await db.refresh(org)
    depts = (await db.execute(select(Department).where(Department.org_id == org.id))).scalars().all()
    return {
        "user": _user_dict(user),
        "organization": _org_dict(org),
        "departments": [{"id": d.id, "name": d.name, "slug": d.slug} for d in depts],
    }


@router.post("/auth/profile/password-otp/request")
async def request_profile_password_otp(
    req: ProfilePasswordOtpRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await _issue_otp_challenge(
        db,
        email=user.email,
        full_name=user.full_name,
        length=req.length,
        purpose="profile_password_change",
    )


@router.post("/auth/profile/password-change")
async def change_profile_password(
    req: ProfilePasswordChangePayload,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await _consume_verified_otp(
        db,
        challenge_id=req.challenge_id,
        email=user.email,
        expected_purpose="profile_password_change",
    )
    user.password_hash = hash_password(req.new_password)
    await record_audit_event(
        db,
        org_id=user.org_id,
        action="USER_PASSWORD_CHANGED",
        resource_type="user",
        resource_id=user.id,
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()
    return {"changed": True, "message": "Password changed cleanly."}


@router.get("/org/departments")
async def list_departments(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    depts = (await db.execute(select(Department).where(Department.org_id == user.org_id))).scalars().all()
    return [{"id": d.id, "name": d.name, "slug": d.slug, "description": d.description} for d in depts]


@router.post("/org/departments")
async def create_department(
    req: CreateDepartmentRequest,
    user: User = Depends(require_roles("Org_Admin", "IT_Security_Officer")),
    db: AsyncSession = Depends(get_db),
):
    slug = re.sub(r"[^a-z0-9]+", "-", req.name.strip().lower()).strip("-") or "dept"
    dept = Department(org_id=user.org_id, name=req.name, slug=slug, description=req.description)
    db.add(dept)
    await db.flush()
    await record_audit_event(
        db,
        org_id=user.org_id,
        action="DEPARTMENT_CREATED",
        resource_type="department",
        resource_id=dept.id,
        details={"name": dept.name},
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()
    return {"id": dept.id, "name": dept.name, "slug": dept.slug, "description": dept.description}


@router.get("/org/users")
async def list_users(
    user: User = Depends(require_roles("Org_Admin", "IT_Security_Officer", "Auditor")),
    db: AsyncSession = Depends(get_db),
):
    users = (await db.execute(select(User).where(User.org_id == user.org_id))).scalars().all()
    return [_user_dict(u) for u in users]


@router.get("/org/verifiers")
async def list_it_verifiers(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    users = (
        await db.execute(
            select(User).where(
                User.org_id == user.org_id,
                User.role.in_(["IT_Security_Officer", "Org_Admin"]),
                User.approval_status == "approved",
                User.is_active.is_(True),
            )
        )
    ).scalars().all()
    return [_user_dict(u) for u in users]


@router.post("/org/users")
async def create_org_user(
    req: CreateUserRequest,
    admin: User = Depends(require_roles("Org_Admin")),
    db: AsyncSession = Depends(get_db),
):
    email = req.email.strip().lower()
    if (await db.execute(select(User).where(User.email == email))).scalar_one_or_none():
        raise HTTPException(status_code=409, detail="Email already exists")
    new_u = User(
        org_id=admin.org_id,
        department_id=req.department_id,
        full_name=req.full_name,
        email=email,
        phone=req.phone,
        job_title=req.job_title,
        role=req.role,
        requested_role=req.role,
        approval_status="approved",
        reviewed_by_user_id=admin.id,
        reviewed_at=datetime.now(timezone.utc),
        decision_note="Created directly by Organization Owner.",
        password_hash=hash_password(req.password),
    )
    db.add(new_u)
    await db.flush()
    await record_audit_event(
        db,
        org_id=admin.org_id,
        action="ORG_USER_CREATED",
        resource_type="user",
        resource_id=new_u.id,
        details={"email": new_u.email, "role": new_u.role, "department_id": new_u.department_id},
        actor_user_id=admin.id,
        actor_email=admin.email,
    )
    await db.commit()
    return _user_dict(new_u)


@router.get("/legal/documents")
async def get_legal_documents(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await get_org_legal_status(db, user.org_id)


@router.post("/legal/accept")
async def accept_legal(
    req: AcceptLegalRequest,
    request: Request,
    user: User = Depends(get_current_user),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    cert = await accept_legal_documents(
        db,
        org=org,
        user=user,
        accepted_document_ids=req.accepted_document_ids,
        signer_confirmation_name=req.signer_confirmation_name,
        acknowledged_platform_only_liability=req.acknowledged_platform_only_liability,
        ip_address=client_ip_from_request(request),
    )
    return {"accepted": True, "certificate": cert}


@router.get("/legal/certificate")
async def get_legal_certificate(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    status_info = await get_org_legal_status(db, user.org_id)
    if not status_info["latest_certificate"]:
        raise HTTPException(status_code=404, detail="No legal acceptance certificate generated yet")
    return status_info["latest_certificate"]


@router.get("/license/status")
async def license_status(
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    return await get_license_usage(db, org)


@router.post("/license/activate")
async def activate_license(
    req: ActivateLicenseRequest,
    user: User = Depends(require_roles("Org_Admin", "IT_Security_Officer")),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    lic = await activate_signed_license(
        db,
        org=org,
        user=user,
        license_payload=req.license_payload,
        signature_b64=req.signature_b64,
    )
    return {"activated": True, "tier": lic.tier, "license_key_id": lic.license_key_id}


@router.post("/license/demo-generate")
async def generate_demo_signed_license(
    req: GenerateDemoLicenseRequest,
    _user: User = Depends(require_roles("Org_Admin")),
    org: Organization = Depends(get_current_org),
):
    return build_signed_offline_license(org=org, tier=req.tier, days_valid=req.days_valid)
