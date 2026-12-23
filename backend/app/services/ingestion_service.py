from __future__ import annotations

import base64
import hashlib
import io
import math
import re
from pathlib import Path
from typing import Any

from docx import Document
from fastapi import HTTPException
from pypdf import PdfReader
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models import DistributedTask, KnowledgeChunk, KnowledgeFile, Organization, User, WorkerNode
from app.security import sha256_bytes
from app.services.audit_service import record_audit_event
from app.services.cluster_service import reclaim_expired_leases
from app.services.duckdb_service import ingest_spreadsheet_bytes


STOPWORDS = {
    "the", "a", "an", "and", "or", "is", "are", "was", "were", "in", "on", "at",
    "to", "for", "of", "with", "by", "from", "as", "this", "that", "it", "be",
}


def tokenize(text: str) -> list[str]:
    words = re.findall(r"[a-zA-Z0-9_]+", text.lower())
    return [w for w in words if len(w) > 1 and w not in STOPWORDS]


def compute_local_embedding(text: str, dims: int = 64) -> list[float]:
    vec = [0.0] * dims
    tokens = tokenize(text)
    if not tokens:
        return vec
    for tok in tokens:
        digest = hashlib.sha256(tok.encode("utf-8")).hexdigest()
        idx = int(digest[:8], 16) % dims
        sign = 1.0 if int(digest[8:10], 16) % 2 == 0 else -1.0
        vec[idx] += sign
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [round(v / norm, 5) for v in vec]


def cosine_similarity(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    return sum(x * y for x, y in zip(a, b))


def _extract_unstructured_pages(filename: str, content: bytes) -> list[dict[str, Any]]:
    ext = Path(filename).suffix.lower()
    if ext == ".pdf":
        reader = PdfReader(io.BytesIO(content))
        pages = []
        for idx, page in enumerate(reader.pages, start=1):
            text = (page.extract_text() or "").strip()
            if text:
                pages.append({"page_number": idx, "section": f"Page {idx}", "text": text})
        if not pages:
            pages.append(
                {
                    "page_number": 1,
                    "section": "Page 1",
                    "text": f"[Scanned or empty PDF: {filename}. Dispatch OCR worker with Tesseract/Vision for scanned pages.]",
                }
            )
        return pages

    if ext == ".docx":
        doc = Document(io.BytesIO(content))
        blocks: list[str] = []
        for para in doc.paragraphs:
            if para.text.strip():
                blocks.append(para.text.strip())
        for table in doc.tables:
            rows_md = []
            for r_idx, row in enumerate(table.rows):
                cells = [c.text.strip().replace("\n", " ") for c in row.cells]
                rows_md.append("| " + " | ".join(cells) + " |")
                if r_idx == 0:
                    rows_md.append("| " + " | ".join(["---"] * len(cells)) + " |")
            if rows_md:
                blocks.append("\n".join(rows_md))
        return [{"page_number": 1, "section": "Document Body", "text": "\n\n".join(blocks)}]

    if ext in {".txt", ".md", ".log", ".json"}:
        text = content.decode("utf-8", errors="replace")
        return [{"page_number": 1, "section": "Text Body", "text": text}]

    raise HTTPException(status_code=400, detail=f"Unsupported document format: {ext}")


def _chunk_pages(pages: list[dict[str, Any]], chunk_size: int = 850, overlap: int = 150) -> list[dict[str, Any]]:
    chunks: list[dict[str, Any]] = []
    idx = 0
    for page in pages:
        text = page["text"].strip()
        if not text:
            continue
        start = 0
        while start < len(text):
            end = min(len(text), start + chunk_size)
            slice_text = text[start:end].strip()
            if slice_text:
                chunks.append(
                    {
                        "chunk_index": idx,
                        "page_number": page["page_number"],
                        "parent_section": page["section"],
                        "content": slice_text,
                        "keywords": list(dict.fromkeys(tokenize(slice_text)))[:40],
                        "embedding": compute_local_embedding(slice_text),
                    }
                )
                idx += 1
            if end == len(text):
                break
            start = max(0, end - overlap)
    return chunks


async def ingest_uploaded_file(
    db: AsyncSession,
    *,
    org: Organization,
    user: User,
    department_id: str,
    filename: str,
    content: bytes,
    agent_id: str | None = None,
) -> dict[str, Any]:
    file_hash = sha256_bytes(content)
    dup_stmt = select(KnowledgeFile).where(
        KnowledgeFile.org_id == org.id,
        KnowledgeFile.department_id == department_id,
        KnowledgeFile.sha256_hash == file_hash,
    )
    if agent_id:
        dup_stmt = dup_stmt.where(KnowledgeFile.agent_id == agent_id)
    else:
        dup_stmt = dup_stmt.where(KnowledgeFile.agent_id.is_(None))
    existing_res = await db.execute(dup_stmt)
    existing = existing_res.scalar_one_or_none()
    if existing is not None:
        return {"deduplicated": True, "file": existing}

    ext = Path(filename).suffix.lower()
    target_dir = (
        settings.resolved_uploads_dir / org.id / "agents" / agent_id
        if agent_id
        else settings.resolved_uploads_dir / org.id / department_id
    )
    target_dir.mkdir(parents=True, exist_ok=True)
    safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "_", Path(filename).name)
    disk_path = target_dir / f"{file_hash[:12]}_{safe_name}"
    disk_path.write_bytes(content)

    if ext in {".csv", ".xlsx"}:
        duck_info = ingest_spreadsheet_bytes(
            org_id=org.id,
            department_id=department_id,
            filename=filename,
            content=content,
            agent_id=agent_id,
        )
        kf = KnowledgeFile(
            org_id=org.id,
            department_id=department_id,
            agent_id=agent_id,
            filename=filename,
            file_type=ext.lstrip("."),
            file_size_bytes=len(content),
            sha256_hash=file_hash,
            storage_path=str(disk_path),
            status="indexed",
            chunk_count=0,
            duckdb_table=duck_info["table_name"],
            schema_json=duck_info["schema"],
            row_count=duck_info["row_count"],
            uploaded_by=user.id,
        )
        db.add(kf)
        await db.flush()
    else:
        pages = _extract_unstructured_pages(filename, content)
        chunks = _chunk_pages(pages)
        kf = KnowledgeFile(
            org_id=org.id,
            department_id=department_id,
            agent_id=agent_id,
            filename=filename,
            file_type=ext.lstrip(".") or "txt",
            file_size_bytes=len(content),
            sha256_hash=file_hash,
            storage_path=str(disk_path),
            status="indexed",
            chunk_count=len(chunks),
            uploaded_by=user.id,
        )
        db.add(kf)
        await db.flush()
        for ch in chunks:
            db.add(
                KnowledgeChunk(
                    file_id=kf.id,
                    org_id=org.id,
                    department_id=department_id,
                    agent_id=agent_id,
                    chunk_index=ch["chunk_index"],
                    page_number=ch["page_number"],
                    parent_section=ch["parent_section"],
                    content=ch["content"],
                    keywords_json=ch["keywords"],
                    embedding_json=ch["embedding"],
                )
            )

    await record_audit_event(
        db,
        org_id=org.id,
        action="KNOWLEDGE_FILE_INGESTED",
        resource_type="knowledge_file",
        resource_id=kf.id,
        details={
            "filename": kf.filename,
            "department_id": department_id,
            "agent_id": agent_id,
            "sha256": file_hash,
            "duckdb_table": kf.duckdb_table,
            "chunk_count": kf.chunk_count,
        },
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()
    await db.refresh(kf)
    return {"deduplicated": False, "file": kf}


async def hybrid_search(
    db: AsyncSession,
    *,
    org_id: str,
    department_id: str,
    query: str,
    top_k: int = 5,
    allowed_file_ids: list[str] | None = None,
    agent_id: str | None = None,
    unassigned_only: bool = False,
) -> list[dict[str, Any]]:
    stmt = (
        select(KnowledgeChunk, KnowledgeFile.filename)
        .join(KnowledgeFile, KnowledgeChunk.file_id == KnowledgeFile.id)
        .where(
            KnowledgeChunk.org_id == org_id,
        )
    )
    if allowed_file_ids is not None:
        if not allowed_file_ids:
            return []
        stmt = stmt.where(KnowledgeChunk.file_id.in_(allowed_file_ids))
    elif agent_id is not None:
        stmt = stmt.where(KnowledgeChunk.agent_id == agent_id)
    elif unassigned_only:
        stmt = stmt.where(
            KnowledgeChunk.department_id == department_id,
            KnowledgeChunk.agent_id.is_(None),
        )
    else:
        stmt = stmt.where(KnowledgeChunk.department_id == department_id)

    rows = (await db.execute(stmt)).all()
    if not rows:
        return []

    query_tokens = set(tokenize(query))
    query_vec = compute_local_embedding(query)

    scored: list[dict[str, Any]] = []
    for chunk, filename in rows:
        chunk_tokens = set(chunk.keywords_json or tokenize(chunk.content))
        if query_tokens:
            overlap = len(query_tokens & chunk_tokens)
            bm25_like = overlap / math.sqrt(max(len(chunk_tokens), 1))
        else:
            bm25_like = 0.0
        dense_sim = max(0.0, cosine_similarity(query_vec, chunk.embedding_json or []))
        phrase_boost = 0.35 if query.lower() in chunk.content.lower() else 0.0
        total_score = round((0.6 * bm25_like) + (0.4 * dense_sim) + phrase_boost, 4)

        if total_score > 0.05 or len(rows) <= top_k:
            scored.append(
                {
                    "chunk_id": chunk.id,
                    "file_id": chunk.file_id,
                    "filename": filename,
                    "page_number": chunk.page_number,
                    "parent_section": chunk.parent_section,
                    "snippet": chunk.content[:350],
                    "content": chunk.content,
                    "score": total_score,
                }
            )

    scored.sort(key=lambda item: item["score"], reverse=True)
    return scored[:top_k]


async def start_distributed_ingestion(
    db: AsyncSession,
    *,
    org: Organization,
    user: User,
    department_id: str,
    filename: str,
    content: bytes,
    pages_per_batch: int = 2,
    agent_id: str | None = None,
) -> dict[str, Any]:
    ext = Path(filename).suffix.lower()
    if ext in {".csv", ".xlsx"}:
        res = await ingest_uploaded_file(
            db,
            org=org,
            user=user,
            department_id=department_id,
            filename=filename,
            content=content,
            agent_id=agent_id,
        )
        return {**res, "distributed": False, "task_ids": [], "mode": "duckdb_direct"}

    online_workers = list(
        (
            await db.execute(
                select(WorkerNode).where(
                    WorkerNode.org_id == org.id, WorkerNode.status == "online"
                )
            )
        ).scalars().all()
    )
    if not online_workers:
        res = await ingest_uploaded_file(
            db,
            org=org,
            user=user,
            department_id=department_id,
            filename=filename,
            content=content,
            agent_id=agent_id,
        )
        return {**res, "distributed": False, "task_ids": [], "mode": "local_master_fallback"}

    file_hash = sha256_bytes(content)
    dup_stmt = select(KnowledgeFile).where(
        KnowledgeFile.org_id == org.id,
        KnowledgeFile.department_id == department_id,
        KnowledgeFile.sha256_hash == file_hash,
    )
    if agent_id:
        dup_stmt = dup_stmt.where(KnowledgeFile.agent_id == agent_id)
    else:
        dup_stmt = dup_stmt.where(KnowledgeFile.agent_id.is_(None))
    existing = (await db.execute(dup_stmt)).scalar_one_or_none()
    if existing is not None:
        return {"deduplicated": True, "file": existing, "distributed": False, "task_ids": [], "mode": "deduplicated"}

    target_dir = (
        settings.resolved_uploads_dir / org.id / "agents" / agent_id
        if agent_id
        else settings.resolved_uploads_dir / org.id / department_id
    )
    target_dir.mkdir(parents=True, exist_ok=True)
    safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "_", Path(filename).name)
    disk_path = target_dir / f"{file_hash[:12]}_{safe_name}"
    disk_path.write_bytes(content)

    kf = KnowledgeFile(
        org_id=org.id,
        department_id=department_id,
        agent_id=agent_id,
        filename=filename,
        file_type=ext.lstrip(".") or "txt",
        file_size_bytes=len(content),
        sha256_hash=file_hash,
        storage_path=str(disk_path),
        status="processing",
        chunk_count=0,
        uploaded_by=user.id,
    )
    db.add(kf)
    await db.flush()

    encoded = base64.b64encode(content).decode("ascii")
    task_ids: list[str] = []

    if ext == ".pdf":
        total_pages = max(len(PdfReader(io.BytesIO(content)).pages), 1)
        step = max(1, pages_per_batch)
        for p_start in range(1, total_pages + 1, step):
            p_end = min(total_pages, p_start + step - 1)
            task = DistributedTask(
                org_id=org.id,
                task_type="OCR_EXTRACT",
                priority=8,
                min_ram_gb=0.25,
                requires_ollama=False,
                payload_json={
                    "knowledge_file_id": kf.id,
                    "filename": filename,
                    "page_start": p_start,
                    "page_end": p_end,
                    "file_b64": encoded,
                },
                status="queued",
            )
            db.add(task)
            await db.flush()
            task_ids.append(task.id)
    else:
        task = DistributedTask(
            org_id=org.id,
            task_type="OCR_EXTRACT",
            priority=8,
            min_ram_gb=0.25,
            requires_ollama=False,
            payload_json={
                "knowledge_file_id": kf.id,
                "filename": filename,
                "page_start": 1,
                "page_end": 1,
                "file_b64": encoded,
            },
            status="queued",
        )
        db.add(task)
        await db.flush()
        task_ids.append(task.id)

    await record_audit_event(
        db,
        org_id=org.id,
        action="DISTRIBUTED_INGESTION_DISPATCHED",
        resource_type="knowledge_file",
        resource_id=kf.id,
        details={"filename": filename, "task_count": len(task_ids), "task_ids": task_ids},
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()
    await db.refresh(kf)
    return {
        "deduplicated": False,
        "file": kf,
        "distributed": True,
        "task_ids": task_ids,
        "mode": "lan_distributed",
    }


async def check_and_assemble_distributed_file(
    db: AsyncSession,
    *,
    org_id: str,
    file_id: str,
) -> dict[str, Any]:
    await reclaim_expired_leases(db, org_id)

    kf = (
        await db.execute(
            select(KnowledgeFile).where(
                KnowledgeFile.id == file_id, KnowledgeFile.org_id == org_id
            )
        )
    ).scalar_one_or_none()
    if kf is None:
        raise HTTPException(status_code=404, detail="Knowledge file not found")

    all_ocr_tasks = list(
        (
            await db.execute(
                select(DistributedTask).where(
                    DistributedTask.org_id == org_id,
                    DistributedTask.task_type == "OCR_EXTRACT",
                )
            )
        ).scalars().all()
    )
    tasks = [
        t for t in all_ocr_tasks
        if (t.payload_json or {}).get("knowledge_file_id") == file_id
    ]

    completed = [t for t in tasks if t.status == "completed"]
    failed = [t for t in tasks if t.status == "failed"]
    pending = [t for t in tasks if t.status in {"queued", "leased"}]

    if kf.status == "processing" and tasks and len(completed) == len(tasks):
        pages: list[dict[str, Any]] = []
        for t in completed:
            for p in (t.result_json or {}).get("pages", []):
                text = str(p.get("text", "")).strip()
                if text:
                    p_num = int(p.get("page", 1))
                    pages.append(
                        {"page_number": p_num, "section": f"Page {p_num}", "text": text}
                    )
        pages.sort(key=lambda item: item["page_number"])
        if not pages:
            pages = [{"page_number": 1, "section": "Page 1", "text": f"[Empty document: {kf.filename}]"}]

        chunks = _chunk_pages(pages)
        for ch in chunks:
            db.add(
                KnowledgeChunk(
                    file_id=kf.id,
                    org_id=org_id,
                    department_id=kf.department_id,
                    agent_id=kf.agent_id,
                    chunk_index=ch["chunk_index"],
                    page_number=ch["page_number"],
                    parent_section=ch["parent_section"],
                    content=ch["content"],
                    keywords_json=ch["keywords"],
                    embedding_json=ch["embedding"],
                )
            )
        kf.chunk_count = len(chunks)
        kf.status = "indexed"
        worker_ids = sorted({t.assigned_worker_id for t in completed if t.assigned_worker_id})
        await record_audit_event(
            db,
            org_id=org_id,
            action="DISTRIBUTED_INGESTION_ASSEMBLED",
            resource_type="knowledge_file",
            resource_id=kf.id,
            details={
                "filename": kf.filename,
                "chunk_count": len(chunks),
                "worker_ids": worker_ids,
            },
        )
        await db.commit()
        await db.refresh(kf)

    return {
        "file_id": kf.id,
        "filename": kf.filename,
        "status": kf.status,
        "chunk_count": kf.chunk_count,
        "total_tasks": len(tasks),
        "completed_tasks": len(completed),
        "failed_tasks": len(failed),
        "pending_tasks": len(pending),
        "worker_ids_used": sorted({t.assigned_worker_id for t in completed if t.assigned_worker_id}),
    }

