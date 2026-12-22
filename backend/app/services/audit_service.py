from __future__ import annotations

from typing import Any
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AuditEvent
from app.security import canonical_json, sha256_text


def _compute_event_hash(
    seq_num: int,
    prev_hash: str,
    action: str,
    resource_type: str,
    resource_id: str,
    details_json: dict[str, Any],
) -> str:
    payload = f"{seq_num}|{prev_hash}|{action}|{resource_type}|{resource_id}|{canonical_json(details_json)}"
    return sha256_text(payload)


async def record_audit_event(
    db: AsyncSession,
    *,
    org_id: str,
    action: str,
    resource_type: str,
    resource_id: str = "",
    details: dict[str, Any] | None = None,
    actor_user_id: str | None = None,
    actor_email: str = "system",
) -> AuditEvent:
    res = await db.execute(
        select(AuditEvent)
        .where(AuditEvent.org_id == org_id)
        .order_by(desc(AuditEvent.seq_num))
        .limit(1)
    )
    last = res.scalar_one_or_none()
    seq_num = (last.seq_num + 1) if last else 1
    prev_hash = last.event_hash if last else "GENESIS"
    clean_details = details or {}
    clean_resource_id = str(resource_id or "")
    event_hash = _compute_event_hash(
        seq_num, prev_hash, action, resource_type, clean_resource_id, clean_details
    )
    evt = AuditEvent(
        seq_num=seq_num,
        org_id=org_id,
        actor_user_id=actor_user_id,
        actor_email=actor_email,
        action=action,
        resource_type=resource_type,
        resource_id=clean_resource_id,
        details_json=clean_details,
        prev_hash=prev_hash,
        event_hash=event_hash,
    )
    db.add(evt)
    await db.flush()
    return evt


async def verify_audit_chain(db: AsyncSession, org_id: str) -> dict[str, Any]:
    res = await db.execute(
        select(AuditEvent)
        .where(AuditEvent.org_id == org_id)
        .order_by(AuditEvent.seq_num.asc())
    )
    events = list(res.scalars().all())
    expected_prev = "GENESIS"
    for idx, evt in enumerate(events, start=1):
        if evt.seq_num != idx or evt.prev_hash != expected_prev:
            return {
                "valid": False,
                "total_events": len(events),
                "broken_seq": evt.seq_num,
                "reason": "Chain linkage mismatch",
            }
        expected_hash = _compute_event_hash(
            evt.seq_num,
            evt.prev_hash,
            evt.action,
            evt.resource_type,
            evt.resource_id,
            evt.details_json or {},
        )
        if evt.event_hash != expected_hash:
            return {
                "valid": False,
                "total_events": len(events),
                "broken_seq": evt.seq_num,
                "reason": "Event payload hash mismatch (possible tampering)",
            }
        expected_prev = evt.event_hash
    return {
        "valid": True,
        "total_events": len(events),
        "broken_seq": None,
        "head_hash": expected_prev,
    }
