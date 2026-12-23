from __future__ import annotations

from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import (
    AgentDefinition,
    AgentVersion,
    AuditEvent,
    ITSecurityReport,
    Organization,
    User,
)
from app.schemas import ITSecurityDecisionRequest, SubmitITReviewRequest
from app.security import canonical_json, get_current_org, sha256_text
from app.services.audit_service import record_audit_event, verify_audit_chain
from app.services.legal_service import get_org_legal_status, require_legal_accepted
from app.services.license_service import get_license_usage
from app.services.runtime_service import run_it_security_audit

router = APIRouter(prefix="/api/governance", tags=["governance-it-audit"])


def _report_dict(
    r: ITSecurityReport,
    *,
    agent_name: str | None = None,
    requested_by_name: str | None = None,
    assigned_to_name: str | None = None,
    reviewed_by_name: str | None = None,
) -> dict:
    return {
        "id": r.id,
        "agent_id": r.agent_id,
        "agent_name": agent_name,
        "version_id": r.version_id,
        "overall_passed": r.overall_passed,
        "checks": r.checks_json,
        "probe_results": r.probe_results_json,
        "decision": r.decision,
        "review_note": r.review_note,
        "builder_note": getattr(r, "builder_note", "") or "",
        "assigned_to_user_id": getattr(r, "assigned_to_user_id", None),
        "assigned_to_name": assigned_to_name,
        "requested_by_name": requested_by_name,
        "reviewed_by_name": reviewed_by_name,
        "clearance_hash": r.clearance_hash,
        "created_at": r.created_at,
        "reviewed_at": r.reviewed_at,
    }


@router.post("/agents/{agent_id}/security-scan")
async def trigger_security_scan(
    agent_id: str,
    req: SubmitITReviewRequest | None = None,
    user: User = Depends(require_legal_accepted),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    agent = (
        await db.execute(
            select(AgentDefinition).where(
                AgentDefinition.id == agent_id, AgentDefinition.org_id == org.id
            )
        )
    ).scalar_one_or_none()
    if agent is None or not agent.active_version_id:
        raise HTTPException(status_code=404, detail="Agent or active version not found")
    version = (
        await db.execute(select(AgentVersion).where(AgentVersion.id == agent.active_version_id))
    ).scalar_one()
    report = await run_it_security_audit(
        db,
        org=org,
        user=user,
        agent=agent,
        version=version,
        builder_note=req.builder_note if req else "",
        assigned_to_user_id=req.assigned_to_user_id if req else None,
    )
    return _report_dict(report, agent_name=agent.name, requested_by_name=user.full_name)


@router.get("/security-reports")
async def list_security_reports(
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(
            select(ITSecurityReport)
            .where(ITSecurityReport.org_id == user.org_id)
            .order_by(desc(ITSecurityReport.created_at))
        )
    ).scalars().all()
    if not rows:
        return []
    users_map = {
        u.id: u.full_name
        for u in (await db.execute(select(User).where(User.org_id == user.org_id))).scalars().all()
    }
    agents_map = {
        a.id: a.name
        for a in (
            await db.execute(select(AgentDefinition).where(AgentDefinition.org_id == user.org_id))
        ).scalars().all()
    }
    return [
        _report_dict(
            r,
            agent_name=agents_map.get(r.agent_id),
            requested_by_name=users_map.get(r.requested_by) if r.requested_by else None,
            assigned_to_name=(
                users_map.get(r.assigned_to_user_id)
                if getattr(r, "assigned_to_user_id", None)
                else None
            ),
            reviewed_by_name=users_map.get(r.reviewed_by) if r.reviewed_by else None,
        )
        for r in rows
    ]


@router.post("/security-reports/{report_id}/decide")
async def decide_security_report(
    report_id: str,
    req: ITSecurityDecisionRequest,
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    if user.role not in {"Org_Admin", "IT_Security_Officer"}:
        raise HTTPException(
            status_code=403, detail="Only IT_Security_Officer or Org_Admin can certify production deployment"
        )
    report = (
        await db.execute(
            select(ITSecurityReport).where(
                ITSecurityReport.id == report_id, ITSecurityReport.org_id == user.org_id
            )
        )
    ).scalar_one_or_none()
    if report is None:
        raise HTTPException(status_code=404, detail="Security report not found")

    if req.decision == "approved" and not report.overall_passed:
        raise HTTPException(
            status_code=400, detail="Cannot approve production clearance for an agent that failed security checks"
        )

    now = datetime.now(timezone.utc)
    report.decision = req.decision
    report.reviewed_by = user.id
    report.review_note = req.review_note
    report.reviewed_at = now

    agent = (
        await db.execute(select(AgentDefinition).where(AgentDefinition.id == report.agent_id))
    ).scalar_one()
    version = (
        await db.execute(select(AgentVersion).where(AgentVersion.id == report.version_id))
    ).scalar_one()

    if req.decision == "approved":
        badge_payload = {
            "agent_id": agent.id,
            "agent_name": agent.name,
            "version_number": version.version_number,
            "dsl_sha256": version.dsl_sha256,
            "builder_user_id": version.created_by,
            "it_approver_user_id": user.id,
            "it_approver_email": user.email,
            "certified_at": now.isoformat(),
        }
        clearance_hash = sha256_text(canonical_json(badge_payload))
        badge_payload["clearance_hash"] = clearance_hash
        report.clearance_hash = clearance_hash
        version.it_certified = True
        version.certified_by = user.id
        version.certified_at = now
        version.clearance_badge_json = badge_payload
        agent.status = "certified"
    else:
        agent.status = "draft"

    await record_audit_event(
        db,
        org_id=user.org_id,
        action=f"IT_DEPLOYMENT_{req.decision.upper()}",
        resource_type="agent_version",
        resource_id=version.id,
        details={
            "agent_id": agent.id,
            "version_number": version.version_number,
            "clearance_hash": report.clearance_hash,
            "note": req.review_note,
        },
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()
    return _report_dict(report)


@router.get("/audit-logs")
async def get_audit_logs(
    limit: int = 100,
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(
            select(AuditEvent)
            .where(AuditEvent.org_id == user.org_id)
            .order_by(desc(AuditEvent.seq_num))
            .limit(min(limit, 500))
        )
    ).scalars().all()
    return [
        {
            "id": e.id,
            "seq_num": e.seq_num,
            "actor_email": e.actor_email,
            "action": e.action,
            "resource_type": e.resource_type,
            "resource_id": e.resource_id,
            "details": e.details_json,
            "prev_hash": e.prev_hash,
            "event_hash": e.event_hash,
            "created_at": e.created_at,
        }
        for e in rows
    ]


@router.get("/audit-logs/verify")
async def verify_audit_integrity(
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    return await verify_audit_chain(db, user.org_id)


@router.get("/compliance-export")
async def export_compliance_bundle(
    user: User = Depends(require_legal_accepted),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    legal = await get_org_legal_status(db, org.id)
    license_info = await get_license_usage(db, org)
    chain_check = await verify_audit_chain(db, org.id)
    logs = (
        await db.execute(
            select(AuditEvent)
            .where(AuditEvent.org_id == org.id)
            .order_by(AuditEvent.seq_num.asc())
        )
    ).scalars().all()
    return {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "organization": {
            "id": org.id,
            "legal_name": org.legal_name,
            "registration_number": org.registration_number,
            "airgap_enforced": org.airgap_enforced,
        },
        "legal_certificate": legal["latest_certificate"],
        "license": license_info,
        "audit_chain_verification": chain_check,
        "audit_events": [
            {
                "seq_num": e.seq_num,
                "action": e.action,
                "actor_email": e.actor_email,
                "prev_hash": e.prev_hash,
                "event_hash": e.event_hash,
                "created_at": e.created_at.isoformat(),
            }
            for e in logs
        ],
    }
