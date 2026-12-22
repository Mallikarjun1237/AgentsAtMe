export interface User {
  id: string;
  org_id: string;
  department_id: string | null;
  full_name: string;
  email: string;
  phone: string;
  job_title: string;
  role: string;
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
  name: string;
  slug: string;
  description: string;
  template_id: string | null;
  status: string;
  active_version_id: string | null;
  active_version: AgentVersion | null;
  created_at: string;
  updated_at: string;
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
