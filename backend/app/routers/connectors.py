from __future__ import annotations

from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import (
    AgentDefinition,
    Department,
    Organization,
    User,
    WatchFolderConnector,
    WorkflowSchedule,
)
from app.schemas import CreateScheduleRequest, CreateWatchFolderRequest
from app.security import get_current_org
from app.services.audit_service import record_audit_event
from app.services.connector_service import (
    scan_watch_folder,
    trigger_schedule_run,
    validate_local_folder_path,
)
from app.services.legal_service import require_legal_accepted

router = APIRouter(prefix="/api/connectors", tags=["connectors-and-schedules"])


def _folder_dict(c: WatchFolderConnector) -> dict:
    return {
        "id": c.id,
        "department_id": c.department_id,
        "agent_id": c.agent_id,
        "name": c.name,
        "local_path": c.local_path,
        "file_extensions": c.file_extensions_json,
        "enabled": c.enabled,
        "files_ingested": c.files_ingested,
        "last_error": c.last_error,
        "last_scan_at": c.last_scan_at,
        "created_at": c.created_at,
    }


def _schedule_dict(s: WorkflowSchedule) -> dict:
    return {
        "id": s.id,
        "agent_id": s.agent_id,
        "name": s.name,
        "interval_minutes": s.interval_minutes,
        "default_query": s.default_query,
        "enabled": s.enabled,
        "run_count": s.run_count,
        "last_run_at": s.last_run_at,
        "next_run_at": s.next_run_at,
        "created_at": s.created_at,
    }


@router.get("/watch-folders")
async def list_watch_folders(
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(
            select(WatchFolderConnector)
            .where(WatchFolderConnector.org_id == user.org_id)
            .order_by(desc(WatchFolderConnector.created_at))
        )
    ).scalars().all()
    return [_folder_dict(r) for r in rows]


@router.post("/watch-folders")
async def create_watch_folder(
    req: CreateWatchFolderRequest,
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    dept = (
        await db.execute(
            select(Department).where(Department.id == req.department_id, Department.org_id == user.org_id)
        )
    ).scalar_one_or_none()
    if dept is None:
        raise HTTPException(status_code=404, detail="Department not found")

    folder = validate_local_folder_path(req.local_path)
    connector = WatchFolderConnector(
        org_id=user.org_id,
        department_id=req.department_id,
        agent_id=req.agent_id,
        name=req.name,
        local_path=str(folder),
        file_extensions_json=req.file_extensions,
    )
    db.add(connector)
    await db.flush()
    await record_audit_event(
        db,
        org_id=user.org_id,
        action="WATCH_FOLDER_CREATED",
        resource_type="watch_folder",
        resource_id=connector.id,
        details={"name": connector.name, "local_path": connector.local_path},
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()
    await db.refresh(connector)
    return _folder_dict(connector)


@router.post("/watch-folders/{connector_id}/scan")
async def scan_folder_now(
    connector_id: str,
    user: User = Depends(require_legal_accepted),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    connector = (
        await db.execute(
            select(WatchFolderConnector).where(
                WatchFolderConnector.id == connector_id,
                WatchFolderConnector.org_id == org.id,
            )
        )
    ).scalar_one_or_none()
    if connector is None:
        raise HTTPException(status_code=404, detail="Watch folder connector not found")
    return await scan_watch_folder(db, org=org, user=user, connector=connector)


@router.delete("/watch-folders/{connector_id}")
async def delete_watch_folder(
    connector_id: str,
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    connector = (
        await db.execute(
            select(WatchFolderConnector).where(
                WatchFolderConnector.id == connector_id,
                WatchFolderConnector.org_id == user.org_id,
            )
        )
    ).scalar_one_or_none()
    if connector:
        await db.delete(connector)
        await db.commit()
    return {"deleted": True}


@router.get("/schedules")
async def list_schedules(
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(
            select(WorkflowSchedule)
            .where(WorkflowSchedule.org_id == user.org_id)
            .order_by(desc(WorkflowSchedule.created_at))
        )
    ).scalars().all()
    return [_schedule_dict(r) for r in rows]


@router.post("/schedules")
async def create_schedule(
    req: CreateScheduleRequest,
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    agent = (
        await db.execute(
            select(AgentDefinition).where(
                AgentDefinition.id == req.agent_id, AgentDefinition.org_id == user.org_id
            )
        )
    ).scalar_one_or_none()
    if agent is None:
        raise HTTPException(status_code=404, detail="Agent not found")

    sched = WorkflowSchedule(
        org_id=user.org_id,
        agent_id=req.agent_id,
        name=req.name,
        interval_minutes=req.interval_minutes,
        default_query=req.default_query,
        next_run_at=datetime.now(timezone.utc) + timedelta(minutes=req.interval_minutes),
    )
    db.add(sched)
    await db.flush()
    await record_audit_event(
        db,
        org_id=user.org_id,
        action="WORKFLOW_SCHEDULE_CREATED",
        resource_type="workflow_schedule",
        resource_id=sched.id,
        details={"name": sched.name, "interval_minutes": sched.interval_minutes},
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()
    await db.refresh(sched)
    return _schedule_dict(sched)


@router.post("/schedules/{schedule_id}/trigger")
async def trigger_schedule_now(
    schedule_id: str,
    user: User = Depends(require_legal_accepted),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    sched = (
        await db.execute(
            select(WorkflowSchedule).where(
                WorkflowSchedule.id == schedule_id, WorkflowSchedule.org_id == org.id
            )
        )
    ).scalar_one_or_none()
    if sched is None:
        raise HTTPException(status_code=404, detail="Schedule not found")
    return await trigger_schedule_run(db, org=org, user=user, schedule=sched)


@router.delete("/schedules/{schedule_id}")
async def delete_schedule(
    schedule_id: str,
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    sched = (
        await db.execute(
            select(WorkflowSchedule).where(
                WorkflowSchedule.id == schedule_id, WorkflowSchedule.org_id == user.org_id
            )
        )
    ).scalar_one_or_none()
    if sched:
        await db.delete(sched)
        await db.commit()
    return {"deleted": True}
