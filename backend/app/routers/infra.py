from __future__ import annotations

import io
import json
from pathlib import Path
import zipfile
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.db import get_db
from app.models import (
    AgentDefinition,
    AgentVersion,
    Department,
    DistributedTask,
    Organization,
    User,
    WorkerNode,
)
from app.routers.auth_legal import _user_dict
from app.routers.cluster import _task_dict, _worker_dict
from app.schemas import CreateUserRequest, WorkerPolicyUpdateRequest
from app.security import get_current_org, hash_password, require_roles
from app.services.audit_service import record_audit_event
from app.services.cluster_service import (
    assess_agent_worker_eligibility,
    create_pairing_token,
    reclaim_expired_leases,
)
from app.services.legal_service import require_legal_accepted

router = APIRouter(prefix="/api/infra", tags=["infrastructure-worker-admin"])


def _require_infra_admin(user: User = Depends(require_legal_accepted)) -> User:
    if user.role not in {"Infra_Admin", "Org_Admin"}:
        raise HTTPException(
            status_code=403,
            detail="Restricted strictly to System & Worker Administrators (Infra_Admin or Org_Admin).",
        )
    return user


@router.get("/dashboard")
async def infra_admin_dashboard(
    request: Request,
    user: User = Depends(_require_infra_admin),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    recovery = await reclaim_expired_leases(db, org.id)
    workers = list(
        (
            await db.execute(
                select(WorkerNode)
                .where(WorkerNode.org_id == org.id)
                .order_by(WorkerNode.created_at.asc())
            )
        ).scalars().all()
    )
    tasks = list(
        (
            await db.execute(
                select(DistributedTask)
                .where(DistributedTask.org_id == org.id)
                .order_by(desc(DistributedTask.created_at))
                .limit(60)
            )
        ).scalars().all()
    )
    agents = list(
        (
            await db.execute(
                select(AgentDefinition)
                .where(AgentDefinition.org_id == org.id)
                .order_by(desc(AgentDefinition.updated_at))
            )
        ).scalars().all()
    )
    departments = list(
        (
            await db.execute(select(Department).where(Department.org_id == org.id))
        ).scalars().all()
    )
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

    worker_dicts = [_worker_dict(w) for w in workers]
    eligibility_matrix = []
    for a in agents:
        ver = versions_map.get(a.active_version_id) if a.active_version_id else None
        assessment = assess_agent_worker_eligibility(agent=a, version=ver, workers=workers)
        eligibility_matrix.append(
            {
                "agent_id": a.id,
                "agent_name": a.name,
                "agent_status": a.status,
                "department_id": a.department_id,
                **assessment,
            }
        )

    master_url_hint = str(request.base_url).rstrip("/")
    return {
        "recovery": recovery,
        "master_url_hint": master_url_hint,
        "summary": {
            "total_workers": len(workers),
            "reachable_workers": sum(1 for w in worker_dicts if w["reachability"] == "reachable"),
            "busy_workers": sum(1 for w in worker_dicts if w["reachability"] == "busy_user"),
            "draining_workers": sum(1 for w in worker_dicts if w["reachability"] == "draining"),
            "offline_workers": sum(1 for w in worker_dicts if w["reachability"] == "out_of_reach"),
            "quarantined_workers": sum(1 for w in worker_dicts if w["reachability"] == "quarantined"),
            "total_ram_gb": round(
                sum(w.ram_total_gb for w in workers if w.status != "offline" and not getattr(w, "admin_disabled", False)),
                2,
            ),
            "free_ram_gb": round(
                sum(w.ram_free_gb for w in workers if w.status != "offline" and not getattr(w, "admin_disabled", False)),
                2,
            ),
            "queued_tasks": sum(1 for t in tasks if t.status == "queued"),
            "leased_tasks": sum(1 for t in tasks if t.status == "leased"),
            "completed_tasks": sum(1 for t in tasks if t.status == "completed"),
            "failed_tasks": sum(1 for t in tasks if t.status == "failed"),
        },
        "workers": worker_dicts,
        "tasks": [_task_dict(t) for t in tasks],
        "agents": [
            {
                "id": a.id,
                "name": a.name,
                "department_id": a.department_id,
                "status": a.status,
                "model_preference": (versions_map[a.active_version_id].spec_json or {}).get(
                    "model_preference", "qwen3:8b"
                )
                if (a.active_version_id and a.active_version_id in versions_map)
                else "qwen3:8b",
            }
            for a in agents
        ],
        "departments": [{"id": d.id, "name": d.name} for d in departments],
        "eligibility_matrix": eligibility_matrix,
    }


@router.patch("/workers/{worker_id}/policy")
async def update_worker_policy(
    worker_id: str,
    req: WorkerPolicyUpdateRequest,
    user: User = Depends(_require_infra_admin),
    db: AsyncSession = Depends(get_db),
):
    worker = (
        await db.execute(
            select(WorkerNode).where(WorkerNode.id == worker_id, WorkerNode.org_id == user.org_id)
        )
    ).scalar_one_or_none()
    if worker is None:
        raise HTTPException(status_code=404, detail="Worker system not found")

    if req.idle_only is not None:
        worker.idle_only = req.idle_only
    if req.admin_disabled is not None:
        worker.admin_disabled = req.admin_disabled
    if req.max_concurrent_tasks is not None:
        worker.max_concurrent_tasks = req.max_concurrent_tasks
    if req.min_free_ram_reserve_gb is not None:
        worker.min_free_ram_reserve_gb = req.min_free_ram_reserve_gb
    if req.capabilities is not None:
        worker.capabilities_json = req.capabilities
    if req.agent_access_mode is not None:
        worker.agent_access_mode = req.agent_access_mode
    if req.agent_policy_ids is not None:
        worker.agent_policy_ids_json = req.agent_policy_ids
    if req.allowed_department_ids is not None:
        worker.allowed_department_ids_json = req.allowed_department_ids
    if req.notes is not None:
        worker.notes = req.notes.strip()

    await record_audit_event(
        db,
        org_id=user.org_id,
        action="WORKER_POLICY_UPDATED",
        resource_type="worker_node",
        resource_id=worker.id,
        details={
            "node_name": worker.node_name,
            "admin_disabled": worker.admin_disabled,
            "idle_only": worker.idle_only,
            "agent_access_mode": worker.agent_access_mode,
            "agent_policy_ids": worker.agent_policy_ids_json,
        },
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()
    await db.refresh(worker)
    return _worker_dict(worker)


@router.post("/workers/{worker_id}/drain")
async def infra_toggle_drain(
    worker_id: str,
    user: User = Depends(_require_infra_admin),
    db: AsyncSession = Depends(get_db),
):
    worker = (
        await db.execute(
            select(WorkerNode).where(WorkerNode.id == worker_id, WorkerNode.org_id == user.org_id)
        )
    ).scalar_one_or_none()
    if worker is None:
        raise HTTPException(status_code=404, detail="Worker system not found")
    worker.status = "online" if worker.status == "draining" else "draining"
    await record_audit_event(
        db,
        org_id=user.org_id,
        action="WORKER_DRAIN_TOGGLED",
        resource_type="worker_node",
        resource_id=worker.id,
        details={"node_name": worker.node_name, "new_status": worker.status},
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()
    return _worker_dict(worker)


@router.delete("/workers/{worker_id}")
async def revoke_and_delete_worker(
    worker_id: str,
    user: User = Depends(_require_infra_admin),
    db: AsyncSession = Depends(get_db),
):
    worker = (
        await db.execute(
            select(WorkerNode).where(WorkerNode.id == worker_id, WorkerNode.org_id == user.org_id)
        )
    ).scalar_one_or_none()
    if worker is None:
        raise HTTPException(status_code=404, detail="Worker system not found")
    node_name = worker.node_name
    await record_audit_event(
        db,
        org_id=user.org_id,
        action="WORKER_NODE_REVOKED",
        resource_type="worker_node",
        resource_id=worker.id,
        details={"node_name": node_name, "ip_address": worker.ip_address},
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.delete(worker)
    await db.commit()
    return {"revoked": True, "worker_id": worker_id, "node_name": node_name}


@router.post("/tasks/{task_id}/retry")
async def infra_retry_task(
    task_id: str,
    user: User = Depends(_require_infra_admin),
    db: AsyncSession = Depends(get_db),
):
    task = (
        await db.execute(
            select(DistributedTask).where(
                DistributedTask.id == task_id, DistributedTask.org_id == user.org_id
            )
        )
    ).scalar_one_or_none()
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    task.status = "queued"
    task.assigned_worker_id = None
    task.lease_expires_at = None
    task.attempt_count = 0
    task.error_message = None
    task.completed_at = None
    await db.commit()
    await db.refresh(task)
    return _task_dict(task)


@router.post("/tasks/{task_id}/cancel")
async def infra_cancel_task(
    task_id: str,
    user: User = Depends(_require_infra_admin),
    db: AsyncSession = Depends(get_db),
):
    task = (
        await db.execute(
            select(DistributedTask).where(
                DistributedTask.id == task_id, DistributedTask.org_id == user.org_id
            )
        )
    ).scalar_one_or_none()
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    task.status = "failed"
    task.error_message = f"Cancelled by System Admin ({user.email})"
    await db.commit()
    await db.refresh(task)
    return _task_dict(task)


@router.post("/pairing-tokens")
async def infra_create_pairing_token(
    user: User = Depends(_require_infra_admin),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    token_row, raw_token = await create_pairing_token(db, org=org, user=user)
    return {
        "id": token_row.id,
        "pairing_token": raw_token,
        "expires_at": token_row.expires_at,
    }


@router.get("/worker-kit.zip")
async def download_worker_kit_zip(
    request: Request,
    idle_only: bool = True,
    user: User = Depends(_require_infra_admin),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    """Package worker/ daemon files together with a fresh pairing token & Master config as a downloadable ZIP."""
    _token_row, raw_token = await create_pairing_token(db, org=org, user=user)
    master_url = str(request.base_url).rstrip("/")
    worker_dir = settings.base_dir / "worker"

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for fname in ["worker_daemon.py", "join_cluster.ps1", "join_cluster.sh", "pyproject.toml", "README.md"]:
            fpath = worker_dir / fname
            if fpath.exists():
                zf.write(fpath, arcname=f"agentsatme-worker/{fname}")

        config_payload = {
            "organization": org.name,
            "master_url": master_url,
            "pairing_token": raw_token,
            "idle_only": idle_only,
            "issued_by": user.email,
        }
        zf.writestr(
            "agentsatme-worker/worker_config.json",
            json.dumps(config_payload, indent=2),
        )
        idle_flag = " -IdleOnly" if idle_only else ""
        sh_idle_flag = " --idle-only" if idle_only else ""
        setup_notes = (
            f"AgentsAtMe LAN Worker Kit — {org.name}\n"
            f"========================================\n"
            f"Master URL    : {master_url}\n"
            f"Pairing Token : {raw_token}\n\n"
            f"Windows PowerShell:\n"
            f"  cd agentsatme-worker\n"
            f"  .\\join_cluster.ps1 -Master {master_url} -Token {raw_token}{idle_flag}\n\n"
            f"macOS / Linux:\n"
            f"  cd agentsatme-worker\n"
            f"  bash ./join_cluster.sh --master {master_url} --token {raw_token}{sh_idle_flag}\n"
        )
        zf.writestr("agentsatme-worker/SETUP_INSTRUCTIONS.txt", setup_notes)

    await record_audit_event(
        db,
        org_id=org.id,
        action="WORKER_KIT_DOWNLOADED",
        resource_type="worker_kit",
        details={"idle_only": idle_only, "master_url": master_url},
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()

    return Response(
        content=buf.getvalue(),
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="agentsatme-worker-kit.zip"'},
    )


@router.get("/users")
async def infra_list_users(
    user: User = Depends(_require_infra_admin),
    db: AsyncSession = Depends(get_db),
):
    users = (await db.execute(select(User).where(User.org_id == user.org_id))).scalars().all()
    return [_user_dict(u) for u in users]


@router.post("/users")
async def infra_create_user(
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
        password_hash=hash_password(req.password),
    )
    db.add(new_u)
    await db.flush()
    await record_audit_event(
        db,
        org_id=admin.org_id,
        action="INFRA_USER_CREATED",
        resource_type="user",
        resource_id=new_u.id,
        details={"email": new_u.email, "role": new_u.role, "department_id": new_u.department_id},
        actor_user_id=admin.id,
        actor_email=admin.email,
    )
    await db.commit()
    return _user_dict(new_u)
