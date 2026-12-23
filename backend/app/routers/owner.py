from __future__ import annotations

from datetime import datetime, timedelta, timezone
import secrets
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import AuditEvent, Department, Organization, RoleInviteCode, User, new_join_code
from app.routers.auth_legal import _org_dict, _user_dict
from app.schemas import (
    CreateUserRequest,
    OwnerDecisionRequest,
    OwnerInviteCreateRequest,
    OwnerTransferRequest,
    OwnerUpdateUserRoleRequest,
)
from app.security import get_current_org, hash_password, sha256_text, verify_password
from app.services.audit_service import record_audit_event
from app.services.email_service import send_access_notification_email
from app.services.legal_service import require_legal_accepted

router = APIRouter(prefix="/api/owner", tags=["organization-owner"])


def _require_org_owner(user: User = Depends(require_legal_accepted)) -> User:
    if user.role != "Org_Admin":
        raise HTTPException(
            status_code=403,
            detail="Restricted strictly to the Organization Owner (Org_Admin).",
        )
    return user


def _serialize_user_owner(u: User, dept_map: dict[str, str], reviewer_map: dict[str, str]) -> dict:
    base = _user_dict(u)
    base.update(
        {
            "department_name": dept_map.get(u.department_id or "", "Workspace"),
            "request_note": getattr(u, "request_note", ""),
            "decision_note": getattr(u, "decision_note", ""),
            "reviewed_by_name": reviewer_map.get(getattr(u, "reviewed_by_user_id", "") or "", None),
            "reviewed_at": u.reviewed_at.isoformat() if getattr(u, "reviewed_at", None) else None,
            "created_at": u.created_at.isoformat() if u.created_at else None,
        }
    )
    return base


def _serialize_invite(inv: RoleInviteCode, dept_map: dict[str, str]) -> dict:
    now = datetime.now(timezone.utc)
    exp = inv.expires_at if inv.expires_at.tzinfo is not None else inv.expires_at.replace(tzinfo=timezone.utc)
    return {
        "id": inv.id,
        "code_hint": inv.code_hint,
        "assigned_role": inv.assigned_role,
        "department_id": inv.department_id,
        "department_name": dept_map.get(inv.department_id or "", "Default"),
        "target_email": inv.target_email,
        "max_uses": inv.max_uses,
        "used_count": inv.used_count,
        "require_owner_final_approval": inv.require_owner_final_approval,
        "revoked": inv.revoked,
        "expired": now > exp,
        "expires_at": exp.isoformat(),
        "created_at": inv.created_at.isoformat() if inv.created_at else None,
    }


@router.get("/dashboard")
async def owner_dashboard(
    owner: User = Depends(_require_org_owner),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    depts = (await db.execute(select(Department).where(Department.org_id == org.id))).scalars().all()
    dept_map = {d.id: d.name for d in depts}

    all_users = (
        await db.execute(
            select(User).where(User.org_id == org.id).order_by(desc(User.created_at))
        )
    ).scalars().all()
    user_name_map = {u.id: u.full_name for u in all_users}

    serialized = [_serialize_user_owner(u, dept_map, user_name_map) for u in all_users]
    pending = [u for u in serialized if u["approval_status"] == "pending"]
    active = [u for u in serialized if u["approval_status"] == "approved"]
    rejected = [u for u in serialized if u["approval_status"] == "rejected"]

    invites = (
        await db.execute(
            select(RoleInviteCode)
            .where(RoleInviteCode.org_id == org.id)
            .order_by(desc(RoleInviteCode.created_at))
        )
    ).scalars().all()

    recent_audit = (
        await db.execute(
            select(AuditEvent)
            .where(AuditEvent.org_id == org.id)
            .order_by(desc(AuditEvent.created_at))
            .limit(30)
        )
    ).scalars().all()

    return {
        "organization": _org_dict(org),
        "departments": [{"id": d.id, "name": d.name, "slug": d.slug} for d in depts],
        "pending_requests": pending,
        "active_users": active,
        "rejected_requests": rejected,
        "invite_codes": [_serialize_invite(i, dept_map) for i in invites],
        "recent_events": [
            {
                "id": a.id,
                "action": a.action,
                "actor_email": a.actor_email,
                "details": a.details_json,
                "created_at": a.created_at.isoformat() if a.created_at else None,
            }
            for a in recent_audit
        ],
    }


@router.post("/requests/{user_id}/decide")
async def owner_decide_access_request(
    user_id: str,
    req: OwnerDecisionRequest,
    owner: User = Depends(_require_org_owner),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    applicant = (
        await db.execute(select(User).where(User.id == user_id, User.org_id == org.id))
    ).scalar_one_or_none()
    if applicant is None:
        raise HTTPException(status_code=404, detail="Access request user not found")

    if req.decision == "approved":
        final_role = req.assigned_role or applicant.requested_role or "Department_Operator"
        applicant.approval_status = "approved"
        applicant.role = final_role
        applicant.is_active = True
        if req.department_id:
            applicant.department_id = req.department_id
        applicant.reviewed_by_user_id = owner.id
        applicant.reviewed_at = datetime.now(timezone.utc)
        applicant.decision_note = req.decision_note.strip() or f"Approved as {final_role}."
        action_name = "ACCESS_REQUEST_APPROVED"
    else:
        applicant.approval_status = "rejected"
        applicant.reviewed_by_user_id = owner.id
        applicant.reviewed_at = datetime.now(timezone.utc)
        applicant.decision_note = req.decision_note.strip() or "Declined by Organization Owner."
        action_name = "ACCESS_REQUEST_REJECTED"

    await record_audit_event(
        db,
        org_id=org.id,
        action=action_name,
        resource_type="user",
        resource_id=applicant.id,
        details={
            "applicant_email": applicant.email,
            "requested_role": applicant.requested_role,
            "final_role": applicant.role,
            "decision": req.decision,
            "decision_note": applicant.decision_note,
        },
        actor_user_id=owner.id,
        actor_email=owner.email,
    )
    await db.commit()

    await send_access_notification_email(
        to_email=applicant.email,
        subject=(
            f"[AgentsAtMe] Access approved ({applicant.role}) for {org.name}"
            if req.decision == "approved"
            else f"[AgentsAtMe] Access request declined for {org.name}"
        ),
        heading=(
            "Your AgentsAtMe account has been approved"
            if req.decision == "approved"
            else "Your access request was declined"
        ),
        body_text=(
            f"Organization Owner {owner.full_name} approved your {applicant.role.replace('_', ' ')} access "
            f"for {org.name}.\n\nNote: {applicant.decision_note}"
            if req.decision == "approved"
            else f"Organization Owner {owner.full_name} declined your access request for {org.name}.\n\nNote: {applicant.decision_note}"
        ),
    )

    depts = (await db.execute(select(Department).where(Department.org_id == org.id))).scalars().all()
    return _serialize_user_owner(applicant, {d.id: d.name for d in depts}, {owner.id: owner.full_name})


@router.post("/users")
async def owner_create_user(
    req: CreateUserRequest,
    owner: User = Depends(_require_org_owner),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    email = req.email.strip().lower()
    if (await db.execute(select(User).where(User.email == email))).scalar_one_or_none():
        raise HTTPException(status_code=409, detail="Email already exists")

    depts = (await db.execute(select(Department).where(Department.org_id == org.id))).scalars().all()
    dept_ids = {d.id for d in depts}
    dept_id = req.department_id if req.department_id in dept_ids else (depts[0].id if depts else None)

    new_u = User(
        org_id=org.id,
        department_id=dept_id,
        full_name=req.full_name.strip(),
        email=email,
        phone=req.phone.strip(),
        job_title=(req.job_title.strip() or req.role.replace("_", " ")),
        role=req.role,
        requested_role=req.role,
        approval_status="approved",
        reviewed_by_user_id=owner.id,
        reviewed_at=datetime.now(timezone.utc),
        decision_note="Assigned directly by Organization Owner.",
        password_hash=hash_password(req.password),
    )
    db.add(new_u)
    await db.flush()
    await record_audit_event(
        db,
        org_id=org.id,
        action="OWNER_USER_ASSIGNED",
        resource_type="user",
        resource_id=new_u.id,
        details={"email": new_u.email, "role": new_u.role, "department_id": dept_id},
        actor_user_id=owner.id,
        actor_email=owner.email,
    )
    await db.commit()
    return _serialize_user_owner(new_u, {d.id: d.name for d in depts}, {owner.id: owner.full_name})


@router.patch("/users/{user_id}/role")
async def owner_update_user_role(
    user_id: str,
    req: OwnerUpdateUserRoleRequest,
    owner: User = Depends(_require_org_owner),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    target = (
        await db.execute(select(User).where(User.id == user_id, User.org_id == org.id))
    ).scalar_one_or_none()
    if target is None:
        raise HTTPException(status_code=404, detail="Member not found")

    active_owners = (
        await db.execute(
            select(User).where(
                User.org_id == org.id,
                User.role == "Org_Admin",
                User.approval_status == "approved",
                User.is_active.is_(True),
            )
        )
    ).scalars().all()
    if (
        target.role == "Org_Admin"
        and len(active_owners) <= 1
        and ((req.role is not None and req.role != "Org_Admin") or req.is_active is False)
    ):
        raise HTTPException(
            status_code=400,
            detail="Appoint another active Organization Owner before stepping down or deactivating the sole owner.",
        )

    if req.role is not None:
        target.role = req.role
    if req.department_id is not None:
        target.department_id = req.department_id
    if req.is_active is not None:
        target.is_active = req.is_active

    await record_audit_event(
        db,
        org_id=org.id,
        action="OWNER_USER_ROLE_UPDATED",
        resource_type="user",
        resource_id=target.id,
        details={"email": target.email, "role": target.role, "is_active": target.is_active},
        actor_user_id=owner.id,
        actor_email=owner.email,
    )
    await db.commit()
    depts = (await db.execute(select(Department).where(Department.org_id == org.id))).scalars().all()
    return _serialize_user_owner(target, {d.id: d.name for d in depts}, {owner.id: owner.full_name})


@router.post("/invite-codes")
async def owner_create_invite_code(
    req: OwnerInviteCreateRequest,
    owner: User = Depends(_require_org_owner),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    suffix = "".join(secrets.choice(alphabet) for _ in range(8))
    raw_code = f"INV-{suffix[:4]}-{suffix[4:]}"
    inv = RoleInviteCode(
        org_id=org.id,
        code_hash=sha256_text(raw_code),
        code_hint=raw_code,
        assigned_role=req.assigned_role,
        department_id=req.department_id,
        target_email=req.target_email,
        max_uses=req.max_uses,
        require_owner_final_approval=req.require_owner_final_approval,
        created_by=owner.id,
        expires_at=datetime.now(timezone.utc) + timedelta(hours=req.expires_hours),
    )
    db.add(inv)
    await db.flush()
    await record_audit_event(
        db,
        org_id=org.id,
        action="OWNER_INVITE_CREATED",
        resource_type="role_invite",
        resource_id=inv.id,
        details={
            "assigned_role": req.assigned_role,
            "target_email": req.target_email,
            "require_owner_final_approval": req.require_owner_final_approval,
            "max_uses": req.max_uses,
        },
        actor_user_id=owner.id,
        actor_email=owner.email,
    )
    await db.commit()
    depts = (await db.execute(select(Department).where(Department.org_id == org.id))).scalars().all()
    payload = _serialize_invite(inv, {d.id: d.name for d in depts})
    payload["raw_code"] = raw_code
    return payload


@router.delete("/invite-codes/{invite_id}")
async def owner_revoke_invite(
    invite_id: str,
    owner: User = Depends(_require_org_owner),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    inv = (
        await db.execute(
            select(RoleInviteCode).where(RoleInviteCode.id == invite_id, RoleInviteCode.org_id == org.id)
        )
    ).scalar_one_or_none()
    if inv is None:
        raise HTTPException(status_code=404, detail="Invite code not found")
    inv.revoked = True
    await record_audit_event(
        db,
        org_id=org.id,
        action="OWNER_INVITE_REVOKED",
        resource_type="role_invite",
        resource_id=inv.id,
        actor_user_id=owner.id,
        actor_email=owner.email,
    )
    await db.commit()
    return {"revoked": True, "id": invite_id}


@router.post("/join-code/rotate")
async def owner_rotate_join_code(
    owner: User = Depends(_require_org_owner),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    org.join_code = new_join_code()
    await record_audit_event(
        db,
        org_id=org.id,
        action="WORKSPACE_JOIN_CODE_ROTATED",
        resource_type="organization",
        resource_id=org.id,
        details={"new_join_code": org.join_code},
        actor_user_id=owner.id,
        actor_email=owner.email,
    )
    await db.commit()
    return {"join_code": org.join_code}


@router.post("/transfer-ownership")
async def owner_transfer_ownership(
    req: OwnerTransferRequest,
    owner: User = Depends(_require_org_owner),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    if not verify_password(req.confirm_password, owner.password_hash):
        raise HTTPException(status_code=403, detail="Current password confirmation failed")

    target = (
        await db.execute(
            select(User).where(
                User.id == req.target_user_id,
                User.org_id == org.id,
                User.approval_status == "approved",
                User.is_active.is_(True),
            )
        )
    ).scalar_one_or_none()
    if target is None:
        raise HTTPException(status_code=404, detail="Selected member must be an approved active user")
    if target.id == owner.id:
        raise HTTPException(status_code=400, detail="Choose another team member to transfer ownership or add co-owner")

    target.role = "Org_Admin"
    owner.role = req.demote_self_to
    await record_audit_event(
        db,
        org_id=org.id,
        action="OWNERSHIP_TRANSFERRED",
        resource_type="user",
        resource_id=target.id,
        details={
            "new_owner_email": target.email,
            "previous_owner_email": owner.email,
            "previous_owner_new_role": owner.role,
        },
        actor_user_id=owner.id,
        actor_email=owner.email,
    )
    await db.commit()
    return {
        "transferred": True,
        "new_owner_email": target.email,
        "your_new_role": owner.role,
    }
