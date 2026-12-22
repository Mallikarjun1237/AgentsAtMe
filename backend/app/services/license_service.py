from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AgentDefinition, KnowledgeFile, Organization, OrganizationLicense, User, WorkerNode
from app.security import sign_license_payload, verify_license_signature
from app.services.audit_service import record_audit_event


TIER_CATALOG: dict[str, dict[str, Any]] = {
    "starter_pilot": {
        "name": "Starter Pilot",
        "max_lan_nodes": 3,
        "max_active_agents": 5,
        "max_storage_mb": 2048,
        "allow_ml_nodes": True,
        "allow_airgap_cert": False,
        "audit_retention_days": 90,
        "description": "Single Master + up to 3 LAN Worker nodes for SME pilot evaluation.",
    },
    "business_cluster": {
        "name": "Business Cluster",
        "max_lan_nodes": 12,
        "max_active_agents": 30,
        "max_storage_mb": 25600,
        "allow_ml_nodes": True,
        "allow_airgap_cert": True,
        "audit_retention_days": 365,
        "description": "Office cluster pooling up to 12 LAN workstations with RBAC & IT gates.",
    },
    "enterprise_sovereign": {
        "name": "Enterprise Sovereign (Air-Gapped)",
        "max_lan_nodes": 100,
        "max_active_agents": 500,
        "max_storage_mb": 512000,
        "allow_ml_nodes": True,
        "allow_airgap_cert": True,
        "audit_retention_days": 2555,
        "description": "Multi-department air-gapped cluster with 7-year compliance audit retention.",
    },
}


async def ensure_default_pilot_license(db: AsyncSession, org: Organization) -> OrganizationLicense:
    res = await db.execute(
        select(OrganizationLicense).where(OrganizationLicense.org_id == org.id)
    )
    existing = res.scalar_one_or_none()
    if existing:
        return existing

    preset = TIER_CATALOG["starter_pilot"]
    lic = OrganizationLicense(
        org_id=org.id,
        tier="starter_pilot",
        license_key_id=f"PILOT-{org.id[:8].upper()}",
        max_lan_nodes=preset["max_lan_nodes"],
        max_active_agents=preset["max_active_agents"],
        max_storage_mb=preset["max_storage_mb"],
        allow_ml_nodes=preset["allow_ml_nodes"],
        allow_airgap_cert=preset["allow_airgap_cert"],
        audit_retention_days=preset["audit_retention_days"],
        issued_to=org.legal_name,
        expires_at=datetime.now(timezone.utc) + timedelta(days=30),
        signature_valid=True,
        raw_license_json={"mode": "default_pilot"},
    )
    db.add(lic)
    await db.flush()
    return lic


def build_signed_offline_license(
    *,
    org: Organization,
    tier: str,
    days_valid: int = 365,
) -> dict[str, Any]:
    if tier not in TIER_CATALOG:
        raise HTTPException(status_code=400, detail=f"Unknown tier: {tier}")
    preset = TIER_CATALOG[tier]
    payload = {
        "license_key_id": f"LIC-{tier[:3].upper()}-{uuid.uuid4().hex[:8].upper()}",
        "org_id": org.id,
        "issued_to": org.legal_name,
        "tier": tier,
        "max_lan_nodes": preset["max_lan_nodes"],
        "max_active_agents": preset["max_active_agents"],
        "max_storage_mb": preset["max_storage_mb"],
        "allow_ml_nodes": preset["allow_ml_nodes"],
        "allow_airgap_cert": preset["allow_airgap_cert"],
        "audit_retention_days": preset["audit_retention_days"],
        "issued_at": datetime.now(timezone.utc).isoformat(),
        "expires_at": (datetime.now(timezone.utc) + timedelta(days=days_valid)).isoformat(),
    }
    signature_b64 = sign_license_payload(payload)
    return {"license_payload": payload, "signature_b64": signature_b64}


async def activate_signed_license(
    db: AsyncSession,
    *,
    org: Organization,
    user: User,
    license_payload: dict[str, Any],
    signature_b64: str,
) -> OrganizationLicense:
    if not verify_license_signature(license_payload, signature_b64):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid Ed25519 offline license signature",
        )
    if license_payload.get("org_id") != org.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="License key belongs to a different organization ID",
        )
    expires_at = datetime.fromisoformat(str(license_payload["expires_at"]))
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at <= datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="License key is expired")

    tier = str(license_payload.get("tier", "starter_pilot"))
    if tier not in TIER_CATALOG:
        raise HTTPException(status_code=400, detail=f"Unsupported tier '{tier}'")

    res = await db.execute(
        select(OrganizationLicense).where(OrganizationLicense.org_id == org.id)
    )
    lic = res.scalar_one_or_none()
    if lic is None:
        lic = OrganizationLicense(org_id=org.id, expires_at=expires_at)
        db.add(lic)

    lic.tier = tier
    lic.license_key_id = str(license_payload["license_key_id"])
    lic.max_lan_nodes = int(license_payload["max_lan_nodes"])
    lic.max_active_agents = int(license_payload["max_active_agents"])
    lic.max_storage_mb = int(license_payload["max_storage_mb"])
    lic.allow_ml_nodes = bool(license_payload["allow_ml_nodes"])
    lic.allow_airgap_cert = bool(license_payload["allow_airgap_cert"])
    lic.audit_retention_days = int(license_payload["audit_retention_days"])
    lic.issued_to = str(license_payload.get("issued_to", org.legal_name))
    lic.expires_at = expires_at
    lic.signature_valid = True
    lic.raw_license_json = {"license_payload": license_payload, "signature_b64": signature_b64}
    lic.activated_at = datetime.now(timezone.utc)

    await record_audit_event(
        db,
        org_id=org.id,
        action="LICENSE_ACTIVATED",
        resource_type="organization_license",
        resource_id=lic.license_key_id,
        details={"tier": lic.tier, "max_lan_nodes": lic.max_lan_nodes},
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()
    await db.refresh(lic)
    return lic


async def get_license_usage(db: AsyncSession, org: Organization) -> dict[str, Any]:
    lic = await ensure_default_pilot_license(db, org)
    node_count = (
        await db.execute(select(func.count(WorkerNode.id)).where(WorkerNode.org_id == org.id))
    ).scalar_one()
    agent_count = (
        await db.execute(select(func.count(AgentDefinition.id)).where(AgentDefinition.org_id == org.id))
    ).scalar_one()
    storage_bytes = (
        await db.execute(
            select(func.coalesce(func.sum(KnowledgeFile.file_size_bytes), 0)).where(
                KnowledgeFile.org_id == org.id
            )
        )
    ).scalar_one()
    storage_mb = round(float(storage_bytes) / (1024 * 1024), 2)

    return {
        "tier": lic.tier,
        "tier_name": TIER_CATALOG.get(lic.tier, {}).get("name", lic.tier),
        "license_key_id": lic.license_key_id,
        "signature_valid": lic.signature_valid,
        "expires_at": lic.expires_at,
        "limits": {
            "max_lan_nodes": lic.max_lan_nodes,
            "max_active_agents": lic.max_active_agents,
            "max_storage_mb": lic.max_storage_mb,
            "allow_ml_nodes": lic.allow_ml_nodes,
            "allow_airgap_cert": lic.allow_airgap_cert,
            "audit_retention_days": lic.audit_retention_days,
        },
        "usage": {
            "lan_nodes": int(node_count),
            "agents": int(agent_count),
            "storage_mb": storage_mb,
        },
        "catalog": TIER_CATALOG,
    }


async def enforce_node_quota(db: AsyncSession, org: Organization, incoming_node_name: str) -> None:
    lic = await ensure_default_pilot_license(db, org)
    existing = (
        await db.execute(
            select(WorkerNode).where(
                WorkerNode.org_id == org.id, WorkerNode.node_name == incoming_node_name
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        return  # re-registering existing worker node does not consume a new slot
    current = (
        await db.execute(select(func.count(WorkerNode.id)).where(WorkerNode.org_id == org.id))
    ).scalar_one()
    if int(current) >= lic.max_lan_nodes:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"LAN worker node quota reached ({current}/{lic.max_lan_nodes}) for tier '{lic.tier}'.",
        )


async def enforce_agent_quota(db: AsyncSession, org: Organization) -> None:
    lic = await ensure_default_pilot_license(db, org)
    current = (
        await db.execute(
            select(func.count(AgentDefinition.id)).where(AgentDefinition.org_id == org.id)
        )
    ).scalar_one()
    if int(current) >= lic.max_active_agents:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Agent quota reached ({current}/{lic.max_active_agents}) for tier '{lic.tier}'.",
        )
