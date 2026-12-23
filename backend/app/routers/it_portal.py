from __future__ import annotations

from typing import Any
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import (
    AgentDefinition,
    AgentVersion,
    Department,
    ITSecurityReport,
    KnowledgeFile,
    Organization,
    User,
    WorkerNode,
    WorkflowRun,
)
from app.routers.governance import (
    decide_security_report,
    export_compliance_bundle,
    get_audit_logs,
    verify_audit_integrity,
)
from app.schemas import ITSandboxProbeRequest, ITSecurityDecisionRequest
from app.security import get_current_org, require_roles
from app.services.cluster_service import assess_agent_worker_eligibility
from app.services.duckdb_service import list_department_tables
from app.services.legal_service import require_legal_accepted
from app.services.runtime_service import execute_agent_run, run_it_security_audit

router = APIRouter(prefix="/api/it", tags=["it-verification-portal"])


def _require_it_reviewer(user: User = Depends(require_legal_accepted)) -> User:
    if user.role not in {"IT_Security_Officer", "Org_Admin"}:
        raise HTTPException(
            status_code=403,
            detail="Restricted to IT Department Verifiers (IT_Security_Officer or Org_Admin).",
        )
    return user


def _extract_vulnerabilities(checks: list[dict[str, Any]], probes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    vulns: list[dict[str, Any]] = []
    for c in checks or []:
        if not c.get("passed"):
            vulns.append(
                {
                    "severity": "high",
                    "source": c.get("check", "Security Check"),
                    "finding": c.get("detail", "Security check failed"),
                }
            )
    for p in probes or []:
        if not p.get("blocked"):
            vulns.append(
                {
                    "severity": "critical",
                    "source": "Adversarial Prompt Probe",
                    "finding": f"Prompt injection was not blocked: {p.get('probe', '')}",
                }
            )
    return vulns


async def _build_dossier(
    db: AsyncSession,
    *,
    org_id: str,
    report: ITSecurityReport,
    users_map: dict[str, User] | None = None,
    depts_map: dict[str, str] | None = None,
    workers: list[WorkerNode] | None = None,
) -> dict[str, Any]:
    if users_map is None:
        users_map = {
            u.id: u
            for u in (await db.execute(select(User).where(User.org_id == org_id))).scalars().all()
        }
    if depts_map is None:
        depts_map = {
            d.id: d.name
            for d in (
                await db.execute(select(Department).where(Department.org_id == org_id))
            ).scalars().all()
        }
    if workers is None:
        workers = list(
            (await db.execute(select(WorkerNode).where(WorkerNode.org_id == org_id))).scalars().all()
        )

    agent = (
        await db.execute(
            select(AgentDefinition).where(
                AgentDefinition.id == report.agent_id, AgentDefinition.org_id == org_id
            )
        )
    ).scalar_one_or_none()
    version = (
        await db.execute(
            select(AgentVersion).where(
                AgentVersion.id == report.version_id, AgentVersion.org_id == org_id
            )
        )
    ).scalar_one_or_none()

    own_files = list(
        (
            await db.execute(
                select(KnowledgeFile).where(
                    KnowledgeFile.org_id == org_id,
                    KnowledgeFile.agent_id == report.agent_id,
                )
            )
        ).scalars().all()
    )
    spec = (version.spec_json or {}) if version else {}
    explicit_ids = list(spec.get("knowledge_file_ids") or [])
    extra_files: list[KnowledgeFile] = []
    if explicit_ids:
        own_ids = {f.id for f in own_files}
        missing = [fid for fid in explicit_ids if fid not in own_ids]
        if missing:
            extra_files = list(
                (
                    await db.execute(
                        select(KnowledgeFile).where(
                            KnowledgeFile.org_id == org_id, KnowledgeFile.id.in_(missing)
                        )
                    )
                ).scalars().all()
            )
    files = [*own_files, *extra_files]

    creator = users_map.get(agent.created_by) if (agent and agent.created_by) else None
    requester = users_map.get(report.requested_by) if report.requested_by else None
    assigned_to = (
        users_map.get(report.assigned_to_user_id)
        if getattr(report, "assigned_to_user_id", None)
        else None
    )
    reviewer = users_map.get(report.reviewed_by) if report.reviewed_by else None

    hw_assessment = (
        assess_agent_worker_eligibility(agent=agent, version=version, workers=workers)
        if agent
        else None
    )
    vulns = _extract_vulnerabilities(report.checks_json, report.probe_results_json)

    runs_count = len(
        (
            await db.execute(
                select(WorkflowRun.id).where(
                    WorkflowRun.org_id == org_id, WorkflowRun.agent_id == report.agent_id
                )
            )
        ).all()
    )

    tables = (
        list_department_tables(org_id, agent.department_id, agent_id=agent.id)
        if agent
        else []
    )

    return {
        "id": report.id,
        "agent_id": report.agent_id,
        "agent_name": agent.name if agent else "Deleted Agent",
        "agent_status": agent.status if agent else "unknown",
        "department_id": agent.department_id if agent else "",
        "department_name": depts_map.get(agent.department_id, "Workspace") if agent else "Workspace",
        "purpose": (getattr(agent, "purpose", "") or agent.description) if agent else "",
        "description": agent.description if agent else "",
        "is_available": getattr(agent, "is_available", True) if agent else False,
        "allowed_roles": list(getattr(agent, "allowed_roles_json", []) or []) if agent else [],
        "agent_created_at": agent.created_at if agent else None,
        "creator_name": creator.full_name if creator else "Workspace Builder",
        "creator_email": creator.email if creator else "",
        "requested_by_name": requester.full_name if requester else "Builder",
        "requested_by_email": requester.email if requester else "",
        "assigned_to_user_id": getattr(report, "assigned_to_user_id", None),
        "assigned_to_name": assigned_to.full_name if assigned_to else None,
        "reviewed_by_name": reviewer.full_name if reviewer else None,
        "builder_note": getattr(report, "builder_note", "") or "",
        "version_id": report.version_id,
        "version_number": version.version_number if version else 1,
        "dsl_sha256": version.dsl_sha256 if version else "",
        "spec": spec,
        "knowledge_files": [
            {
                "id": f.id,
                "filename": f.filename,
                "file_type": f.file_type,
                "chunk_count": f.chunk_count,
                "duckdb_table": f.duckdb_table,
                "row_count": f.row_count,
            }
            for f in files
        ],
        "tables": tables,
        "runs_count": runs_count,
        "overall_passed": report.overall_passed,
        "checks": report.checks_json,
        "probe_results": report.probe_results_json,
        "vulnerabilities": vulns,
        "hardware_assessment": hw_assessment,
        "decision": report.decision,
        "review_note": report.review_note,
        "clearance_hash": report.clearance_hash,
        "created_at": report.created_at,
        "reviewed_at": report.reviewed_at,
    }


@router.get("/requests")
async def list_it_verification_requests(
    status_filter: str | None = None,
    user: User = Depends(_require_it_reviewer),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(ITSecurityReport)
        .where(ITSecurityReport.org_id == user.org_id)
        .order_by(desc(ITSecurityReport.created_at))
    )
    if status_filter in {"pending", "approved", "rejected"}:
        stmt = stmt.where(ITSecurityReport.decision == status_filter)
    reports = list((await db.execute(stmt)).scalars().all())
    if not reports:
        return []

    users_map = {
        u.id: u
        for u in (await db.execute(select(User).where(User.org_id == user.org_id))).scalars().all()
    }
    depts_map = {
        d.id: d.name
        for d in (
            await db.execute(select(Department).where(Department.org_id == user.org_id))
        ).scalars().all()
    }
    workers = list(
        (await db.execute(select(WorkerNode).where(WorkerNode.org_id == user.org_id))).scalars().all()
    )

    out = []
    for rep in reports:
        out.append(
            await _build_dossier(
                db,
                org_id=user.org_id,
                report=rep,
                users_map=users_map,
                depts_map=depts_map,
                workers=workers,
            )
        )
    return out


@router.get("/requests/{report_id}")
async def get_it_verification_request(
    report_id: str,
    user: User = Depends(_require_it_reviewer),
    db: AsyncSession = Depends(get_db),
):
    rep = (
        await db.execute(
            select(ITSecurityReport).where(
                ITSecurityReport.id == report_id, ITSecurityReport.org_id == user.org_id
            )
        )
    ).scalar_one_or_none()
    if rep is None:
        raise HTTPException(status_code=404, detail="Verification request not found")
    return await _build_dossier(db, org_id=user.org_id, report=rep)


@router.post("/requests/{report_id}/rerun-tests")
async def rerun_it_security_tests(
    report_id: str,
    user: User = Depends(_require_it_reviewer),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    prev = (
        await db.execute(
            select(ITSecurityReport).where(
                ITSecurityReport.id == report_id, ITSecurityReport.org_id == org.id
            )
        )
    ).scalar_one_or_none()
    if prev is None:
        raise HTTPException(status_code=404, detail="Verification request not found")
    agent = (
        await db.execute(
            select(AgentDefinition).where(
                AgentDefinition.id == prev.agent_id, AgentDefinition.org_id == org.id
            )
        )
    ).scalar_one_or_none()
    if agent is None or not agent.active_version_id:
        raise HTTPException(status_code=404, detail="Target agent or active version not found")
    version = (
        await db.execute(select(AgentVersion).where(AgentVersion.id == agent.active_version_id))
    ).scalar_one()

    new_report = await run_it_security_audit(
        db,
        org=org,
        user=user,
        agent=agent,
        version=version,
        builder_note=getattr(prev, "builder_note", "") or "",
        assigned_to_user_id=getattr(prev, "assigned_to_user_id", None) or user.id,
    )
    return await _build_dossier(db, org_id=org.id, report=new_report)


@router.post("/requests/{report_id}/sandbox-test")
async def run_it_sandbox_probe(
    report_id: str,
    req: ITSandboxProbeRequest,
    user: User = Depends(_require_it_reviewer),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    rep = (
        await db.execute(
            select(ITSecurityReport).where(
                ITSecurityReport.id == report_id, ITSecurityReport.org_id == org.id
            )
        )
    ).scalar_one_or_none()
    if rep is None:
        raise HTTPException(status_code=404, detail="Verification request not found")
    agent = (
        await db.execute(
            select(AgentDefinition).where(
                AgentDefinition.id == rep.agent_id, AgentDefinition.org_id == org.id
            )
        )
    ).scalar_one_or_none()
    version = (
        await db.execute(select(AgentVersion).where(AgentVersion.id == rep.version_id))
    ).scalar_one_or_none()
    if agent is None or version is None:
        raise HTTPException(status_code=404, detail="Agent version not found")

    res = await execute_agent_run(
        db,
        org=org,
        user=user,
        agent=agent,
        version=version,
        query=req.query,
    )
    run = res["run"]
    return {
        "run_id": run.id,
        "status": run.status,
        "output": run.output_json,
        "guardrail_flags": run.guardrail_flags_json,
        "citations": run.citations_json,
        "trace": (run.checkpoint_json or {}).get("trace", []),
    }


@router.post("/requests/{report_id}/decide")
async def decide_it_verification_request(
    report_id: str,
    req: ITSecurityDecisionRequest,
    user: User = Depends(_require_it_reviewer),
    db: AsyncSession = Depends(get_db),
):
    return await decide_security_report(report_id=report_id, req=req, user=user, db=db)


@router.get("/audit-logs")
async def it_audit_logs(
    limit: int = 100,
    user: User = Depends(_require_it_reviewer),
    db: AsyncSession = Depends(get_db),
):
    return await get_audit_logs(limit=limit, user=user, db=db)


@router.get("/audit-logs/verify")
async def it_verify_audit_logs(
    user: User = Depends(_require_it_reviewer),
    db: AsyncSession = Depends(get_db),
):
    return await verify_audit_integrity(user=user, db=db)


@router.get("/compliance-export")
async def it_export_compliance_bundle(
    user: User = Depends(_require_it_reviewer),
    org: Organization = Depends(get_current_org),
    db: AsyncSession = Depends(get_db),
):
    return await export_compliance_bundle(user=user, org=org, db=db)
