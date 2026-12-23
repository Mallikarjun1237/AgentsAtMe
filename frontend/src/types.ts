export interface User {
  id: string;
  org_id: string;
  department_id: string | null;
  full_name: string;
  email: string;
  phone: string;
  job_title: string;
  role: string;
  requested_role?: string;
  approval_status?: string;
  is_active?: boolean;
}

export interface Organization {
  id: string;
  name: string;
  legal_name: string;
  registration_number: string;
  industry: string;
  size_band: string;
  deployment_mode: string;
  airgap_enforced: boolean;
  join_code?: string;
}

export interface Department {
  id: string;
  name: string;
  slug: string;
  description?: string;
}

export interface LegalDocument {
  document_id: string;
  filename: string;
  title: string;
  version: string;
  sha256: string;
  content_markdown: string;
  accepted: boolean;
  accepted_at: string | null;
}

export interface LegalStatus {
  all_accepted: boolean;
  missing_document_ids: string[];
  documents: LegalDocument[];
  latest_certificate: Record<string, unknown> | null;
}

export interface DSLNode {
  id: string;
  node_type:
    | "trigger_manual"
    | "trigger_folder_watch"
    | "trigger_cron"
    | "rag_retriever"
    | "duckdb_analyst"
    | "llm_reasoner"
    | "ml_anomaly_predictor"
    | "policy_guardrail"
    | "approval_gate"
    | "report_output";
  label: string;
  config: Record<string, unknown>;
  position: { x: number; y: number };
}

export interface DSLEdge {
  id: string;
  source: string;
  target: string;
  condition?: string | null;
}

export interface AgentDSLSpec {
  schema_version?: string;
  name: string;
  description: string;
  department_id: string;
  model_preference: string;
  system_instructions: string;
  allowed_tools: Array<"rag_search" | "duckdb_sql" | "ml_anomaly" | "report_generator">;
  knowledge_file_ids: string[];
  isolated_knowledge?: boolean;
  require_citations: boolean;
  enforce_zero_egress: boolean;
  require_human_approval: boolean;
  forbidden_patterns?: string[];
  nodes: DSLNode[];
  edges: DSLEdge[];
}

export interface AgentVersion {
  id: string;
  agent_id: string;
  version_number: number;
  parent_version_id: string | null;
  spec: AgentDSLSpec;
  dsl_sha256: string;
  diff_summary: string;
  it_certified: boolean;
  certified_at: string | null;
  clearance_badge: Record<string, unknown> | null;
  created_at: string;
}

export interface AgentDefinition {
  id: string;
  department_id: string;
  department_name?: string | null;
  name: string;
  slug: string;
  description: string;
  purpose?: string;
  is_available?: boolean;
  allowed_roles?: string[];
  allowed_department_ids?: string[];
  created_by?: string | null;
  creator_name?: string | null;
  creator_email?: string | null;
  approver_name?: string | null;
  approver_email?: string | null;
  approved_at?: string | null;
  runs_count?: number;
  completed_runs_count?: number;
  knowledge_count?: number;
  template_id: string | null;
  status: string;
  active_version_id: string | null;
  active_version: AgentVersion | null;
  created_at: string;
  updated_at: string;
}

export interface AgentSecurityReport {
  id: string;
  agent_id: string;
  agent_name?: string | null;
  version_id: string;
  overall_passed: boolean;
  checks: Array<{ check: string; passed: boolean; detail: string }>;
  probe_results: Array<{ probe: string; blocked: boolean; flags: string[] }>;
  decision: "pending" | "approved" | "rejected";
  review_note: string;
  builder_note?: string;
  assigned_to_user_id?: string | null;
  assigned_to_name?: string | null;
  requested_by_name?: string | null;
  reviewed_by_name?: string | null;
  clearance_hash: string | null;
  created_at: string;
  reviewed_at: string | null;
}

export interface AgentDetailPayload {
  agent: AgentDefinition;
  versions: AgentVersion[];
  knowledge_files: KnowledgeFile[];
  tables: Array<{
    table_name: string;
    row_count: number;
    columns: Array<{ column: string; type: string }>;
  }>;
  analytics: {
    total_runs: number;
    completed_runs: number;
    failed_runs: number;
    awaiting_approval_runs: number;
    pending_approvals: number;
    avg_step_ms: number;
    total_citations: number;
    total_knowledge_files: number;
    last_run_at: string | null;
  };
  recent_runs: Array<{
    id: string;
    version_id: string;
    status: string;
    input: Record<string, any>;
    checkpoint: Record<string, any>;
    output: Record<string, any>;
    citations: Array<Record<string, any>>;
    guardrail_flags: string[];
    triggered_by_name?: string;
    created_at: string;
    completed_at: string | null;
  }>;
  approvals: Array<{
    id: string;
    run_id: string;
    reason: string;
    proposed_action: Record<string, any>;
    status: "pending" | "approved" | "rejected";
    review_note: string;
    created_at: string;
    reviewed_at: string | null;
  }>;
  security_reports: AgentSecurityReport[];
}

export interface Blueprint {
  template_id: string;
  name: string;
  category: string;
  description: string;
  default_spec: Omit<AgentDSLSpec, "name" | "description" | "department_id">;
}

export interface DraftSession {
  id: string;
  agent_id: string | null;
  title: string;
  mode: "wizard" | "canvas";
  cursor_stage: string;
  draft_state: Partial<AgentDSLSpec> & { template_id?: string };
  updated_at: string;
}

export interface WorkerNode {
  id: string;
  node_name: string;
  hostname: string;
  ip_address: string;
  os_platform: string;
  cpu_cores: number;
  ram_total_gb: number;
  ram_free_gb: number;
  cpu_load_pct: number;
  gpu_name: string;
  vram_gb: number;
  benchmark_tok_s: number;
  tasks_completed: number;
  loaded_models: string[];
  capabilities: string[];
  status: "online" | "draining" | "offline";
  idle_only: boolean;
  is_busy_user: boolean;
  last_heartbeat_at: string;
}

export interface DistributedTask {
  id: string;
  task_type: string;
  priority: number;
  status: string;
  assigned_worker_id: string | null;
  attempt_count: number;
  max_attempts: number;
  error_message: string | null;
  result: Record<string, unknown> | null;
  created_at: string;
}

export interface KnowledgeFile {
  id: string;
  department_id: string;
  agent_id?: string | null;
  filename: string;
  file_type: string;
  file_size_bytes: number;
  sha256_hash: string;
  status: string;
  chunk_count: number;
  duckdb_table: string | null;
  schema: Array<{ column: string; type: string }>;
  row_count: number;
  created_at: string;
}
