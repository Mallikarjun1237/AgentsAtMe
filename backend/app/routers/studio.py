from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import AgentDefinition, AgentDraftSession, AgentVersion, Organization, User
from app.schemas import CreateOrPublishAgentRequest, RollbackAgentRequest, SaveDraftRequest
from app.security import get_current_org
from app.services.legal_service import require_legal_accepted
from app.services.studio_service import (
    STARTER_BLUEPRINTS,
    create_or_publish_agent,
    rollback_agent_to_version,
    save_draft_session,
)

router = APIRouter(prefix="/api/studio", tags=["no-code-studio"])


def _agent_dict(a: AgentDefinition, active_ver: AgentVersion | None = None) -> dict:
    return {
        "id": a.id,
        "department_id": a.department_id,
        "name": a.name,
        "slug": a.slug,
        "description": a.description,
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

    out = []
    for a in agents:
        ver = None
        if a.active_version_id:
            ver = (
                await db.execute(select(AgentVersion).where(AgentVersion.id == a.active_version_id))
            ).scalar_one_or_none()
        out.append(_agent_dict(a, ver))
    return out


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
