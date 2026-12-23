from __future__ import annotations

import re
from typing import Any

from fastapi import HTTPException
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AgentDefinition, AgentDraftSession, AgentVersion, Organization, User
from app.schemas import AgentDSLSpec, CreateOrPublishAgentRequest, SaveDraftRequest
from app.security import canonical_json, sha256_text
from app.services.audit_service import record_audit_event
from app.services.license_service import enforce_agent_quota


STARTER_BLUEPRINTS: list[dict[str, Any]] = [
    {
        "template_id": "invoice_gst_auditor",
        "name": "Invoice & Spreadsheet Reconciler",
        "category": "Finance & Accounting",
        "description": "Starter blueprint for SMEs/CA firms: cross-checks uploaded invoices (PDF) against Excel/CSV ledgers via DuckDB and pauses for manager approval on variances.",
        "default_spec": {
            "model_preference": "qwen3:8b",
            "system_instructions": (
                "Compare invoice claims against ledger tables using exact DuckDB SQL calculations. "
                "Cite every document page and SQL row. Flag discrepancies above 1%."
            ),
            "allowed_tools": ["rag_search", "duckdb_sql", "ml_anomaly", "report_generator"],
            "require_citations": True,
            "enforce_zero_egress": True,
            "require_human_approval": True,
            "nodes": [
                {"id": "n1", "node_type": "trigger_folder_watch", "label": "Watch Invoices Folder", "position": {"x": 60, "y": 140}, "config": {"folder": "incoming_invoices"}},
                {"id": "n2", "node_type": "rag_retriever", "label": "Extract Invoice PDFs", "position": {"x": 280, "y": 80}, "config": {"top_k": 5}},
                {"id": "n3", "node_type": "duckdb_analyst", "label": "Reconcile Ledger SQL", "position": {"x": 280, "y": 220}, "config": {"readonly": True}},
                {"id": "n4", "node_type": "llm_reasoner", "label": "Local Variance Reasoner", "position": {"x": 520, "y": 140}, "config": {"model": "qwen3:8b"}},
                {"id": "n5", "node_type": "approval_gate", "label": "Accountant Approval", "position": {"x": 740, "y": 140}, "config": {"required_role": "Org_Admin"}},
            ],
            "edges": [
                {"id": "e1", "source": "n1", "target": "n2"},
                {"id": "e2", "source": "n1", "target": "n3"},
                {"id": "e3", "source": "n2", "target": "n4"},
                {"id": "e4", "source": "n3", "target": "n4"},
                {"id": "e5", "source": "n4", "target": "n5"},
            ],
        },
    },
    {
        "template_id": "loan_kyc_screener",
        "name": "KYC & Application Document Screener",
        "category": "Banking / NBFC / Credit",
        "description": "Starter blueprint for verifying borrower applications, income sheets, and policy checklists strictly inside local LAN hardware.",
        "default_spec": {
            "model_preference": "qwen3:8b",
            "system_instructions": (
                "Screen applicant KYC documents and policy rules strictly from local knowledge files. "
                "Report missing documents clearly with exact policy citations. Never approve credit autonomously."
            ),
            "allowed_tools": ["rag_search", "duckdb_sql", "report_generator"],
            "require_citations": True,
            "enforce_zero_egress": True,
            "require_human_approval": True,
            "nodes": [
                {"id": "n1", "node_type": "trigger_manual", "label": "Application Submission", "position": {"x": 60, "y": 120}, "config": {}},
                {"id": "n2", "node_type": "rag_retriever", "label": "KYC & Policy Check", "position": {"x": 300, "y": 120}, "config": {"top_k": 5}},
                {"id": "n3", "node_type": "policy_guardrail", "label": "PII & Compliance Gate", "position": {"x": 540, "y": 120}, "config": {}},
                {"id": "n4", "node_type": "approval_gate", "label": "Underwriter Sign-Off", "position": {"x": 760, "y": 120}, "config": {}},
            ],
            "edges": [
                {"id": "e1", "source": "n1", "target": "n2"},
                {"id": "e2", "source": "n2", "target": "n3"},
                {"id": "e3", "source": "n3", "target": "n4"},
            ],
        },
    },
    {
        "template_id": "sop_policy_assistant",
        "name": "Internal SOP & Compliance Assistant",
        "category": "Operations & HR",
        "description": "Grounded Q&A assistant over company policies, contracts, and manuals with strict 'Insufficient Local Evidence' fallback.",
        "default_spec": {
            "model_preference": "gemma4:4b",
            "system_instructions": (
                "Answer employee questions exclusively from departmental SOP manuals and policy PDFs. "
                "Attach exact filenames and page numbers to every claim."
            ),
            "allowed_tools": ["rag_search"],
            "require_citations": True,
            "enforce_zero_egress": True,
            "require_human_approval": False,
            "nodes": [
                {"id": "n1", "node_type": "trigger_manual", "label": "Staff Query", "position": {"x": 80, "y": 120}, "config": {}},
                {"id": "n2", "node_type": "rag_retriever", "label": "Policy Hybrid Search", "position": {"x": 330, "y": 120}, "config": {"top_k": 5}},
                {"id": "n3", "node_type": "llm_reasoner", "label": "Grounded Answer", "position": {"x": 580, "y": 120}, "config": {}},
            ],
            "edges": [
                {"id": "e1", "source": "n1", "target": "n2"},
                {"id": "e2", "source": "n2", "target": "n3"},
            ],
        },
    },
    {
        "template_id": "finance_anomaly_watcher",
        "name": "Ledger Anomaly & Forecasting Watcher",
        "category": "Analytics & Audit",
        "description": "Runs DuckDB exact SQL aggregations plus local statistical anomaly detection on tabular exports.",
        "default_spec": {
            "model_preference": "qwen3:8b",
            "system_instructions": (
                "Analyze uploaded CSV/Excel tables using DuckDB SQL and local anomaly detection. "
                "Highlight statistical outliers with exact row values."
            ),
            "allowed_tools": ["duckdb_sql", "ml_anomaly", "report_generator"],
            "require_citations": True,
            "enforce_zero_egress": True,
            "require_human_approval": False,
            "nodes": [
                {"id": "n1", "node_type": "trigger_cron", "label": "Nightly Ledger Scan", "position": {"x": 80, "y": 120}, "config": {"cron": "0 20 * * *"}},
                {"id": "n2", "node_type": "duckdb_analyst", "label": "Query DuckDB Tables", "position": {"x": 310, "y": 120}, "config": {}},
                {"id": "n3", "node_type": "ml_anomaly_predictor", "label": "Z-Score Anomaly Scan", "position": {"x": 540, "y": 120}, "config": {}},
                {"id": "n4", "node_type": "report_output", "label": "Audit Summary", "position": {"x": 770, "y": 120}, "config": {}},
            ],
            "edges": [
                {"id": "e1", "source": "n1", "target": "n2"},
                {"id": "e2", "source": "n2", "target": "n3"},
                {"id": "e3", "source": "n3", "target": "n4"},
            ],
        },
    },
]


def _slugify(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.strip().lower()).strip("-") or "agent"


def validate_dsl_graph(spec: AgentDSLSpec) -> None:
    if not spec.nodes:
        return
    node_ids = {n.id for n in spec.nodes}
    if len(node_ids) != len(spec.nodes):
        raise HTTPException(status_code=400, detail="Duplicate node IDs detected in workflow graph")
    for edge in spec.edges:
        if edge.source not in node_ids or edge.target not in node_ids:
            raise HTTPException(
                status_code=400,
                detail=f"Edge '{edge.id}' references unknown node ({edge.source} -> {edge.target})",
            )


def _compute_diff_summary(prev_spec: dict[str, Any] | None, new_spec: dict[str, Any]) -> str:
    if not prev_spec:
        nodes = len(new_spec.get("nodes", []))
        return f"Initial version ({nodes} workflow nodes)"
    diffs: list[str] = []
    old_nodes = {n["id"]: n["label"] for n in prev_spec.get("nodes", [])}
    new_nodes = {n["id"]: n["label"] for n in new_spec.get("nodes", [])}
    added = set(new_nodes) - set(old_nodes)
    removed = set(old_nodes) - set(new_nodes)
    if added:
        diffs.append(f"+{len(added)} node(s)")
    if removed:
        diffs.append(f"-{len(removed)} node(s)")
    if prev_spec.get("system_instructions") != new_spec.get("system_instructions"):
        diffs.append("updated instructions")
    if prev_spec.get("model_preference") != new_spec.get("model_preference"):
        diffs.append(f"model -> {new_spec.get('model_preference')}")
    if prev_spec.get("knowledge_file_ids") != new_spec.get("knowledge_file_ids"):
        diffs.append("updated knowledge attachments")
    if prev_spec.get("require_human_approval") != new_spec.get("require_human_approval"):
        diffs.append("toggled approval gate")
    return ", ".join(diffs) if diffs else "Metadata/configuration update"


async def save_draft_session(
    db: AsyncSession,
    *,
    org_id: str,
    user: User,
    req: SaveDraftRequest,
    draft_id: str | None = None,
) -> AgentDraftSession:
    draft = None
    if draft_id:
        draft = (
            await db.execute(
                select(AgentDraftSession).where(
                    AgentDraftSession.id == draft_id,
                    AgentDraftSession.org_id == org_id,
                    AgentDraftSession.user_id == user.id,
                )
            )
        ).scalar_one_or_none()
    if draft is None:
        draft = AgentDraftSession(
            org_id=org_id,
            user_id=user.id,
            agent_id=req.agent_id,
            title=req.title,
            mode=req.mode,
            cursor_stage=req.cursor_stage,
            draft_state_json=req.draft_state,
        )
        db.add(draft)
    else:
        draft.agent_id = req.agent_id
        draft.title = req.title
        draft.mode = req.mode
        draft.cursor_stage = req.cursor_stage
        draft.draft_state_json = req.draft_state
    await db.commit()
    await db.refresh(draft)
    return draft


async def create_or_publish_agent(
    db: AsyncSession,
    *,
    org: Organization,
    user: User,
    req: CreateOrPublishAgentRequest,
    existing_agent_id: str | None = None,
) -> tuple[AgentDefinition, AgentVersion]:
    validate_dsl_graph(req.spec)
    spec_dict = req.spec.model_dump()
    dsl_hash = sha256_text(canonical_json(spec_dict))

    if existing_agent_id:
        agent = (
            await db.execute(
                select(AgentDefinition).where(
                    AgentDefinition.id == existing_agent_id,
                    AgentDefinition.org_id == org.id,
                )
            )
        ).scalar_one_or_none()
        if agent is None:
            raise HTTPException(status_code=404, detail="Agent not found")
        agent.name = req.spec.name
        agent.description = req.spec.description
        agent.department_id = req.spec.department_id
        if req.purpose is not None:
            agent.purpose = req.purpose
        elif not agent.purpose and req.spec.description:
            agent.purpose = req.spec.description
        if req.is_available is not None:
            agent.is_available = req.is_available
        if req.allowed_roles is not None:
            agent.allowed_roles_json = req.allowed_roles
        if req.allowed_department_ids is not None:
            agent.allowed_department_ids_json = req.allowed_department_ids
    else:
        await enforce_agent_quota(db, org)
        agent = AgentDefinition(
            org_id=org.id,
            department_id=req.spec.department_id,
            name=req.spec.name,
            slug=_slugify(req.spec.name),
            description=req.spec.description,
            purpose=req.purpose if req.purpose is not None else req.spec.description,
            is_available=True if req.is_available is None else req.is_available,
            allowed_roles_json=(
                req.allowed_roles
                if req.allowed_roles is not None
                else ["Org_Admin", "Agent_Builder", "Department_Operator", "IT_Security_Officer", "Auditor"]
            ),
            allowed_department_ids_json=req.allowed_department_ids or [],
            template_id=req.template_id,
            created_by=user.id,
            status="draft",
        )
        db.add(agent)
        await db.flush()

    prev_ver = (
        await db.execute(
            select(AgentVersion)
            .where(AgentVersion.agent_id == agent.id)
            .order_by(desc(AgentVersion.version_number))
            .limit(1)
        )
    ).scalar_one_or_none()

    next_ver_num = (prev_ver.version_number + 1) if prev_ver else 1
    diff_summary = _compute_diff_summary(prev_ver.spec_json if prev_ver else None, spec_dict)
    if req.commit_message and req.commit_message != "Initial agent configuration":
        diff_summary = f"{req.commit_message} ({diff_summary})"

    version = AgentVersion(
        agent_id=agent.id,
        org_id=org.id,
        version_number=next_ver_num,
        parent_version_id=prev_ver.id if prev_ver else None,
        spec_json=spec_dict,
        dsl_sha256=dsl_hash,
        diff_summary=diff_summary,
        created_by=user.id,
        it_certified=False,
    )
    db.add(version)
    await db.flush()
    agent.active_version_id = version.id
    agent.status = "draft"

    await record_audit_event(
        db,
        org_id=org.id,
        action="AGENT_VERSION_SAVED",
        resource_type="agent_version",
        resource_id=version.id,
        details={
            "agent_id": agent.id,
            "agent_name": agent.name,
            "version_number": next_ver_num,
            "dsl_sha256": dsl_hash,
            "diff_summary": diff_summary,
        },
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()
    await db.refresh(agent)
    await db.refresh(version)
    return agent, version


async def rollback_agent_to_version(
    db: AsyncSession,
    *,
    org: Organization,
    user: User,
    agent_id: str,
    target_version_number: int,
    reason: str,
) -> tuple[AgentDefinition, AgentVersion]:
    agent = (
        await db.execute(
            select(AgentDefinition).where(
                AgentDefinition.id == agent_id, AgentDefinition.org_id == org.id
            )
        )
    ).scalar_one_or_none()
    if agent is None:
        raise HTTPException(status_code=404, detail="Agent not found")

    target = (
        await db.execute(
            select(AgentVersion).where(
                AgentVersion.agent_id == agent.id,
                AgentVersion.version_number == target_version_number,
            )
        )
    ).scalar_one_or_none()
    if target is None:
        raise HTTPException(status_code=404, detail=f"Version v{target_version_number} not found")

    latest = (
        await db.execute(
            select(AgentVersion)
            .where(AgentVersion.agent_id == agent.id)
            .order_by(desc(AgentVersion.version_number))
            .limit(1)
        )
    ).scalar_one()

    restored_ver = AgentVersion(
        agent_id=agent.id,
        org_id=org.id,
        version_number=latest.version_number + 1,
        parent_version_id=target.id,
        spec_json=target.spec_json,
        dsl_sha256=target.dsl_sha256,
        diff_summary=f"Time-travel rollback to v{target_version_number}: {reason}",
        created_by=user.id,
        it_certified=False,
    )
    db.add(restored_ver)
    await db.flush()
    agent.active_version_id = restored_ver.id
    agent.name = target.spec_json.get("name", agent.name)
    agent.description = target.spec_json.get("description", agent.description)
    agent.status = "draft"

    await record_audit_event(
        db,
        org_id=org.id,
        action="AGENT_TIME_TRAVEL_ROLLBACK",
        resource_type="agent_version",
        resource_id=restored_ver.id,
        details={
            "agent_id": agent.id,
            "restored_from_version": target_version_number,
            "new_version_number": restored_ver.version_number,
            "reason": reason,
        },
        actor_user_id=user.id,
        actor_email=user.email,
    )
    await db.commit()
    await db.refresh(agent)
    await db.refresh(restored_ver)
    return agent, restored_ver
