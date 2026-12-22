from __future__ import annotations

from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import (
    AgentDefinition,
    AgentVersion,
    ApprovalRequest,
    Organization,
    User,
    WorkflowRun,
)
from app.schemas import ApprovalDecisionRequest, RunAgentRequest
from app.security import get_current_org
from app.services.audit_service import record_audit_event
from app.services.legal_service import require_legal_accepted
from app.services.runtime_service import execute_agent_run

router = APIRouter(prefix="/api/runtime", tags=["agent-runtime"])


def _run_dict(r: WorkflowRun) -> dict:
    return {
        "id": r.id,
        "agent_id": r.agent_id,
        "version_id": r.version_id,
        "status": r.status,
        "input": r.input_json,
        "checkpoint": r.checkpoint_json,
        "output": r.output_json,
        "citations": r.citations_json,
        "guardrail_flags": r.guardrail_flags_json,
        "worker_ids": r.worker_ids_json,
        "created_at": r.created_at,
        "completed_at": r.completed_at,
    }


def _approval_dict(a: ApprovalRequest) -> dict:
    return {
        "id": a.id,
        "run_id": a.run_id,
        "agent_id": a.agent_id,
        "reason": a.reason,
        "proposed_action": a.proposed_action_json,
        "status": a.status,
        "review_note": a.review_note,
        "created_at": a.created_at,
        "reviewed_at": a.reviewed_at,
    }


@router.post("/agents/{agent_id}/run")
async def run_agent(
    agent_id: str,
    req: RunAgentRequest,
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
    if agent.status == "suspended":
        raise HTTPException(status_code=403, detail="Agent is currently suspended by governance policy")

    version = (
        await db.execute(select(AgentVersion).where(AgentVersion.id == agent.active_version_id))
    ).scalar_one()

    result = await execute_agent_run(
        db,
        org=org,
        user=user,
        agent=agent,
        version=version,
        query=req.query,
        extra_context=req.extra_context,
    )
    return {
        "run": _run_dict(result["run"]),
        "approval_request": _approval_dict(result["approval_request"])
        if result["approval_request"]
        else None,
    }


@router.get("/runs")
async def list_runs(
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(
            select(WorkflowRun)
            .where(WorkflowRun.org_id == user.org_id)
            .order_by(desc(WorkflowRun.created_at))
            .limit(40)
        )
    ).scalars().all()
    return [_run_dict(r) for r in rows]


@router.get("/approvals")
async def list_approvals(
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(
            select(ApprovalRequest)
            .where(ApprovalRequest.org_id == user.org_id)
            .order_by(desc(ApprovalRequest.created_at))
        )
    ).scalars().all()
    return [_approval_dict(a) for a in rows]


@router.post("/approvals/{approval_id}/decide")
async def decide_approval(
    approval_id: str,
    req: ApprovalDecisionRequest,
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    if user.role not in {"Org_Admin", "IT_Security_Officer", "Agent_Builder"}:
        raise HTTPException(status_code=403, detail="Insufficient privileges to approve workflow gates")
    approval = (
        await db.execute(
            select(ApprovalRequest).where(
                ApprovalRequest.id == approval_id, ApprovalRequest.org_id == user.org_id
            )
        )
    ).scalar_one_or_none()
    if approval is None:
        raise HTTPException(status_code=404, detail="Approval request not found")

    now = datetime.now(timezone.utc)
    approval.status = req.decision
    approval.reviewed_by = user.id
    approval.review_note = req.review_note
    approval.reviewed_at = now

    run = (
        await db.execute(select(WorkflowRun).where(WorkflowRun.id == approval.run_id))
    ).scalar_one()
    run.status = "completed" if req.decision == "approved" else "failed"
    run.completed_at = now
    out = dict(run.output_json or {})
    out["awaiting_human_approval"] = False
    out["human_decision"] = req.decision
    out["human_review_note"] = req.review_note
    run.output_json = out

    await record_audit_event(
        db,
        org_id=user.org_id,
        action=f"APPROVAL_GATE_{req.decision.upper()}",
        resource_type="approval_request",
        resource_id=approval.id,
        details={"run_id": run.id, "note": req.review_note},
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()
    return {"approval": _approval_dict(approval), "run": _run_dict(run)}
