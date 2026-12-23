from __future__ import annotations

import json
from pathlib import Path
import re
import shutil
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy import delete as sql_delete, desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.db import get_db
from app.models import (
    AgentDefinition,
    AgentDraftSession,
    AgentVersion,
    ApprovalRequest,
    Department,
    EmailOtpChallenge,
    ITSecurityReport,
    KnowledgeChunk,
    KnowledgeFile,
    Organization,
    User,
    WatchFolderConnector,
    WorkerNode,
    WorkflowRun,
    WorkflowSchedule,
    new_id,
)
from app.routers.auth_legal import _consume_verified_otp, _issue_otp_challenge
from app.schemas import (
    CreateOrPublishAgentRequest,
    DeleteAgentConfirmRequest,
    RollbackAgentRequest,
    SaveDraftRequest,
    SubmitITReviewRequest,
    UpdateAgentSettingsRequest,
)
from app.security import get_current_org, sha256_text
from app.services.audit_service import record_audit_event
from app.services.duckdb_service import department_duckdb_path, list_department_tables
from app.services.legal_service import require_legal_accepted
from app.services.pdf_service import build_deleted_agent_report_pdf
from app.services.runtime_service import run_it_security_audit
from app.services.studio_service import (
    STARTER_BLUEPRINTS,
    create_or_publish_agent,
    rollback_agent_to_version,
    save_draft_session,
)

router = APIRouter(prefix="/api/studio", tags=["no-code-studio"])


def _agent_dict(
    a: AgentDefinition,
    active_ver: AgentVersion | None = None,
    *,
    creator_name: str | None = None,
    creator_email: str | None = None,
    department_name: str | None = None,
    approver_name: str | None = None,
    approver_email: str | None = None,
    runs_count: int = 0,
    completed_runs_count: int = 0,
    knowledge_count: int = 0,
) -> dict:
    return {
        "id": a.id,
        "department_id": a.department_id,
        "department_name": department_name,
        "name": a.name,
        "slug": a.slug,
        "description": a.description,
        "purpose": getattr(a, "purpose", "") or a.description,
        "is_available": getattr(a, "is_available", True),
        "allowed_roles": list(getattr(a, "allowed_roles_json", []) or []),
        "allowed_department_ids": list(getattr(a, "allowed_department_ids_json", []) or []),
        "created_by": a.created_by,
        "creator_name": creator_name,
        "creator_email": creator_email,
        "approver_name": approver_name,
        "approver_email": approver_email,
        "approved_at": active_ver.certified_at if active_ver else None,
        "runs_count": runs_count,
        "completed_runs_count": completed_runs_count,
        "knowledge_count": knowledge_count,
        "template_id": a.template_id,
        "status": a.status,
        "active_version_id": a.active_version_id,
        "active_version": _version_dict(active_ver) if active_ver else None,
        "created_at": a.created_at,
        "updated_at": a.updated_at,
    }


def _version_dict(v: AgentVersion) -> dict:
    return {
        "id": v.id,
        "agent_id": v.agent_id,
        "version_number": v.version_number,
        "parent_version_id": v.parent_version_id,
        "spec": v.spec_json,
        "dsl_sha256": v.dsl_sha256,
        "diff_summary": v.diff_summary,
        "it_certified": v.it_certified,
        "certified_at": v.certified_at,
        "clearance_badge": v.clearance_badge_json,
        "created_at": v.created_at,
    }


@router.get("/blueprints")
async def list_blueprints(_user: User = Depends(require_legal_accepted)):
    return {"blueprints": STARTER_BLUEPRINTS}


@router.get("/drafts")
async def list_drafts(
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(
            select(AgentDraftSession)
            .where(AgentDraftSession.org_id == user.org_id, AgentDraftSession.user_id == user.id)
            .order_by(desc(AgentDraftSession.updated_at))
        )
    ).scalars().all()
    return [
        {
            "id": d.id,
            "agent_id": d.agent_id,
            "title": d.title,
            "mode": d.mode,
            "cursor_stage": d.cursor_stage,
            "draft_state": d.draft_state_json,
            "updated_at": d.updated_at,
        }
        for d in rows
    ]


@router.post("/drafts")
async def upsert_draft(
    req: SaveDraftRequest,
    draft_id: str | None = None,
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    draft = await save_draft_session(db, org_id=user.org_id, user=user, req=req, draft_id=draft_id)
    return {
        "id": draft.id,
        "agent_id": draft.agent_id,
        "title": draft.title,
        "mode": draft.mode,
        "cursor_stage": draft.cursor_stage,
        "draft_state": draft.draft_state_json,
        "updated_at": draft.updated_at,
    }


@router.delete("/drafts/{draft_id}")
async def delete_draft(
    draft_id: str,
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    draft = (
        await db.execute(
            select(AgentDraftSession).where(
                AgentDraftSession.id == draft_id,
                AgentDraftSession.org_id == user.org_id,
                AgentDraftSession.user_id == user.id,
            )
        )
    ).scalar_one_or_none()
    if draft:
        await db.delete(draft)
        await db.commit()
    return {"deleted": True}


@router.get("/agents")
async def list_agents(
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(AgentDefinition).where(AgentDefinition.org_id == user.org_id)
    if user.role not in {"Org_Admin", "IT_Security_Officer", "Auditor"} and user.department_id:
        stmt = stmt.where(AgentDefinition.department_id == user.department_id)
    agents = (await db.execute(stmt.order_by(desc(AgentDefinition.updated_at)))).scalars().all()
    if not agents:
        return []

    users_map = {
        u.id: u
        for u in (await db.execute(select(User).where(User.org_id == user.org_id))).scalars().all()
    }
    depts_map = {
        d.id: d.name
        for d in (
            await db.execute(select(Department).where(Department.org_id == user.org_id))
        ).scalars().all()
    }
    versions_map = {
        v.id: v
        for v in (
            await db.execute(
                select(AgentVersion).where(
                    AgentVersion.id.in_([a.active_version_id for a in agents if a.active_version_id])
                )
            )
        ).scalars().all()
    }
    runs_all = (
        await db.execute(select(WorkflowRun.agent_id, WorkflowRun.status).where(WorkflowRun.org_id == user.org_id))
    ).all()
    runs_count_map: dict[str, int] = {}
    comp_count_map: dict[str, int] = {}
    for aid, st in runs_all:
        runs_count_map[aid] = runs_count_map.get(aid, 0) + 1
        if st == "completed":
            comp_count_map[aid] = comp_count_map.get(aid, 0) + 1

    kfiles_all = (
        await db.execute(
            select(KnowledgeFile.agent_id).where(
                KnowledgeFile.org_id == user.org_id, KnowledgeFile.agent_id.is_not(None)
            )
        )
    ).all()
    kcount_map: dict[str, int] = {}
    for (aid,) in kfiles_all:
        if aid:
            kcount_map[aid] = kcount_map.get(aid, 0) + 1

    out = []
    for a in agents:
        ver = versions_map.get(a.active_version_id) if a.active_version_id else None
        creator = users_map.get(a.created_by) if a.created_by else None
        approver = users_map.get(ver.certified_by) if (ver and ver.certified_by) else None
        explicit_ids = list((ver.spec_json or {}).get("knowledge_file_ids", [])) if ver else []
        out.append(
            _agent_dict(
                a,
                ver,
                creator_name=creator.full_name if creator else None,
                creator_email=creator.email if creator else None,
                department_name=depts_map.get(a.department_id),
                approver_name=approver.full_name if approver else None,
                approver_email=approver.email if approver else None,
                runs_count=runs_count_map.get(a.id, 0),
                completed_runs_count=comp_count_map.get(a.id, 0),
                knowledge_count=kcount_map.get(a.id, 0) + len(explicit_ids),
            )
        )
    return out


@router.get("/agents/{agent_id}")
async def get_agent_detail(
    agent_id: str,
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    agent = (
        await db.execute(
            select(AgentDefinition).where(
                AgentDefinition.id == agent_id, AgentDefinition.org_id == user.org_id
            )
        )
    ).scalar_one_or_none()
    if agent is None:
        raise HTTPException(status_code=404, detail="Agent not found")
    if user.role not in {"Org_Admin", "IT_Security_Officer", "Auditor"} and user.department_id:
        allowed_depts = {agent.department_id, *(agent.allowed_department_ids_json or [])}
        if user.department_id not in allowed_depts:
            raise HTTPException(status_code=403, detail="Department isolation denied")

    users_map = {
        u.id: u
        for u in (await db.execute(select(User).where(User.org_id == user.org_id))).scalars().all()
    }
    dept = (
        await db.execute(select(Department).where(Department.id == agent.department_id))
    ).scalar_one_or_none()
    versions = list(
        (
            await db.execute(
                select(AgentVersion)
                .where(AgentVersion.agent_id == agent.id, AgentVersion.org_id == user.org_id)
                .order_by(desc(AgentVersion.version_number))
            )
        ).scalars().all()
    )
    active_ver = next((v for v in versions if v.id == agent.active_version_id), versions[0] if versions else None)

    own_files = list(
        (
            await db.execute(
                select(KnowledgeFile)
                .where(KnowledgeFile.org_id == user.org_id, KnowledgeFile.agent_id == agent.id)
                .order_by(desc(KnowledgeFile.created_at))
            )
        ).scalars().all()
    )
    explicit_ids = list((active_ver.spec_json or {}).get("knowledge_file_ids", [])) if active_ver else []
    extra_files = []
    if explicit_ids:
        own_ids = {f.id for f in own_files}
        missing_ids = [fid for fid in explicit_ids if fid not in own_ids]
        if missing_ids:
            extra_files = list(
                (
                    await db.execute(
                        select(KnowledgeFile).where(
                            KnowledgeFile.org_id == user.org_id,
                            KnowledgeFile.id.in_(missing_ids),
                        )
                    )
                ).scalars().all()
            )
    all_agent_files = [*own_files, *extra_files]

    agent_tables = list_department_tables(user.org_id, agent.department_id, agent_id=agent.id)
    runs = list(
        (
            await db.execute(
                select(WorkflowRun)
                .where(WorkflowRun.agent_id == agent.id, WorkflowRun.org_id == user.org_id)
                .order_by(desc(WorkflowRun.created_at))
                .limit(20)
            )
        ).scalars().all()
    )
    approvals = list(
        (
            await db.execute(
                select(ApprovalRequest)
                .where(ApprovalRequest.agent_id == agent.id, ApprovalRequest.org_id == user.org_id)
                .order_by(desc(ApprovalRequest.created_at))
                .limit(20)
            )
        ).scalars().all()
    )
    reports = list(
        (
            await db.execute(
                select(ITSecurityReport)
                .where(ITSecurityReport.agent_id == agent.id, ITSecurityReport.org_id == user.org_id)
                .order_by(desc(ITSecurityReport.created_at))
                .limit(10)
            )
        ).scalars().all()
    )

    creator = users_map.get(agent.created_by) if agent.created_by else None
    approver = users_map.get(active_ver.certified_by) if (active_ver and active_ver.certified_by) else None

    completed_runs = [r for r in runs if r.status == "completed"]
    failed_runs = [r for r in runs if r.status == "failed"]
    awaiting_runs = [r for r in runs if r.status == "awaiting_approval"]
    durations = []
    total_citations = 0
    for r in runs:
        total_citations += len(r.citations_json or [])
        for step in (r.checkpoint_json or {}).get("trace", []):
            if isinstance(step, dict) and isinstance(step.get("duration_ms"), (int, float)):
                durations.append(float(step["duration_ms"]))

    return {
        "agent": _agent_dict(
            agent,
            active_ver,
            creator_name=creator.full_name if creator else None,
            creator_email=creator.email if creator else None,
            department_name=dept.name if dept else None,
            approver_name=approver.full_name if approver else None,
            approver_email=approver.email if approver else None,
            runs_count=len(runs),
            completed_runs_count=len(completed_runs),
            knowledge_count=len(all_agent_files),
        ),
        "versions": [_version_dict(v) for v in versions],
        "knowledge_files": [
            {
                "id": f.id,
                "department_id": f.department_id,
                "agent_id": f.agent_id,
                "filename": f.filename,
                "file_type": f.file_type,
                "file_size_bytes": f.file_size_bytes,
                "sha256_hash": f.sha256_hash,
                "status": f.status,
                "chunk_count": f.chunk_count,
                "duckdb_table": f.duckdb_table,
                "schema": f.schema_json,
                "row_count": f.row_count,
                "created_at": f.created_at,
            }
            for f in all_agent_files
        ],
        "tables": agent_tables,
        "analytics": {
            "total_runs": len(runs),
            "completed_runs": len(completed_runs),
            "failed_runs": len(failed_runs),
            "awaiting_approval_runs": len(awaiting_runs),
            "pending_approvals": sum(1 for a in approvals if a.status == "pending"),
            "avg_step_ms": round(sum(durations) / len(durations), 1) if durations else 0.0,
            "total_citations": total_citations,
            "total_knowledge_files": len(all_agent_files),
            "last_run_at": runs[0].created_at if runs else None,
        },
        "recent_runs": [
            {
                "id": r.id,
                "version_id": r.version_id,
                "status": r.status,
                "input": r.input_json,
                "checkpoint": r.checkpoint_json,
                "output": r.output_json,
                "citations": r.citations_json,
                "guardrail_flags": r.guardrail_flags_json,
                "triggered_by_name": users_map[r.triggered_by].full_name
                if (r.triggered_by and r.triggered_by in users_map)
                else "Workspace Staff",
                "created_at": r.created_at,
                "completed_at": r.completed_at,
            }
            for r in runs
        ],
        "approvals": [
            {
                "id": a.id,
                "run_id": a.run_id,
                "reason": a.reason,
                "proposed_action": a.proposed_action_json,
                "status": a.status,
                "review_note": a.review_note,
                "created_at": a.created_at,
                "reviewed_at": a.reviewed_at,
            }
            for a in approvals
        ],
        "security_reports": [
            {
                "id": rep.id,
                "agent_id": rep.agent_id,
                "version_id": rep.version_id,
                "overall_passed": rep.overall_passed,
                "checks": rep.checks_json,
                "probe_results": rep.probe_results_json,
                "decision": rep.decision,
                "review_note": rep.review_note,
                "builder_note": getattr(rep, "builder_note", "") or "",
                "assigned_to_user_id": getattr(rep, "assigned_to_user_id", None),
                "assigned_to_name": (
                    users_map[rep.assigned_to_user_id].full_name
                    if (getattr(rep, "assigned_to_user_id", None) and rep.assigned_to_user_id in users_map)
                    else None
                ),
                "requested_by_name": (
                    users_map[rep.requested_by].full_name
                    if (rep.requested_by and rep.requested_by in users_map)
                    else None
                ),
                "reviewed_by_name": (
                    users_map[rep.reviewed_by].full_name
                    if (rep.reviewed_by and rep.reviewed_by in users_map)
                    else None
                ),
                "clearance_hash": rep.clearance_hash,
                "created_at": rep.created_at,
                "reviewed_at": rep.reviewed_at,
            }
            for rep in reports
        ],
    }


@router.patch("/agents/{agent_id}/settings")
async def update_agent_settings(
    agent_id: str,
    req: UpdateAgentSettingsRequest,
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    if user.role not in {"Org_Admin", "Agent_Builder", "IT_Security_Officer"}:
        raise HTTPException(status_code=403, detail="Role cannot update agent settings")
    agent = (
        await db.execute(
            select(AgentDefinition).where(
                AgentDefinition.id == agent_id, AgentDefinition.org_id == user.org_id
            )
        )
    ).scalar_one_or_none()
    if agent is None:
        raise HTTPException(status_code=404, detail="Agent not found")

    if req.name is not None:
        agent.name = req.name.strip()
    if req.description is not None:
        agent.description = req.description.strip()
    if req.purpose is not None:
        agent.purpose = req.purpose.strip()
    if req.is_available is not None:
        agent.is_available = req.is_available
    if req.allowed_roles is not None:
        agent.allowed_roles_json = req.allowed_roles
    if req.allowed_department_ids is not None:
        agent.allowed_department_ids_json = req.allowed_department_ids

    await record_audit_event(
        db,
        org_id=user.org_id,
        action="AGENT_SETTINGS_UPDATED",
        resource_type="agent",
        resource_id=agent.id,
        details={
            "is_available": agent.is_available,
            "allowed_roles": agent.allowed_roles_json,
            "allowed_department_ids": agent.allowed_department_ids_json,
        },
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()
    await db.refresh(agent)
    ver = (
        await db.execute(select(AgentVersion).where(AgentVersion.id == agent.active_version_id))
    ).scalar_one_or_none() if agent.active_version_id else None
    return _agent_dict(agent, ver)


@router.post("/agents/{agent_id}/submit-it-review")
async def submit_agent_to_it_verifier(
    agent_id: str,
    req: SubmitITReviewRequest,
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
        builder_note=req.builder_note,
        assigned_to_user_id=req.assigned_to_user_id,
    )
    return {
        "report": {
            "id": report.id,
            "agent_id": report.agent_id,
            "version_id": report.version_id,
            "overall_passed": report.overall_passed,
            "checks": report.checks_json,
            "probe_results": report.probe_results_json,
            "decision": report.decision,
            "review_note": report.review_note,
            "builder_note": report.builder_note,
            "assigned_to_user_id": report.assigned_to_user_id,
            "clearance_hash": report.clearance_hash,
            "created_at": report.created_at,
            "reviewed_at": report.reviewed_at,
        },
        "review_path": f"/it?agent={agent.id}&report={report.id}",
    }


@router.post("/agents")
async def create_agent(
    req: CreateOrPublishAgentRequest,
    user: User = Depends(require_legal_accepted),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    if user.role not in {"Org_Admin", "Agent_Builder", "IT_Security_Officer"}:
        raise HTTPException(status_code=403, detail="Role cannot create custom agents")
    agent, ver = await create_or_publish_agent(db, org=org, user=user, req=req)
    return _agent_dict(agent, ver)


@router.put("/agents/{agent_id}")
async def update_agent(
    agent_id: str,
    req: CreateOrPublishAgentRequest,
    user: User = Depends(require_legal_accepted),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    if user.role not in {"Org_Admin", "Agent_Builder", "IT_Security_Officer"}:
        raise HTTPException(status_code=403, detail="Role cannot modify custom agents")
    agent, ver = await create_or_publish_agent(
        db, org=org, user=user, req=req, existing_agent_id=agent_id
    )
    return _agent_dict(agent, ver)


@router.get("/agents/{agent_id}/versions")
async def get_agent_versions(
    agent_id: str,
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    versions = (
        await db.execute(
            select(AgentVersion)
            .where(AgentVersion.agent_id == agent_id, AgentVersion.org_id == user.org_id)
            .order_by(desc(AgentVersion.version_number))
        )
    ).scalars().all()
    return [_version_dict(v) for v in versions]


@router.post("/agents/{agent_id}/rollback")
async def rollback_agent(
    agent_id: str,
    req: RollbackAgentRequest,
    user: User = Depends(require_legal_accepted),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    if user.role not in {"Org_Admin", "Agent_Builder", "IT_Security_Officer"}:
        raise HTTPException(status_code=403, detail="Role cannot roll back agent versions")
    agent, ver = await rollback_agent_to_version(
        db,
        org=org,
        user=user,
        agent_id=agent_id,
        target_version_number=req.target_version_number,
        reason=req.reason,
    )
    return _agent_dict(agent, ver)


@router.post("/agents/{agent_id}/delete-otp/request")
async def request_agent_delete_otp(
    agent_id: str,
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    if user.role not in {"Org_Admin", "Agent_Builder", "IT_Security_Officer"}:
        raise HTTPException(status_code=403, detail="Role cannot delete custom agents")
    agent = (
        await db.execute(
            select(AgentDefinition).where(
                AgentDefinition.id == agent_id, AgentDefinition.org_id == user.org_id
            )
        )
    ).scalar_one_or_none()
    if agent is None:
        raise HTTPException(status_code=404, detail="Agent not found")

    otp_payload = await _issue_otp_challenge(
        db,
        email=user.email,
        full_name=user.full_name,
        length=6,
        purpose="agent_delete",
    )
    return {**otp_payload, "agent_id": agent.id, "agent_name": agent.name}


@router.post("/agents/{agent_id}/delete")
async def delete_agent_with_otp(
    agent_id: str,
    req: DeleteAgentConfirmRequest,
    user: User = Depends(require_legal_accepted),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    if user.role not in {"Org_Admin", "Agent_Builder", "IT_Security_Officer"}:
        raise HTTPException(status_code=403, detail="Role cannot delete custom agents")

    agent = (
        await db.execute(
            select(AgentDefinition).where(
                AgentDefinition.id == agent_id, AgentDefinition.org_id == org.id
            )
        )
    ).scalar_one_or_none()
    if agent is None:
        raise HTTPException(status_code=404, detail="Agent not found")

    # Allow either pre-verified challenge (via Domino OTP /api/auth/otp/verify) or inline 6-digit code
    if req.code:
        ch = (
            await db.execute(select(EmailOtpChallenge).where(EmailOtpChallenge.id == req.challenge_id))
        ).scalar_one_or_none()
        if ch is not None and not ch.verified:
            submitted = re.sub(r"\s+", "", req.code)
            if ch.attempts >= ch.max_attempts:
                raise HTTPException(status_code=429, detail="Too many incorrect OTP tries")
            if sha256_text(f"{ch.id}:{submitted}") != ch.code_hash:
                ch.attempts += 1
                await db.commit()
                raise HTTPException(status_code=400, detail="Wrong verification code")
            ch.verified = True
            await db.flush()

    await _consume_verified_otp(
        db,
        challenge_id=req.challenge_id,
        email=user.email,
        expected_purpose="agent_delete",
    )

    # Collect comprehensive archival snapshot BEFORE deleting anything
    users_map = {
        u.id: u
        for u in (await db.execute(select(User).where(User.org_id == org.id))).scalars().all()
    }
    dept = (
        await db.execute(select(Department).where(Department.id == agent.department_id))
    ).scalar_one_or_none()
    versions = list(
        (
            await db.execute(
                select(AgentVersion)
                .where(AgentVersion.agent_id == agent.id, AgentVersion.org_id == org.id)
                .order_by(desc(AgentVersion.version_number))
            )
        ).scalars().all()
    )
    active_ver = next((v for v in versions if v.id == agent.active_version_id), versions[0] if versions else None)
    spec = (active_ver.spec_json or {}) if active_ver else {}

    own_files = list(
        (
            await db.execute(
                select(KnowledgeFile).where(
                    KnowledgeFile.org_id == org.id, KnowledgeFile.agent_id == agent.id
                )
            )
        ).scalars().all()
    )
    explicit_ids = list(spec.get("knowledge_file_ids") or [])
    extra_files: list[KnowledgeFile] = []
    if explicit_ids:
        own_ids = {f.id for f in own_files}
        missing = [fid for fid in explicit_ids if fid not in own_ids]
        if missing:
            extra_files = list(
                (
                    await db.execute(
                        select(KnowledgeFile).where(
                            KnowledgeFile.org_id == org.id, KnowledgeFile.id.in_(missing)
                        )
                    )
                ).scalars().all()
            )
    all_files = [*own_files, *extra_files]

    runs = list(
        (
            await db.execute(
                select(WorkflowRun)
                .where(WorkflowRun.agent_id == agent.id, WorkflowRun.org_id == org.id)
                .order_by(desc(WorkflowRun.created_at))
            )
        ).scalars().all()
    )
    watch_folders = list(
        (
            await db.execute(
                select(WatchFolderConnector).where(
                    WatchFolderConnector.org_id == org.id, WatchFolderConnector.agent_id == agent.id
                )
            )
        ).scalars().all()
    )
    schedules = list(
        (
            await db.execute(
                select(WorkflowSchedule).where(
                    WorkflowSchedule.org_id == org.id, WorkflowSchedule.agent_id == agent.id
                )
            )
        ).scalars().all()
    )
    workers = list(
        (
            await db.execute(select(WorkerNode).where(WorkerNode.org_id == org.id))
        ).scalars().all()
    )

    creator = users_map.get(agent.created_by) if agent.created_by else None
    approver = users_map.get(active_ver.certified_by) if (active_ver and active_ver.certified_by) else None
    archive_id = new_id()
    safe_slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", agent.slug or agent.name).strip("_") or "agent"
    pdf_filename = f"{safe_slug}_complete_report.pdf"

    snapshot = {
        "archive_id": archive_id,
        "agent_id": agent.id,
        "name": agent.name,
        "organization_name": org.name,
        "department_id": agent.department_id,
        "department_name": dept.name if dept else None,
        "purpose": getattr(agent, "purpose", "") or agent.description,
        "description": agent.description,
        "creator_name": creator.full_name if creator else None,
        "creator_email": creator.email if creator else None,
        "created_at": agent.created_at.isoformat() if agent.created_at else None,
        "deleted_by_name": user.full_name,
        "deleted_by_email": user.email,
        "status": agent.status,
        "is_available": getattr(agent, "is_available", True),
        "allowed_roles": list(getattr(agent, "allowed_roles_json", []) or []),
        "approver_name": approver.full_name if approver else None,
        "approved_at": active_ver.certified_at.isoformat() if (active_ver and active_ver.certified_at) else None,
        "clearance_hash": (active_ver.clearance_badge_json or {}).get("clearance_hash") if active_ver else None,
        "active_version_number": active_ver.version_number if active_ver else 1,
        "model_preference": spec.get("model_preference", "qwen3:8b"),
        "allowed_tools": spec.get("allowed_tools", []),
        "require_citations": spec.get("require_citations", True),
        "enforce_zero_egress": spec.get("enforce_zero_egress", True),
        "require_human_approval": spec.get("require_human_approval", False),
        "system_instructions": spec.get("system_instructions", ""),
        "nodes": spec.get("nodes", []),
        "edges": spec.get("edges", []),
        "knowledge_files": [
            {
                "filename": f.filename,
                "file_type": f.file_type,
                "file_size_bytes": f.file_size_bytes,
                "chunk_count": f.chunk_count,
                "duckdb_table": f.duckdb_table,
                "schema": f.schema_json,
                "row_count": f.row_count,
                "sha256_hash": f.sha256_hash,
            }
            for f in all_files
        ],
        "watch_folders": [
            {
                "name": wf.name,
                "local_path": wf.local_path,
                "files_ingested": wf.files_ingested,
            }
            for wf in watch_folders
        ],
        "schedules": [
            {
                "name": sc.name,
                "interval_minutes": sc.interval_minutes,
                "default_query": sc.default_query,
            }
            for sc in schedules
        ],
        "lan_workers": [
            {
                "node_name": w.node_name,
                "ip_address": w.ip_address,
                "status": w.status,
                "ram_total_gb": w.ram_total_gb,
                "capabilities": w.capabilities_json,
            }
            for w in workers
        ],
        "analytics": {
            "total_runs": len(runs),
            "completed_runs": sum(1 for r in runs if r.status == "completed"),
            "failed_runs": sum(1 for r in runs if r.status == "failed"),
            "total_citations": sum(len(r.citations_json or []) for r in runs),
        },
        "versions": [
            {
                "version_number": v.version_number,
                "diff_summary": v.diff_summary,
                "it_certified": v.it_certified,
                "created_at": v.created_at.isoformat() if v.created_at else None,
            }
            for v in versions
        ],
        "recent_runs": [
            {
                "status": r.status,
                "query": (r.input_json or {}).get("query", ""),
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in runs[:10]
        ],
    }

    pdf_bytes = build_deleted_agent_report_pdf(snapshot)
    archives_dir = settings.resolved_data_dir / "deleted_archives"
    archives_dir.mkdir(parents=True, exist_ok=True)
    pdf_path = archives_dir / f"{archive_id}.pdf"
    meta_path = archives_dir / f"{archive_id}.json"
    pdf_path.write_bytes(pdf_bytes)
    meta_path.write_text(
        json.dumps(
            {
                "archive_id": archive_id,
                "org_id": org.id,
                "agent_id": agent.id,
                "agent_name": agent.name,
                "pdf_filename": pdf_filename,
            }
        ),
        encoding="utf-8",
    )

    # Delete child database rows in clean order & reclaim local disk storage
    await db.execute(sql_delete(ApprovalRequest).where(ApprovalRequest.agent_id == agent.id))
    await db.execute(sql_delete(ITSecurityReport).where(ITSecurityReport.agent_id == agent.id))
    await db.execute(sql_delete(WorkflowRun).where(WorkflowRun.agent_id == agent.id))
    await db.execute(sql_delete(WorkflowSchedule).where(WorkflowSchedule.agent_id == agent.id))
    await db.execute(sql_delete(KnowledgeChunk).where(KnowledgeChunk.agent_id == agent.id))
    await db.execute(sql_delete(KnowledgeFile).where(KnowledgeFile.agent_id == agent.id))
    for wf in watch_folders:
        wf.agent_id = None
    drafts = (
        await db.execute(select(AgentDraftSession).where(AgentDraftSession.agent_id == agent.id))
    ).scalars().all()
    for d in drafts:
        d.agent_id = None
    agent.active_version_id = None
    await db.flush()
    await db.execute(sql_delete(AgentVersion).where(AgentVersion.agent_id == agent.id))
    await db.flush()

    deleted_agent_name = agent.name
    await db.execute(sql_delete(AgentDefinition).where(AgentDefinition.id == agent.id))

    agent_uploads_dir = settings.resolved_uploads_dir / org.id / "agents" / agent.id
    shutil.rmtree(agent_uploads_dir, ignore_errors=True)
    agent_duck = department_duckdb_path(org.id, agent.department_id, agent_id=agent.id)
    Path(agent_duck).unlink(missing_ok=True)

    await record_audit_event(
        db,
        org_id=org.id,
        action="AGENT_DELETED_WITH_ARCHIVE",
        resource_type="agent",
        resource_id=agent_id,
        details={
            "agent_name": deleted_agent_name,
            "archive_id": archive_id,
            "pdf_filename": pdf_filename,
            "knowledge_files_archived": len(all_files),
        },
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()

    return {
        "deleted": True,
        "agent_id": agent_id,
        "agent_name": deleted_agent_name,
        "archive_id": archive_id,
        "pdf_filename": pdf_filename,
        "download_url": f"/api/studio/deleted-archives/{archive_id}/download",
        "summary": {
            "files_count": len(all_files),
            "nodes_count": len(snapshot["nodes"]),
            "edges_count": len(snapshot["edges"]),
            "versions_count": len(versions),
            "runs_count": len(runs),
        },
    }


@router.get("/deleted-archives/{archive_id}/download")
async def download_deleted_agent_report(
    archive_id: str,
    user: User = Depends(require_legal_accepted),
):
    safe_id = re.sub(r"[^a-zA-Z0-9_-]+", "", archive_id)
    archives_dir = settings.resolved_data_dir / "deleted_archives"
    meta_path = archives_dir / f"{safe_id}.json"
    pdf_path = archives_dir / f"{safe_id}.pdf"
    if not meta_path.exists() or not pdf_path.exists():
        raise HTTPException(status_code=404, detail="Deleted agent report archive not found")

    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    if meta.get("org_id") != user.org_id:
        raise HTTPException(status_code=403, detail="Organization isolation denied")

    return FileResponse(
        path=str(pdf_path),
        media_type="application/pdf",
        filename=meta.get("pdf_filename") or f"agent_archive_{safe_id}.pdf",
    )
