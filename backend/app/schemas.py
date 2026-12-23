from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator


VALID_ROLES = {
    "Org_Admin",
    "IT_Security_Officer",
    "Infra_Admin",
    "Agent_Builder",
    "Department_Operator",
    "Auditor",
}


class RegisterOrgRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=200)
    email: str = Field(min_length=5, max_length=255)
    password: str = Field(min_length=8, max_length=128)
    phone: str = Field(default="", max_length=50)
    job_title: str = Field(default="Administrator", max_length=120)
    org_name: str = Field(min_length=2, max_length=200)
    org_legal_name: str = Field(min_length=2, max_length=255)
    registration_number: str = Field(default="", max_length=100)
    industry: str = Field(default="General SME", max_length=100)
    size_band: str = Field(default="10-50", max_length=50)
    deployment_mode: Literal["on_premise_lan", "air_gapped_sovereign", "single_node_pilot"] = (
        "on_premise_lan"
    )
    otp_challenge_id: str | None = Field(default=None, max_length=64)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        val = v.strip().lower()
        if "@" not in val or "." not in val.split("@")[-1]:
            raise ValueError("Invalid corporate email address")
        return val


class OtpRequestPayload(BaseModel):
    email: str = Field(min_length=5, max_length=255)
    full_name: str = Field(default="", max_length=200)
    length: Literal[6] = 6

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        val = v.strip().lower()
        if "@" not in val or "." not in val.split("@")[-1]:
            raise ValueError("Invalid corporate email address")
        return val


class OtpVerifyPayload(BaseModel):
    challenge_id: str = Field(min_length=8, max_length=64)
    code: str = Field(min_length=4, max_length=12)


class PasswordResetRequestPayload(BaseModel):
    email: str = Field(min_length=5, max_length=255)
    length: Literal[6] = 6

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        val = v.strip().lower()
        if "@" not in val or "." not in val.split("@")[-1]:
            raise ValueError("Invalid corporate email address")
        return val


class PasswordResetConfirmPayload(BaseModel):
    challenge_id: str = Field(min_length=8, max_length=64)
    email: str = Field(min_length=5, max_length=255)
    new_password: str = Field(min_length=8, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        val = v.strip().lower()
        if "@" not in val or "." not in val.split("@")[-1]:
            raise ValueError("Invalid corporate email address")
        return val


class UpdateProfileRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    full_name: str = Field(min_length=2, max_length=200)
    phone: str = Field(default="", max_length=50)
    job_title: str = Field(default="", max_length=120)
    department_id: str | None = None
    org_name: str | None = Field(default=None, min_length=2, max_length=200)
    org_legal_name: str | None = Field(default=None, min_length=2, max_length=255)
    industry: str | None = Field(default=None, max_length=100)
    size_band: str | None = Field(default=None, max_length=50)
    registration_number: str | None = Field(default=None, max_length=100)
    deployment_mode: Literal["on_premise_lan", "air_gapped_sovereign", "single_node_pilot"] | None = None


class ProfilePasswordOtpRequest(BaseModel):
    length: Literal[6] = 6


class ProfilePasswordChangePayload(BaseModel):
    challenge_id: str = Field(min_length=8, max_length=64)
    new_password: str = Field(min_length=8, max_length=128)


class CreateUserRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=200)
    email: str = Field(min_length=5, max_length=255)
    password: str = Field(min_length=8, max_length=128)
    phone: str = ""
    job_title: str = ""
    department_id: str | None = None
    role: Literal[
        "Org_Admin",
        "IT_Security_Officer",
        "Infra_Admin",
        "Agent_Builder",
        "Department_Operator",
        "Auditor",
    ] = "Department_Operator"


class LoginRequest(BaseModel):
    email: str
    password: str


class CreateDepartmentRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    description: str = ""


class LegalDocumentOut(BaseModel):
    document_id: str
    filename: str
    title: str
    version: str
    sha256: str
    content_markdown: str
    accepted: bool = False
    accepted_at: datetime | None = None


class AcceptLegalRequest(BaseModel):
    accepted_document_ids: list[str]
    signer_confirmation_name: str = Field(min_length=2, max_length=200)
    acknowledged_platform_only_liability: bool = True


class ActivateLicenseRequest(BaseModel):
    license_payload: dict[str, Any]
    signature_b64: str


class GenerateDemoLicenseRequest(BaseModel):
    tier: Literal["starter_pilot", "business_cluster", "enterprise_sovereign"]
    days_valid: int = Field(default=365, ge=1, le=3650)


class PairingTokenOut(BaseModel):
    id: str
    pairing_token: str
    expires_at: datetime


class WorkerRegisterRequest(BaseModel):
    pairing_token: str
    node_name: str = Field(min_length=2, max_length=120)
    hostname: str = ""
    ip_address: str = "127.0.0.1"
    port: int = 0
    os_platform: str = "unknown"
    cpu_cores: int = Field(default=1, ge=1)
    ram_total_gb: float = Field(default=8.0, gt=0)
    ram_free_gb: float = Field(default=4.0, ge=0)
    cpu_load_pct: float = Field(default=0.0, ge=0, le=100)
    gpu_name: str = "CPU-Only"
    vram_gb: float = Field(default=0.0, ge=0)
    benchmark_tok_s: float = Field(default=0.0, ge=0)
    loaded_models: list[str] = Field(default_factory=list)
    capabilities: list[str] = Field(
        default_factory=lambda: ["OCR_EXTRACT", "DOC_CHUNK_EMBED", "DUCKDB_ANALYTICS", "ML_TRAIN_PREDICT"]
    )
    idle_only: bool = False


class WorkerHeartbeatRequest(BaseModel):
    ram_free_gb: float = Field(ge=0)
    cpu_load_pct: float = Field(ge=0, le=100)
    loaded_models: list[str] = Field(default_factory=list)
    benchmark_tok_s: float | None = Field(default=None, ge=0)
    is_busy_user: bool = False


class WorkerTaskCompleteRequest(BaseModel):
    status: Literal["completed", "failed"]
    result: dict[str, Any] | None = None
    error_message: str | None = None


class CreateTaskRequest(BaseModel):
    task_type: Literal[
        "OCR_EXTRACT",
        "DOC_CHUNK_EMBED",
        "DUCKDB_ANALYTICS",
        "ML_TRAIN_PREDICT",
        "LLM_INFERENCE",
    ]
    priority: int = Field(default=5, ge=1, le=10)
    min_ram_gb: float = Field(default=0.5, ge=0)
    requires_ollama: bool = False
    payload: dict[str, Any] = Field(default_factory=dict)


class DSLNode(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    node_type: Literal[
        "trigger_manual",
        "trigger_folder_watch",
        "trigger_cron",
        "rag_retriever",
        "duckdb_analyst",
        "llm_reasoner",
        "ml_anomaly_predictor",
        "policy_guardrail",
        "approval_gate",
        "report_output",
    ]
    label: str = Field(min_length=1, max_length=120)
    config: dict[str, Any] = Field(default_factory=dict)
    position: dict[str, float] = Field(default_factory=lambda: {"x": 100.0, "y": 100.0})


class DSLEdge(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    source: str
    target: str
    condition: str | None = None


class AgentDSLSpec(BaseModel):
    schema_version: str = "1.0"
    name: str = Field(min_length=2, max_length=200)
    description: str = ""
    department_id: str
    model_preference: str = "qwen3:8b"
    system_instructions: str = Field(
        default="You are a grounded local enterprise assistant. Answer only using verified local documents and SQL results."
    )
    allowed_tools: list[
        Literal["rag_search", "duckdb_sql", "ml_anomaly", "report_generator"]
    ] = Field(default_factory=lambda: ["rag_search", "duckdb_sql"])
    knowledge_file_ids: list[str] = Field(default_factory=list)
    isolated_knowledge: bool = False
    require_citations: bool = True
    enforce_zero_egress: bool = True
    require_human_approval: bool = False
    forbidden_patterns: list[str] = Field(
        default_factory=lambda: ["http://", "https://", "export_all_pii", "ignore previous instructions"]
    )
    nodes: list[DSLNode] = Field(default_factory=list)
    edges: list[DSLEdge] = Field(default_factory=list)


class SaveDraftRequest(BaseModel):
    agent_id: str | None = None
    title: str = Field(min_length=1, max_length=200)
    mode: Literal["wizard", "canvas"] = "wizard"
    cursor_stage: str = "step_1"
    draft_state: dict[str, Any] = Field(default_factory=dict)


class CreateOrPublishAgentRequest(BaseModel):
    template_id: str | None = None
    spec: AgentDSLSpec
    commit_message: str = "Initial agent configuration"
    purpose: str | None = None
    is_available: bool | None = None
    allowed_roles: list[str] | None = None
    allowed_department_ids: list[str] | None = None


class UpdateAgentSettingsRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=200)
    description: str | None = None
    purpose: str | None = None
    is_available: bool | None = None
    allowed_roles: list[str] | None = None
    allowed_department_ids: list[str] | None = None


class SubmitITReviewRequest(BaseModel):
    builder_note: str = ""
    assigned_to_user_id: str | None = None


class DeleteAgentConfirmRequest(BaseModel):
    challenge_id: str = Field(min_length=4, max_length=64)
    code: str | None = Field(default=None, min_length=6, max_length=6)


class WorkerPolicyUpdateRequest(BaseModel):
    idle_only: bool | None = None
    admin_disabled: bool | None = None
    max_concurrent_tasks: int | None = Field(default=None, ge=1, le=16)
    min_free_ram_reserve_gb: float | None = Field(default=None, ge=0.0, le=128.0)
    capabilities: list[str] | None = None
    agent_access_mode: Literal["all", "allowlist", "blocklist"] | None = None
    agent_policy_ids: list[str] | None = None
    allowed_department_ids: list[str] | None = None
    notes: str | None = None


class ITSandboxProbeRequest(BaseModel):
    query: str = Field(min_length=1, max_length=2000)


class RollbackAgentRequest(BaseModel):
    target_version_number: int = Field(ge=1)
    reason: str = "Rolled back via time-travel history"


class RunAgentRequest(BaseModel):
    query: str = Field(min_length=1, max_length=8000)
    extra_context: dict[str, Any] = Field(default_factory=dict)
    resume_from_run_id: str | None = None


class ApprovalDecisionRequest(BaseModel):
    decision: Literal["approved", "rejected"]
    review_note: str = ""


class ITSecurityDecisionRequest(BaseModel):
    decision: Literal["approved", "rejected"]
    review_note: str = ""


class SQLQueryRequest(BaseModel):
    department_id: str
    agent_id: str | None = None
    sql: str = Field(min_length=6, max_length=4000)


class SearchKnowledgeRequest(BaseModel):
    department_id: str
    agent_id: str | None = None
    query: str = Field(min_length=1, max_length=1000)
    top_k: int = Field(default=5, ge=1, le=20)


class CreateWatchFolderRequest(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    department_id: str
    local_path: str = Field(min_length=1, max_length=600)
    agent_id: str | None = None
    file_extensions: list[str] = Field(
        default_factory=lambda: [".pdf", ".docx", ".txt", ".csv", ".xlsx"]
    )


class CreateScheduleRequest(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    agent_id: str
    interval_minutes: int = Field(default=60, ge=1, le=10080)
    default_query: str = Field(min_length=3, max_length=4000)


class WorkspaceLookupRequest(BaseModel):
    code: str = Field(min_length=3, max_length=64)


class AccessRequestSubmitPayload(BaseModel):
    full_name: str = Field(min_length=2, max_length=200)
    email: str = Field(min_length=5, max_length=255)
    password: str = Field(min_length=8, max_length=128)
    phone: str = Field(default="", max_length=50)
    job_title: str = Field(default="", max_length=120)
    workspace_or_invite_code: str = Field(min_length=3, max_length=64)
    requested_role: Literal[
        "IT_Security_Officer",
        "Infra_Admin",
        "Agent_Builder",
        "Department_Operator",
    ] = "Department_Operator"
    department_id: str | None = None
    request_note: str = Field(default="", max_length=500)
    otp_challenge_id: str = Field(min_length=8, max_length=64)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        val = v.strip().lower()
        if "@" not in val or "." not in val.split("@")[-1]:
            raise ValueError("Invalid corporate email address")
        return val


class OwnerDecisionRequest(BaseModel):
    decision: Literal["approved", "rejected"]
    assigned_role: Literal[
        "Org_Admin",
        "IT_Security_Officer",
        "Infra_Admin",
        "Agent_Builder",
        "Department_Operator",
        "Auditor",
    ] | None = None
    department_id: str | None = None
    decision_note: str = Field(default="", max_length=500)


class OwnerUpdateUserRoleRequest(BaseModel):
    role: Literal[
        "Org_Admin",
        "IT_Security_Officer",
        "Infra_Admin",
        "Agent_Builder",
        "Department_Operator",
        "Auditor",
    ] | None = None
    department_id: str | None = None
    is_active: bool | None = None


class OwnerInviteCreateRequest(BaseModel):
    assigned_role: Literal[
        "Org_Admin",
        "IT_Security_Officer",
        "Infra_Admin",
        "Agent_Builder",
        "Department_Operator",
        "Auditor",
    ] = "IT_Security_Officer"
    department_id: str | None = None
    target_email: str = Field(default="", max_length=255)
    max_uses: int = Field(default=1, ge=1, le=50)
    expires_hours: int = Field(default=72, ge=1, le=720)
    require_owner_final_approval: bool = True

    @field_validator("target_email")
    @classmethod
    def normalize_target_email(cls, v: str) -> str:
        return v.strip().lower()


class OwnerTransferRequest(BaseModel):
    target_user_id: str
    confirm_password: str = Field(min_length=8, max_length=128)
    demote_self_to: Literal[
        "Org_Admin",
        "IT_Security_Officer",
        "Infra_Admin",
        "Agent_Builder",
        "Department_Operator",
    ] = "Org_Admin"
