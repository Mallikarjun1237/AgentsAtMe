from __future__ import annotations

from fastapi import APIRouter, Depends, Header, HTTPException
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import DistributedTask, Organization, User, WorkerNode
from app.schemas import (
    CreateTaskRequest,
    WorkerHeartbeatRequest,
    WorkerRegisterRequest,
    WorkerTaskCompleteRequest,
)
from app.security import get_current_org, get_current_user, require_roles
from app.services.audit_service import record_audit_event
from app.services.cluster_service import (
    authenticate_worker,
    complete_task_from_worker,
    create_pairing_token,
    enqueue_task,
    pull_next_task_for_worker,
    reclaim_expired_leases,
    record_worker_heartbeat,
    register_worker_node,
)
from app.services.legal_service import require_legal_accepted

router = APIRouter(prefix="/api/cluster", tags=["lan-cluster"])


def _worker_dict(w: WorkerNode) -> dict:
    admin_disabled = bool(getattr(w, "admin_disabled", False))
    if admin_disabled:
        reachability = "quarantined"
    elif w.status == "offline":
        reachability = "out_of_reach"
    elif w.status == "draining":
        reachability = "draining"
    elif w.idle_only and w.is_busy_user:
        reachability = "busy_user"
    else:
        reachability = "reachable"

    return {
        "id": w.id,
        "node_name": w.node_name,
        "hostname": w.hostname,
        "ip_address": w.ip_address,
        "os_platform": w.os_platform,
        "cpu_cores": w.cpu_cores,
        "ram_total_gb": w.ram_total_gb,
        "ram_free_gb": w.ram_free_gb,
        "cpu_load_pct": w.cpu_load_pct,
        "gpu_name": w.gpu_name,
        "vram_gb": w.vram_gb,
        "benchmark_tok_s": w.benchmark_tok_s,
        "tasks_completed": w.tasks_completed,
        "loaded_models": w.loaded_models_json,
        "capabilities": w.capabilities_json,
        "status": w.status,
        "idle_only": w.idle_only,
        "is_busy_user": w.is_busy_user,
        "admin_disabled": admin_disabled,
        "agent_access_mode": getattr(w, "agent_access_mode", "all") or "all",
        "agent_policy_ids": list(getattr(w, "agent_policy_ids_json", []) or []),
        "allowed_department_ids": list(getattr(w, "allowed_department_ids_json", []) or []),
        "min_free_ram_reserve_gb": float(getattr(w, "min_free_ram_reserve_gb", 0.0) or 0.0),
        "max_concurrent_tasks": int(getattr(w, "max_concurrent_tasks", 1) or 1),
        "notes": getattr(w, "notes", "") or "",
        "reachability": reachability,
        "last_heartbeat_at": w.last_heartbeat_at,
    }


def _task_dict(t: DistributedTask) -> dict:
    return {
        "id": t.id,
        "task_type": t.task_type,
        "priority": t.priority,
        "min_ram_gb": t.min_ram_gb,
        "requires_ollama": t.requires_ollama,
        "status": t.status,
        "assigned_worker_id": t.assigned_worker_id,
        "attempt_count": t.attempt_count,
        "max_attempts": t.max_attempts,
        "error_message": t.error_message,
        "result": t.result_json,
        "created_at": t.created_at,
        "completed_at": t.completed_at,
    }


@router.post("/pairing-tokens")
async def generate_pairing_token(
    user: User = Depends(require_legal_accepted),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    if user.role not in {"Org_Admin", "IT_Security_Officer"}:
        raise HTTPException(status_code=403, detail="Only Org_Admin or IT_Security_Officer can pair LAN workers")
    token_row, raw_token = await create_pairing_token(db, org=org, user=user)
    return {
        "id": token_row.id,
        "pairing_token": raw_token,
        "expires_at": token_row.expires_at,
    }


@router.post("/workers/register")
async def register_worker(
    req: WorkerRegisterRequest,
    db: AsyncSession = Depends(get_db),
):
    worker, secret = await register_worker_node(db, req=req)
    return {"worker": _worker_dict(worker), "worker_secret": secret}


@router.post("/workers/heartbeat")
async def worker_heartbeat(
    req: WorkerHeartbeatRequest,
    x_worker_id: str = Header(...),
    x_worker_secret: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    worker = await authenticate_worker(db, worker_id=x_worker_id, worker_secret=x_worker_secret)
    updated = await record_worker_heartbeat(db, worker=worker, req=req)
    return {
        "status": updated.status,
        "node_name": updated.node_name,
        "desired_config": {
            "admin_disabled": bool(getattr(updated, "admin_disabled", False)),
            "idle_only": updated.idle_only,
            "capabilities": list(updated.capabilities_json or []),
            "min_free_ram_reserve_gb": float(getattr(updated, "min_free_ram_reserve_gb", 0.0) or 0.0),
        },
    }


@router.post("/tasks/pull")
async def pull_task(
    x_worker_id: str = Header(...),
    x_worker_secret: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    worker = await authenticate_worker(db, worker_id=x_worker_id, worker_secret=x_worker_secret)
    task = await pull_next_task_for_worker(db, worker=worker)
    if task is None:
        return {"task": None}
    return {
        "task": {
            "id": task.id,
            "task_type": task.task_type,
            "payload_json": task.payload_json,
            "lease_expires_at": task.lease_expires_at,
        }
    }


@router.post("/tasks/{task_id}/complete")
async def complete_task(
    task_id: str,
    req: WorkerTaskCompleteRequest,
    x_worker_id: str = Header(...),
    x_worker_secret: str = Header(...),
    db: AsyncSession = Depends(get_db),
):
    worker = await authenticate_worker(db, worker_id=x_worker_id, worker_secret=x_worker_secret)
    task = await complete_task_from_worker(
        db,
        worker=worker,
        task_id=task_id,
        status_val=req.status,
        result=req.result,
        error_message=req.error_message,
    )
    return {"task": _task_dict(task)}


@router.get("/overview")
async def cluster_overview(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    recovery = await reclaim_expired_leases(db, user.org_id)
    workers = (
        await db.execute(
            select(WorkerNode)
            .where(WorkerNode.org_id == user.org_id)
            .order_by(WorkerNode.created_at.asc())
        )
    ).scalars().all()
    tasks = (
        await db.execute(
            select(DistributedTask)
            .where(DistributedTask.org_id == user.org_id)
            .order_by(desc(DistributedTask.created_at))
            .limit(40)
        )
    ).scalars().all()

    return {
        "recovery": recovery,
        "summary": {
            "total_workers": len(workers),
            "online_workers": sum(1 for w in workers if w.status == "online"),
            "draining_workers": sum(1 for w in workers if w.status == "draining"),
            "total_ram_gb": round(sum(w.ram_total_gb for w in workers if w.status != "offline"), 2),
            "free_ram_gb": round(sum(w.ram_free_gb for w in workers if w.status != "offline"), 2),
            "queued_tasks": sum(1 for t in tasks if t.status == "queued"),
            "leased_tasks": sum(1 for t in tasks if t.status == "leased"),
            "completed_tasks": sum(1 for t in tasks if t.status == "completed"),
        },
        "workers": [_worker_dict(w) for w in workers],
        "tasks": [_task_dict(t) for t in tasks],
    }


@router.post("/workers/{worker_id}/drain")
async def toggle_worker_drain(
    worker_id: str,
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    worker = (
        await db.execute(
            select(WorkerNode).where(WorkerNode.id == worker_id, WorkerNode.org_id == user.org_id)
        )
    ).scalar_one_or_none()
    if worker is None:
        raise HTTPException(status_code=404, detail="Worker not found")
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


@router.post("/tasks")
async def dispatch_task(
    req: CreateTaskRequest,
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    task = await enqueue_task(db, org_id=user.org_id, req=req)
    return _task_dict(task)


@router.get("/tasks/{task_id}")
async def get_task_status(
    task_id: str,
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    await reclaim_expired_leases(db, user.org_id)
    task = (
        await db.execute(
            select(DistributedTask).where(
                DistributedTask.id == task_id, DistributedTask.org_id == user.org_id
            )
        )
    ).scalar_one_or_none()
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    return _task_dict(task)


@router.post("/tasks/{task_id}/retry")
async def retry_failed_task(
    task_id: str,
    user: User = Depends(require_legal_accepted),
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


@router.post("/simulate-test-batch")
async def dispatch_test_batch(
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    batch = [
        CreateTaskRequest(
            task_type="DOC_CHUNK_EMBED",
            priority=8,
            min_ram_gb=0.5,
            payload={"texts": ["Invoice GST verification batch #1", "Vendor compliance checklist"]},
        ),
        CreateTaskRequest(
            task_type="DOC_CHUNK_EMBED",
            priority=8,
            min_ram_gb=0.5,
            payload={"texts": ["KYC Aadhaar & PAN verification rules", "Loan ceiling terms"]},
        ),
        CreateTaskRequest(
            task_type="ML_TRAIN_PREDICT",
            priority=7,
            min_ram_gb=0.5,
            payload={
                "target_column": "amount",
                "rows": [
                    {"id": 1, "amount": 1200},
                    {"id": 2, "amount": 1350},
                    {"id": 3, "amount": 1180},
                    {"id": 4, "amount": 98500},
                ],
            },
        ),
    ]
    created = [await enqueue_task(db, org_id=user.org_id, req=item) for item in batch]
    return {"dispatched": len(created), "tasks": [_task_dict(t) for t in created]}
