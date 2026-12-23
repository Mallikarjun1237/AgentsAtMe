from __future__ import annotations

import asyncio
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

_scheduler_lock = asyncio.Lock()

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models import (
    AgentDefinition,
    AgentVersion,
    DistributedTask,
    Organization,
    PairingToken,
    User,
    WorkerNode,
)
from app.schemas import CreateTaskRequest, WorkerHeartbeatRequest, WorkerRegisterRequest
from app.security import sha256_text
from app.services.audit_service import record_audit_event
from app.services.license_service import enforce_node_quota


async def create_pairing_token(
    db: AsyncSession,
    *,
    org: Organization,
    user: User,
    ttl_hours: int = 24,
) -> tuple[PairingToken, str]:
    raw_secret = f"SF-{secrets.token_hex(3).upper()}-{secrets.token_hex(3).upper()}"
    token_row = PairingToken(
        org_id=org.id,
        token_hash=sha256_text(raw_secret),
        token_hint=raw_secret[:10] + "...",
        created_by=user.id,
        expires_at=datetime.now(timezone.utc) + timedelta(hours=ttl_hours),
    )
    db.add(token_row)
    await db.flush()
    await record_audit_event(
        db,
        org_id=org.id,
        action="PAIRING_TOKEN_CREATED",
        resource_type="pairing_token",
        resource_id=token_row.id,
        details={"token_hint": token_row.token_hint, "ttl_hours": ttl_hours},
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()
    await db.refresh(token_row)
    return token_row, raw_secret


async def register_worker_node(
    db: AsyncSession,
    *,
    req: WorkerRegisterRequest,
) -> tuple[WorkerNode, str]:
    token_hash = sha256_text(req.pairing_token.strip())
    res = await db.execute(select(PairingToken).where(PairingToken.token_hash == token_hash))
    pairing = res.scalar_one_or_none()
    now = datetime.now(timezone.utc)
    if pairing is None or pairing.revoked:
        raise HTTPException(status_code=401, detail="Invalid or revoked pairing token")
    exp = pairing.expires_at
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    if exp <= now:
        raise HTTPException(status_code=401, detail="Pairing token has expired")

    org = (
        await db.execute(select(Organization).where(Organization.id == pairing.org_id))
    ).scalar_one()

    await enforce_node_quota(db, org, req.node_name)

    existing = (
        await db.execute(
            select(WorkerNode).where(
                WorkerNode.org_id == org.id, WorkerNode.node_name == req.node_name
            )
        )
    ).scalar_one_or_none()

    worker_secret = secrets.token_urlsafe(32)
    secret_hash = sha256_text(worker_secret)

    if existing is None:
        worker = WorkerNode(
            org_id=org.id,
            node_name=req.node_name,
            hostname=req.hostname or req.node_name,
            ip_address=req.ip_address,
            port=req.port,
            os_platform=req.os_platform,
            cpu_cores=req.cpu_cores,
            ram_total_gb=req.ram_total_gb,
            ram_free_gb=req.ram_free_gb,
            cpu_load_pct=req.cpu_load_pct,
            gpu_name=req.gpu_name,
            vram_gb=req.vram_gb,
            benchmark_tok_s=req.benchmark_tok_s,
            loaded_models_json=req.loaded_models,
            capabilities_json=req.capabilities,
            status="online",
            idle_only=req.idle_only,
            worker_secret_hash=secret_hash,
            last_heartbeat_at=now,
        )
        db.add(worker)
        action = "WORKER_NODE_REGISTERED"
    else:
        worker = existing
        worker.hostname = req.hostname or req.node_name
        worker.ip_address = req.ip_address
        worker.port = req.port
        worker.os_platform = req.os_platform
        worker.cpu_cores = req.cpu_cores
        worker.ram_total_gb = req.ram_total_gb
        worker.ram_free_gb = req.ram_free_gb
        worker.cpu_load_pct = req.cpu_load_pct
        worker.gpu_name = req.gpu_name
        worker.vram_gb = req.vram_gb
        worker.benchmark_tok_s = req.benchmark_tok_s
        worker.loaded_models_json = req.loaded_models
        worker.capabilities_json = req.capabilities
        worker.status = "online"
        worker.idle_only = req.idle_only
        worker.worker_secret_hash = secret_hash
        worker.last_heartbeat_at = now
        action = "WORKER_NODE_RECONNECTED"

    pairing.used_count += 1
    await db.flush()
    await record_audit_event(
        db,
        org_id=org.id,
        action=action,
        resource_type="worker_node",
        resource_id=worker.id,
        details={
            "node_name": worker.node_name,
            "ip_address": worker.ip_address,
            "ram_total_gb": worker.ram_total_gb,
            "capabilities": worker.capabilities_json,
        },
        actor_email=f"worker:{worker.node_name}",
    )
    await db.commit()
    await db.refresh(worker)
    return worker, worker_secret


async def authenticate_worker(
    db: AsyncSession,
    *,
    worker_id: str,
    worker_secret: str,
) -> WorkerNode:
    res = await db.execute(select(WorkerNode).where(WorkerNode.id == worker_id))
    worker = res.scalar_one_or_none()
    if worker is None or worker.worker_secret_hash != sha256_text(worker_secret):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid worker credentials")
    return worker


async def record_worker_heartbeat(
    db: AsyncSession,
    *,
    worker: WorkerNode,
    req: WorkerHeartbeatRequest,
) -> WorkerNode:
    async with _scheduler_lock:
        now = datetime.now(timezone.utc)
        worker.ram_free_gb = req.ram_free_gb
        worker.cpu_load_pct = req.cpu_load_pct
        worker.loaded_models_json = req.loaded_models
        if req.benchmark_tok_s is not None:
            worker.benchmark_tok_s = req.benchmark_tok_s
        worker.is_busy_user = req.is_busy_user
        worker.last_heartbeat_at = now
        if worker.status == "offline":
            worker.status = "online"
        await db.commit()
        await db.refresh(worker)
        return worker


async def _reclaim_expired_leases_unlocked(
    db: AsyncSession,
    org_id: str,
    *,
    now: datetime | None = None,
) -> dict[str, int]:
    current_time = now or datetime.now(timezone.utc)
    requeued = 0
    dead_lettered = 0
    workers_marked_offline = 0

    stale_cutoff = current_time - timedelta(seconds=max(settings.heartbeat_lease_seconds + 10, 25))
    worker_res = await db.execute(
        select(WorkerNode).where(WorkerNode.org_id == org_id, WorkerNode.status == "online")
    )
    for w in worker_res.scalars().all():
        hb = w.last_heartbeat_at
        if hb.tzinfo is None:
            hb = hb.replace(tzinfo=timezone.utc)
        if hb < stale_cutoff:
            w.status = "offline"
            workers_marked_offline += 1

    task_res = await db.execute(
        select(DistributedTask).where(
            DistributedTask.org_id == org_id, DistributedTask.status == "leased"
        )
    )
    for task in task_res.scalars().all():
        lease_exp = task.lease_expires_at
        if lease_exp is None:
            continue
        if lease_exp.tzinfo is None:
            lease_exp = lease_exp.replace(tzinfo=timezone.utc)
        if lease_exp < current_time:
            old_worker_id = task.assigned_worker_id
            if task.attempt_count < task.max_attempts:
                task.status = "queued"
                task.assigned_worker_id = None
                task.lease_expires_at = None
                task.error_message = f"Lease expired on worker {old_worker_id}; auto-requeued"
                requeued += 1
            else:
                task.status = "failed"
                task.completed_at = current_time
                task.error_message = (
                    f"Task failed after {task.attempt_count} attempts (worker lease timeouts)"
                )
                dead_lettered += 1

    if requeued or dead_lettered or workers_marked_offline:
        await record_audit_event(
            db,
            org_id=org_id,
            action="CLUSTER_LEASE_RECOVERY",
            resource_type="cluster",
            details={
                "requeued": requeued,
                "dead_lettered": dead_lettered,
                "workers_marked_offline": workers_marked_offline,
            },
        )
        await db.commit()

    return {
        "requeued": requeued,
        "dead_lettered": dead_lettered,
        "workers_marked_offline": workers_marked_offline,
    }


async def reclaim_expired_leases(
    db: AsyncSession,
    org_id: str,
    *,
    now: datetime | None = None,
) -> dict[str, int]:
    async with _scheduler_lock:
        return await _reclaim_expired_leases_unlocked(db, org_id, now=now)


async def enqueue_task(
    db: AsyncSession,
    *,
    org_id: str,
    req: CreateTaskRequest,
) -> DistributedTask:
    async with _scheduler_lock:
        task = DistributedTask(
            org_id=org_id,
            task_type=req.task_type,
            priority=req.priority,
            min_ram_gb=req.min_ram_gb,
            requires_ollama=req.requires_ollama,
            payload_json=req.payload,
            status="queued",
        )
        db.add(task)
        await db.commit()
        await db.refresh(task)
        return task


async def pull_next_task_for_worker(
    db: AsyncSession,
    *,
    worker: WorkerNode,
    lease_seconds: int | None = None,
) -> DistributedTask | None:
    async with _scheduler_lock:
        await _reclaim_expired_leases_unlocked(db, worker.org_id)

        if getattr(worker, "admin_disabled", False) or worker.status != "online":
            return None
        if worker.idle_only and worker.is_busy_user:
            return None

        res = await db.execute(
            select(DistributedTask)
            .where(
                DistributedTask.org_id == worker.org_id,
                DistributedTask.status == "queued",
            )
            .order_by(DistributedTask.priority.desc(), DistributedTask.created_at.asc())
        )
        candidates = list(res.scalars().all())
        caps = set(worker.capabilities_json or [])
        models = list(worker.loaded_models_json or [])
        reserve_gb = float(getattr(worker, "min_free_ram_reserve_gb", 0.0) or 0.0)

        chosen: DistributedTask | None = None
        for t in candidates:
            if t.task_type not in caps:
                continue
            if (worker.ram_free_gb - t.min_ram_gb) < reserve_gb:
                continue
            if t.requires_ollama and len(models) == 0:
                continue
            payload = t.payload_json or {}
            allowed, _reason = worker_allows_agent(
                worker,
                agent_id=payload.get("agent_id"),
                department_id=payload.get("department_id"),
            )
            if not allowed:
                continue
            chosen = t
            break

        if chosen is None:
            return None

        ttl = lease_seconds or settings.heartbeat_lease_seconds
        now = datetime.now(timezone.utc)
        chosen.status = "leased"
        chosen.assigned_worker_id = worker.id
        chosen.attempt_count += 1
        chosen.lease_expires_at = now + timedelta(seconds=ttl)
        await db.commit()
        await db.refresh(chosen)
        return chosen


def worker_allows_agent(
    worker: WorkerNode,
    *,
    agent_id: str | None = None,
    department_id: str | None = None,
) -> tuple[bool, str]:
    if getattr(worker, "admin_disabled", False):
        return False, "Quarantined / disabled by System Admin"
    allowed_depts = set(getattr(worker, "allowed_department_ids_json", []) or [])
    if allowed_depts and department_id and department_id not in allowed_depts:
        return False, "Restricted to specific departments"
    mode = getattr(worker, "agent_access_mode", "all") or "all"
    policy_ids = set(getattr(worker, "agent_policy_ids_json", []) or [])
    if agent_id:
        if mode == "allowlist" and agent_id not in policy_ids:
            return False, "Agent not on this worker's allowlist"
        if mode == "blocklist" and agent_id in policy_ids:
            return False, "Blocked for this agent by System Admin"
    return True, "Allowed"


def assess_agent_worker_eligibility(
    *,
    agent: AgentDefinition,
    version: AgentVersion | None,
    workers: list[WorkerNode],
) -> dict[str, Any]:
    spec = (version.spec_json or {}) if version else {}
    model_name = str(spec.get("model_preference", "qwen3:8b")).lower()
    est_ram = 10.5 if "14b" in model_name else (3.5 if "4b" in model_name or "3b" in model_name else 6.0)
    tools = set(spec.get("allowed_tools", []))
    required_caps: list[str] = []
    if "rag_search" in tools:
        required_caps.append("DOC_CHUNK_EMBED")
    if "duckdb_sql" in tools:
        required_caps.append("DUCKDB_ANALYTICS")
    if "ml_anomaly" in tools:
        required_caps.append("ML_TRAIN_PREDICT")
    if "llm_reasoner" in {n.get("node_type") for n in (spec.get("nodes") or [])}:
        required_caps.append("LLM_INFERENCE")

    worker_rows: list[dict[str, Any]] = []
    eligible_online = 0
    restricted_count = 0
    offline_count = 0
    online_count = 0

    for w in workers:
        is_disabled = bool(getattr(w, "admin_disabled", False))
        is_online = (w.status == "online") and not is_disabled
        if is_disabled:
            restricted_count += 1
        elif w.status == "offline":
            offline_count += 1
        elif w.status == "online":
            online_count += 1

        allowed, reason = worker_allows_agent(
            w, agent_id=agent.id, department_id=agent.department_id
        )
        if not allowed and not is_disabled:
            restricted_count += 1

        caps = set(w.capabilities_json or [])
        missing_caps = [c for c in required_caps if c != "LLM_INFERENCE" and c not in caps]
        ram_ok = float(w.ram_total_gb or 0) >= est_ram
        eligible = is_online and allowed and ram_ok and len(missing_caps) == 0

        if not is_online and not is_disabled:
            diag = f"Worker is {w.status} / out of reach"
        elif not allowed:
            diag = reason
        elif not ram_ok:
            diag = f"Insufficient RAM ({w.ram_total_gb} GB < {est_ram} GB needed)"
        elif missing_caps:
            diag = f"Missing tools: {', '.join(missing_caps)}"
        elif w.idle_only and w.is_busy_user:
            diag = "Online (waiting until staff PC goes idle)"
        else:
            diag = "Ready & compatible"

        if eligible:
            eligible_online += 1

        worker_rows.append(
            {
                "worker_id": w.id,
                "node_name": w.node_name,
                "ip_address": w.ip_address,
                "status": w.status,
                "admin_disabled": is_disabled,
                "ram_total_gb": w.ram_total_gb,
                "ram_free_gb": w.ram_free_gb,
                "cpu_load_pct": w.cpu_load_pct,
                "eligible": eligible,
                "allowed_by_policy": allowed,
                "reason": diag,
            }
        )

    recommended_nodes = 2 if ("14b" in model_name or len(tools) >= 3) else 1
    if len(workers) == 0:
        advisory = (
            f"No external LAN workers are paired yet; this agent ({model_name}, ~{est_ram} GB RAM) "
            "runs on the Brain Box hub alone."
        )
    elif eligible_online == 0:
        advisory = (
            f"Action needed: 0 of {len(workers)} paired worker(s) can currently run {model_name} (~{est_ram} GB). "
            "Check offline/restricted nodes in System Admin or lower model size to gemma4:4b."
        )
    elif eligible_online >= recommended_nodes:
        advisory = (
            f"Well-sized: {eligible_online} active worker(s) satisfy the ~{est_ram} GB requirement. "
            "Single-PC execution is sufficient; additional workers are only needed for heavy batch PDF OCR."
        )
    else:
        advisory = (
            f"1 eligible worker ready (~{est_ram} GB). Consider pairing 1 backup idle PC for high-volume batches."
        )

    return {
        "model_preference": model_name,
        "estimated_ram_gb": est_ram,
        "required_capabilities": required_caps,
        "recommended_min_workers": recommended_nodes,
        "total_workers": len(workers),
        "online_workers": online_count,
        "eligible_online_workers": eligible_online,
        "restricted_workers": restricted_count,
        "offline_workers": offline_count,
        "sizing_advisory": advisory,
        "workers": worker_rows,
    }


async def sweep_all_orgs_once(db: AsyncSession) -> None:
    org_ids = list((await db.execute(select(Organization.id))).scalars().all())
    for oid in org_ids:
        await reclaim_expired_leases(db, oid)


async def complete_task_from_worker(
    db: AsyncSession,
    *,
    worker: WorkerNode,
    task_id: str,
    status_val: str,
    result: dict[str, Any] | None,
    error_message: str | None,
) -> DistributedTask:
    async with _scheduler_lock:
        res = await db.execute(
            select(DistributedTask).where(
                DistributedTask.id == task_id, DistributedTask.org_id == worker.org_id
            )
        )
        task = res.scalar_one_or_none()
        if task is None:
            raise HTTPException(status_code=404, detail="Task not found")
        if task.assigned_worker_id != worker.id or task.status != "leased":
            raise HTTPException(
                status_code=409,
                detail="Task lease no longer belongs to this worker (likely expired and reassigned)",
            )

        now = datetime.now(timezone.utc)
        if status_val == "completed":
            task.status = "completed"
            task.result_json = result or {}
            task.error_message = None
            task.completed_at = now
            task.lease_expires_at = None
            worker.tasks_completed = int(worker.tasks_completed or 0) + 1
        else:
            if task.attempt_count < task.max_attempts:
                task.status = "queued"
                task.assigned_worker_id = None
                task.lease_expires_at = None
                task.error_message = error_message or "Worker execution failed; retrying"
            else:
                task.status = "failed"
                task.error_message = error_message or "Worker execution failed"
                task.completed_at = now
                task.lease_expires_at = None

        await db.commit()
        await db.refresh(task)
        return task
