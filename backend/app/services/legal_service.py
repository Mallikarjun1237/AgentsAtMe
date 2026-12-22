from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any

from fastapi import Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.db import get_db
from app.models import LegalAcceptance, Organization, User
from app.security import canonical_json, get_current_user, sha256_text
from app.services.audit_service import record_audit_event


LEGAL_FILES = [
    ("01_terms_of_service.md", "Master Terms of Service & Software License"),
    ("02_data_sovereignty_and_privacy.md", "Local Data Sovereignty & Privacy Policy"),
    ("03_acceptable_use_and_agent_guardrails.md", "Acceptable Use & Agent Guardrails Policy"),
    ("04_enterprise_accountability_dpa.md", "On-Premise Accountability & Data Processing Addendum"),
]


def load_legal_documents() -> list[dict[str, Any]]:
    docs: list[dict[str, Any]] = []
    legal_dir = settings.resolved_legal_dir
    for filename, fallback_title in LEGAL_FILES:
        file_path = legal_dir / filename
        if not file_path.exists():
            raise RuntimeError(f"Missing required legal document: {file_path}")
        content = file_path.read_text(encoding="utf-8")
        doc_id_match = re.search(r"\*\*Document ID:\*\*\s*`([^`]+)`", content)
        title_match = re.search(r"^#\s+(.+)$", content, re.MULTILINE)
        doc_id = doc_id_match.group(1) if doc_id_match else filename.upper()
        title = title_match.group(1).strip() if title_match else fallback_title
        docs.append(
            {
                "document_id": doc_id,
                "filename": filename,
                "title": title,
                "version": doc_id,
                "sha256": sha256_text(content),
                "content_markdown": content,
            }
        )
    return docs


async def get_org_legal_status(db: AsyncSession, org_id: str) -> dict[str, Any]:
    docs = load_legal_documents()
    res = await db.execute(
        select(LegalAcceptance).where(LegalAcceptance.org_id == org_id)
    )
    acceptances = list(res.scalars().all())
    accepted_by_key = {(a.document_id, a.document_sha256): a for a in acceptances}

    enriched = []
    missing_ids = []
    latest_receipt = None
    for doc in docs:
        match = accepted_by_key.get((doc["document_id"], doc["sha256"]))
        if match:
            enriched.append({**doc, "accepted": True, "accepted_at": match.accepted_at})
            latest_receipt = match.certificate_json
        else:
            enriched.append({**doc, "accepted": False, "accepted_at": None})
            missing_ids.append(doc["document_id"])

    return {
        "all_accepted": len(missing_ids) == 0,
        "missing_document_ids": missing_ids,
        "documents": enriched,
        "latest_certificate": latest_receipt,
    }


async def accept_legal_documents(
    db: AsyncSession,
    *,
    org: Organization,
    user: User,
    accepted_document_ids: list[str],
    signer_confirmation_name: str,
    acknowledged_platform_only_liability: bool,
    ip_address: str,
) -> dict[str, Any]:
    if not acknowledged_platform_only_liability:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You must acknowledge that the organization builds and operates its own agents.",
        )

    docs = load_legal_documents()
    required_ids = {d["document_id"] for d in docs}
    provided_ids = set(accepted_document_ids)
    missing = sorted(required_ids - provided_ids)
    if missing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"All legal agreements must be accepted. Missing: {', '.join(missing)}",
        )

    accepted_at = datetime.now(timezone.utc)
    receipt_id = f"CERT-{org.id[:8].upper()}-{int(accepted_at.timestamp())}"
    certificate_payload = {
        "receipt_id": receipt_id,
        "platform": "SovereignForge",
        "organization_id": org.id,
        "organization_legal_name": org.legal_name,
        "registration_number": org.registration_number,
        "deployment_mode": org.deployment_mode,
        "accepted_by_user_id": user.id,
        "accepted_by_email": user.email,
        "signer_confirmation_name": signer_confirmation_name,
        "accepted_at": accepted_at.isoformat(),
        "ip_address": ip_address,
        "platform_only_liability_acknowledged": True,
        "documents": [
            {
                "document_id": d["document_id"],
                "title": d["title"],
                "sha256": d["sha256"],
            }
            for d in docs
        ],
    }
    receipt_sha256 = sha256_text(canonical_json(certificate_payload))
    full_certificate = {**certificate_payload, "receipt_sha256": receipt_sha256}

    for d in docs:
        db.add(
            LegalAcceptance(
                org_id=org.id,
                user_id=user.id,
                document_id=d["document_id"],
                document_version=d["version"],
                document_sha256=d["sha256"],
                receipt_id=receipt_id,
                receipt_sha256=receipt_sha256,
                ip_address=ip_address,
                certificate_json=full_certificate,
                accepted_at=accepted_at,
            )
        )

    await record_audit_event(
        db,
        org_id=org.id,
        action="LEGAL_BUNDLE_ACCEPTED",
        resource_type="legal_certificate",
        resource_id=receipt_id,
        details={
            "receipt_sha256": receipt_sha256,
            "signer": signer_confirmation_name,
            "document_ids": sorted(required_ids),
        },
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()
    return full_certificate


async def require_legal_accepted(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> User:
    status_info = await get_org_legal_status(db, user.org_id)
    if not status_info["all_accepted"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "LEGAL_ACCEPTANCE_REQUIRED",
                "message": "Organization must review and accept the required platform legal agreements first.",
                "missing_document_ids": status_info["missing_document_ids"],
            },
        )
    return user
