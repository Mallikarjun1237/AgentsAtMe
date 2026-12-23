from __future__ import annotations

import base64
from pathlib import Path
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import AgentDefinition, Department, KnowledgeFile, Organization, User
from app.schemas import CreateTaskRequest, SQLQueryRequest, SearchKnowledgeRequest
from app.security import get_current_org
from app.services.audit_service import record_audit_event
from app.services.cluster_service import enqueue_task
from app.services.duckdb_service import (
    department_duckdb_path,
    drop_spreadsheet_table,
    execute_readonly_sql,
    list_department_tables,
    validate_readonly_sql,
)
from app.services.ingestion_service import (
    check_and_assemble_distributed_file,
    hybrid_search,
    ingest_uploaded_file,
    start_distributed_ingestion,
)
from app.services.legal_service import require_legal_accepted

router = APIRouter(prefix="/api/knowledge", tags=["knowledge-rag-duckdb"])


def _check_department_access(user: User, department_id: str) -> None:
    if user.role in {"Org_Admin", "IT_Security_Officer", "Auditor"}:
        return
    if user.department_id and user.department_id != department_id:
        raise HTTPException(
            status_code=403,
            detail="Department isolation: you cannot access files outside your assigned department",
        )


def _file_dict(f: KnowledgeFile) -> dict:
    return {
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


async def _resolve_agent_department(
    db: AsyncSession,
    *,
    org_id: str,
    department_id: str | None,
    agent_id: str | None,
) -> str:
    if agent_id:
        agent = (
            await db.execute(
                select(AgentDefinition).where(
                    AgentDefinition.id == agent_id, AgentDefinition.org_id == org_id
                )
            )
        ).scalar_one_or_none()
        if agent is None:
            raise HTTPException(status_code=404, detail="Agent not found")
        return agent.department_id
    if not department_id:
        raise HTTPException(status_code=400, detail="Either department_id or agent_id is required")
    return department_id


@router.post("/upload")
async def upload_knowledge_file(
    department_id: str | None = Form(default=None),
    agent_id: str | None = Form(default=None),
    file: UploadFile = File(...),
    user: User = Depends(require_legal_accepted),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    resolved_dept = await _resolve_agent_department(
        db, org_id=org.id, department_id=department_id, agent_id=agent_id
    )
    _check_department_access(user, resolved_dept)
    dept = (
        await db.execute(
            select(Department).where(Department.id == resolved_dept, Department.org_id == org.id)
        )
    ).scalar_one_or_none()
    if dept is None:
        raise HTTPException(status_code=404, detail="Department not found")

    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")
    res = await ingest_uploaded_file(
        db,
        org=org,
        user=user,
        department_id=resolved_dept,
        filename=file.filename or "upload.txt",
        content=content,
        agent_id=agent_id,
    )
    return {"deduplicated": res["deduplicated"], "file": _file_dict(res["file"])}


@router.post("/upload-distributed")
async def upload_knowledge_distributed(
    department_id: str | None = Form(default=None),
    agent_id: str | None = Form(default=None),
    pages_per_batch: int = Form(2),
    file: UploadFile = File(...),
    user: User = Depends(require_legal_accepted),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    resolved_dept = await _resolve_agent_department(
        db, org_id=org.id, department_id=department_id, agent_id=agent_id
    )
    _check_department_access(user, resolved_dept)
    dept = (
        await db.execute(
            select(Department).where(Department.id == resolved_dept, Department.org_id == org.id)
        )
    ).scalar_one_or_none()
    if dept is None:
        raise HTTPException(status_code=404, detail="Department not found")

    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")
    res = await start_distributed_ingestion(
        db,
        org=org,
        user=user,
        department_id=resolved_dept,
        filename=file.filename or "upload.pdf",
        content=content,
        pages_per_batch=max(1, pages_per_batch),
        agent_id=agent_id,
    )
    return {
        "deduplicated": res["deduplicated"],
        "distributed": res["distributed"],
        "mode": res["mode"],
        "task_ids": res["task_ids"],
        "file": _file_dict(res["file"]),
    }


@router.get("/files/{file_id}/job-status")
async def get_distributed_file_status(
    file_id: str,
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    kf = (
        await db.execute(
            select(KnowledgeFile).where(
                KnowledgeFile.id == file_id, KnowledgeFile.org_id == user.org_id
            )
        )
    ).scalar_one_or_none()
    if kf is None:
        raise HTTPException(status_code=404, detail="Knowledge file not found")
    _check_department_access(user, kf.department_id)
    return await check_and_assemble_distributed_file(db, org_id=user.org_id, file_id=file_id)


@router.post("/sql-distributed")
async def dispatch_duckdb_sql_task(
    req: SQLQueryRequest,
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    _check_department_access(user, req.department_id)
    safe_sql = validate_readonly_sql(req.sql)
    db_path = department_duckdb_path(user.org_id, req.department_id)
    if not db_path.exists():
        raise HTTPException(status_code=404, detail="No spreadsheets ingested for this department yet")

    db_b64 = base64.b64encode(db_path.read_bytes()).decode("ascii")
    task = await enqueue_task(
        db,
        org_id=user.org_id,
        req=CreateTaskRequest(
            task_type="DUCKDB_ANALYTICS",
            priority=7,
            min_ram_gb=0.25,
            requires_ollama=False,
            payload={"sql": safe_sql, "duckdb_b64": db_b64},
        ),
    )
    return {"task_id": task.id, "status": task.status, "sql": safe_sql}


@router.get("/files")
async def list_files(
    department_id: str | None = None,
    agent_id: str | None = None,
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(KnowledgeFile).where(KnowledgeFile.org_id == user.org_id)
    if agent_id:
        stmt = stmt.where(KnowledgeFile.agent_id == agent_id)
    if department_id:
        _check_department_access(user, department_id)
        stmt = stmt.where(KnowledgeFile.department_id == department_id)
    elif user.role not in {"Org_Admin", "IT_Security_Officer", "Auditor"} and user.department_id:
        stmt = stmt.where(KnowledgeFile.department_id == user.department_id)

    rows = (await db.execute(stmt.order_by(desc(KnowledgeFile.created_at)))).scalars().all()
    return [_file_dict(f) for f in rows]


@router.delete("/files/{file_id}")
async def delete_knowledge_file(
    file_id: str,
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    kf = (
        await db.execute(
            select(KnowledgeFile).where(KnowledgeFile.id == file_id, KnowledgeFile.org_id == user.org_id)
        )
    ).scalar_one_or_none()
    if kf is None:
        raise HTTPException(status_code=404, detail="Knowledge file not found")
    _check_department_access(user, kf.department_id)

    if kf.duckdb_table:
        drop_spreadsheet_table(
            org_id=user.org_id,
            department_id=kf.department_id,
            table_name=kf.duckdb_table,
            agent_id=kf.agent_id,
        )
    if kf.storage_path:
        try:
            Path(kf.storage_path).unlink(missing_ok=True)
        except Exception:
            pass
    await record_audit_event(
        db,
        org_id=user.org_id,
        action="KNOWLEDGE_FILE_DELETED",
        resource_type="knowledge_file",
        resource_id=kf.id,
        details={"filename": kf.filename, "agent_id": kf.agent_id},
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.delete(kf)
    await db.commit()
    return {"deleted": True, "file_id": file_id}


@router.get("/tables")
async def get_duckdb_tables(
    department_id: str,
    agent_id: str | None = None,
    user: User = Depends(require_legal_accepted),
):
    _check_department_access(user, department_id)
    return list_department_tables(user.org_id, department_id, agent_id=agent_id)


@router.post("/search")
async def search_knowledge(
    req: SearchKnowledgeRequest,
    user: User = Depends(require_legal_accepted),
    db: AsyncSession = Depends(get_db),
):
    _check_department_access(user, req.department_id)
    hits = await hybrid_search(
        db,
        org_id=user.org_id,
        department_id=req.department_id,
        query=req.query,
        top_k=req.top_k,
        agent_id=req.agent_id,
    )
    return {"hits": hits}


@router.post("/sql")
async def query_duckdb_sql(
    req: SQLQueryRequest,
    user: User = Depends(require_legal_accepted),
):
    _check_department_access(user, req.department_id)
    return execute_readonly_sql(
        org_id=user.org_id,
        department_id=req.department_id,
        sql=req.sql,
        agent_id=req.agent_id,
    )
