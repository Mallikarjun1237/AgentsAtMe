from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    AgentDefinition,
    AgentVersion,
    Organization,
    User,
    WatchFolderConnector,
    WorkflowSchedule,
)
from app.services.audit_service import record_audit_event
from app.services.ingestion_service import ingest_uploaded_file
from app.services.runtime_service import execute_agent_run


SUPPORTED_EXTS = {".pdf", ".docx", ".txt", ".md", ".csv", ".xlsx"}


def validate_local_folder_path(raw_path: str) -> Path:
    stripped = raw_path.strip()
    if stripped.lower().startswith(("http://", "https://", "ftp://")):
        raise HTTPException(
            status_code=400,
            detail="Only local or mounted LAN filesystem paths are permitted (air-gap policy)",
        )
    folder = Path(stripped).expanduser().resolve()
    if not folder.exists() or not folder.is_dir():
        raise HTTPException(
            status_code=400,
            detail=f"Local directory does not exist or is not accessible: {folder}",
        )
    return folder


async def scan_watch_folder(
    db: AsyncSession,
    *,
    org: Organization,
    user: User,
    connector: WatchFolderConnector,
) -> dict[str, Any]:
    try:
        folder = validate_local_folder_path(connector.local_path)
    except HTTPException as exc:
        connector.last_error = str(exc.detail)
        connector.last_scan_at = datetime.now(timezone.utc)
        await db.commit()
        raise

    allowed_exts = {
        e.lower() if e.startswith(".") else f".{e.lower()}"
        for e in (connector.file_extensions_json or list(SUPPORTED_EXTS))
    } & SUPPORTED_EXTS

    candidates = [
        p
        for p in sorted(folder.iterdir())
        if p.is_file() and p.suffix.lower() in allowed_exts and not p.name.startswith("~$")
    ][:50]

    newly_ingested: list[dict[str, Any]] = []
    deduplicated_count = 0
    triggered_runs: list[dict[str, Any]] = []

    agent: AgentDefinition | None = None
    active_version: AgentVersion | None = None
    if connector.agent_id:
        agent = (
            await db.execute(
                select(AgentDefinition).where(
                    AgentDefinition.id == connector.agent_id,
                    AgentDefinition.org_id == org.id,
                )
            )
        ).scalar_one_or_none()
        if agent and agent.active_version_id and agent.status != "suspended":
            active_version = (
                await db.execute(
                    select(AgentVersion).where(AgentVersion.id == agent.active_version_id)
                )
            ).scalar_one_or_none()

    for file_path in candidates:
        content = file_path.read_bytes()
        if not content:
            continue
        res = await ingest_uploaded_file(
            db,
            org=org,
            user=user,
            department_id=connector.department_id,
            filename=file_path.name,
            content=content,
        )
        kf = res["file"]
        if res["deduplicated"]:
            deduplicated_count += 1
        else:
            newly_ingested.append({"file_id": kf.id, "filename": kf.filename})
            if agent and active_version:
                run_res = await execute_agent_run(
                    db,
                    org=org,
                    user=user,
                    agent=agent,
                    version=active_version,
                    query=f"Process newly arrived file '{kf.filename}' from watch folder '{connector.name}'. Summarize findings and verify compliance.",
                    extra_context={"watch_folder_id": connector.id, "triggered_file": kf.filename},
                )
                triggered_runs.append(
                    {"run_id": run_res["run"].id, "status": run_res["run"].status}
                )

    connector.files_ingested += len(newly_ingested)
    connector.last_error = None
    connector.last_scan_at = datetime.now(timezone.utc)
    await record_audit_event(
        db,
        org_id=org.id,
        action="WATCH_FOLDER_SCANNED",
        resource_type="watch_folder",
        resource_id=connector.id,
        details={
            "name": connector.name,
            "scanned": len(candidates),
            "newly_ingested": len(newly_ingested),
            "deduplicated": deduplicated_count,
            "triggered_runs": len(triggered_runs),
        },
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()
    await db.refresh(connector)

    return {
        "connector_id": connector.id,
        "scanned_files": len(candidates),
        "newly_ingested": newly_ingested,
        "deduplicated_skipped": deduplicated_count,
        "triggered_runs": triggered_runs,
    }


async def trigger_schedule_run(
    db: AsyncSession,
    *,
    org: Organization,
    user: User,
    schedule: WorkflowSchedule,
) -> dict[str, Any]:
    agent = (
        await db.execute(
            select(AgentDefinition).where(
                AgentDefinition.id == schedule.agent_id,
                AgentDefinition.org_id == org.id,
            )
        )
    ).scalar_one_or_none()
    if agent is None or not agent.active_version_id:
        raise HTTPException(status_code=404, detail="Scheduled agent or active version not found")
    if agent.status == "suspended":
        raise HTTPException(status_code=403, detail="Scheduled agent is suspended")

    version = (
        await db.execute(select(AgentVersion).where(AgentVersion.id == agent.active_version_id))
    ).scalar_one()

    run_res = await execute_agent_run(
        db,
        org=org,
        user=user,
        agent=agent,
        version=version,
        query=schedule.default_query,
        extra_context={"schedule_id": schedule.id, "schedule_name": schedule.name},
    )

    now = datetime.now(timezone.utc)
    schedule.run_count += 1
    schedule.last_run_at = now
    schedule.next_run_at = now + timedelta(minutes=schedule.interval_minutes)
    await record_audit_event(
        db,
        org_id=org.id,
        action="SCHEDULED_WORKFLOW_TRIGGERED",
        resource_type="workflow_schedule",
        resource_id=schedule.id,
        details={"run_id": run_res["run"].id, "agent_id": agent.id},
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()
    await db.refresh(schedule)
    return {
        "schedule_id": schedule.id,
        "run_id": run_res["run"].id,
        "run_status": run_res["run"].status,
        "approval_required": run_res["approval_request"] is not None,
    }
