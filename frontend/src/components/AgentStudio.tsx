import { useCallback, useEffect, useState } from "react";
import {
  Background,
  Controls,
  ReactFlow,
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
} from "@xyflow/react";
import { History, Layers, Plus, RotateCcw, Save, Sparkles, Workflow } from "lucide-react";
import { apiFetch } from "../api";
import type {
  AgentDSLSpec,
  AgentDefinition,
  AgentVersion,
  DSLNode,
  Department,
  KnowledgeFile,
} from "../types";

interface Props {
  departments: Department[];
  initialSpec: AgentDSLSpec;
  editingAgent: AgentDefinition | null;
  templateId: string | null;
  draftId: string | null;
  onSaved: (agent: AgentDefinition) => Promise<void>;
}

const NODE_PALETTE: Array<{ type: DSLNode["node_type"]; label: string; group: "trigger" | "data" | "ai" }> = [
  { type: "trigger_manual", label: "Manual Trigger", group: "trigger" },
  { type: "trigger_folder_watch", label: "Folder Watch", group: "trigger" },
  { type: "rag_retriever", label: "RAG Knowledge Search", group: "ai" },
  { type: "duckdb_analyst", label: "DuckDB SQL Analyst", group: "data" },
  { type: "ml_anomaly_predictor", label: "ML Anomaly Scan", group: "data" },
  { type: "llm_reasoner", label: "Local LLM Reasoner", group: "ai" },
  { type: "policy_guardrail", label: "Policy Guardrail", group: "ai" },
  { type: "approval_gate", label: "Human Approval Gate", group: "trigger" },
  { type: "report_output", label: "Report Output", group: "data" },
];

function nodeStyleFor(nodeType: DSLNode["node_type"]) {
  if (nodeType.startsWith("trigger_") || nodeType === "approval_gate") {
    return {
      background: "#FFF5F1",
      color: "#1C1635",
      border: "2px solid #FF6B3D",
      borderRadius: 14,
      padding: 12,
      fontSize: 12,
      fontWeight: 600,
      minWidth: 175,
      boxShadow: "0 2px 6px rgba(255, 107, 61, 0.12)",
    };
  }
  if (nodeType === "duckdb_analyst" || nodeType === "ml_anomaly_predictor" || nodeType === "report_output") {
    return {
      background: "#ECFDF5",
      color: "#1C1635",
      border: "2px solid #10B981",
      borderRadius: 14,
      padding: 12,
      fontSize: 12,
      fontWeight: 600,
      minWidth: 175,
      boxShadow: "0 2px 6px rgba(16, 185, 129, 0.12)",
    };
  }
  return {
    background: "#F4F0FF",
    color: "#1C1635",
    border: "2px solid #5B3FD9",
    borderRadius: 14,
    padding: 12,
    fontSize: 12,
    fontWeight: 600,
    minWidth: 175,
    boxShadow: "0 2px 6px rgba(91, 63, 217, 0.12)",
  };
}

function specToFlow(spec: AgentDSLSpec): { nodes: Node[]; edges: Edge[] } {
  const nodes: Node[] = spec.nodes.map((n) => ({
    id: n.id,
    position: n.position || { x: 100, y: 100 },
    data: { label: `${n.label}`, nodeType: n.node_type, rawLabel: n.label, config: n.config || {} },
    style: nodeStyleFor(n.node_type),
  }));
  const edges: Edge[] = spec.edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    animated: true,
    style: { stroke: "#5B3FD9", strokeWidth: 2 },
  }));
  return { nodes, edges };
}

export function AgentStudio({
  departments,
  initialSpec,
  editingAgent,
  templateId,
  draftId: initialDraftId,
  onSaved,
}: Props) {
  const [mode, setMode] = useState<"wizard" | "canvas">("wizard");
  const [wizardStep, setWizardStep] = useState(1);
  const [spec, setSpec] = useState<AgentDSLSpec>(initialSpec);
  const [commitMessage, setCommitMessage] = useState("");
  const [draftId, setDraftId] = useState<string | null>(initialDraftId);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [error, setError] = useState("");

  const [deptFiles, setDeptFiles] = useState<KnowledgeFile[]>([]);
  const [versions, setVersions] = useState<AgentVersion[]>([]);
  const [showHistory, setShowHistory] = useState(false);

  const initialFlow = specToFlow(initialSpec);
  const [nodes, setNodes] = useState<Node[]>(initialFlow.nodes);
  const [edges, setEdges] = useState<Edge[]>(initialFlow.edges);

  useEffect(() => {
    setSpec(initialSpec);
    const f = specToFlow(initialSpec);
    setNodes(f.nodes);
    setEdges(f.edges);
    setDraftId(initialDraftId);
  }, [initialSpec, initialDraftId]);

  useEffect(() => {
    if (!spec.department_id) return;
    apiFetch<KnowledgeFile[]>(`/api/knowledge/files?department_id=${spec.department_id}`)
      .then(setDeptFiles)
      .catch(() => {});
  }, [spec.department_id]);

  useEffect(() => {
    if (!editingAgent) {
      setVersions([]);
      return;
    }
    apiFetch<AgentVersion[]>(`/api/studio/agents/${editingAgent.id}/versions`)
      .then(setVersions)
      .catch(() => {});
  }, [editingAgent]);

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => setNodes((nds) => applyNodeChanges(changes, nds)),
    []
  );
  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => setEdges((eds) => applyEdgeChanges(changes, eds)),
    []
  );
  const onConnect = useCallback(
    (connection: Connection) =>
      setEdges((eds) => addEdge({ ...connection, animated: true, style: { stroke: "#5B3FD9", strokeWidth: 2 } }, eds)),
    []
  );

  function addCanvasNode(nodeType: DSLNode["node_type"], label: string) {
    const id = `n_${Date.now().toString().slice(-4)}`;
    const newNode: Node = {
      id,
      position: { x: 120 + nodes.length * 40, y: 120 + (nodes.length % 3) * 70 },
      data: { label, nodeType, rawLabel: label, config: {} },
      style: nodeStyleFor(nodeType),
    };
    setNodes((prev) => [...prev, newNode]);
  }

  function buildFinalSpec(): AgentDSLSpec {
    const syncedNodes: DSLNode[] = nodes.map((n) => ({
      id: n.id,
      node_type: (n.data?.nodeType as DSLNode["node_type"]) || "llm_reasoner",
      label: String(n.data?.rawLabel || n.data?.label || n.id),
      config: (n.data?.config as Record<string, unknown>) || {},
      position: n.position,
    }));
    const syncedEdges = edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      condition: null,
    }));
    return { ...spec, nodes: syncedNodes, edges: syncedEdges };
  }

  async function saveDraft() {
    setError("");
    const currentSpec = buildFinalSpec();
    try {
      const url = draftId ? `/api/studio/drafts?draft_id=${draftId}` : "/api/studio/drafts";
      const res = await apiFetch<{ id: string }>(url, {
        method: "POST",
        body: JSON.stringify({
          agent_id: editingAgent?.id || null,
          title: currentSpec.name || "Untitled Agent Draft",
          mode,
          cursor_stage: `step_${wizardStep}`,
          draft_state: { ...currentSpec, template_id: templateId },
        }),
      });
      setDraftId(res.id);
      setStatusMsg("Draft saved. Safe to step away and resume anytime.");
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function publishAgent() {
    setSaving(true);
    setError("");
    setStatusMsg("");
    try {
      const finalSpec = buildFinalSpec();
      let saved: AgentDefinition;
      if (editingAgent) {
        saved = await apiFetch<AgentDefinition>(`/api/studio/agents/${editingAgent.id}`, {
          method: "PUT",
          body: JSON.stringify({
            template_id: templateId,
            spec: finalSpec,
            commit_message: commitMessage || "Updated configuration in Studio",
          }),
        });
      } else {
        saved = await apiFetch<AgentDefinition>("/api/studio/agents", {
          method: "POST",
          body: JSON.stringify({
            template_id: templateId,
            spec: finalSpec,
            commit_message: commitMessage || "Initial published version",
          }),
        });
      }
      if (draftId) {
        await apiFetch(`/api/studio/drafts/${draftId}`, { method: "DELETE" }).catch(() => {});
        setDraftId(null);
      }
      setStatusMsg(`Saved ${saved.name} (v${saved.active_version?.version_number || 1}).`);
      await onSaved(saved);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleRollback(versionNum: number) {
    if (!editingAgent) return;
    setError("");
    try {
      const updated = await apiFetch<AgentDefinition>(
        `/api/studio/agents/${editingAgent.id}/rollback`,
        {
          method: "POST",
          body: JSON.stringify({
            target_version_number: versionNum,
            reason: `Studio time-travel rollback to v${versionNum}`,
          }),
        }
      );
      if (updated.active_version) {
        setSpec(updated.active_version.spec);
        const f = specToFlow(updated.active_version.spec);
        setNodes(f.nodes);
        setEdges(f.edges);
      }
      setStatusMsg(`Rolled back cleanly to v${versionNum} (created v${updated.active_version?.version_number}).`);
      await onSaved(updated);
    } catch (err: any) {
      setError(err.message);
    }
  }

  function toggleTool(tool: "rag_search" | "duckdb_sql" | "ml_anomaly" | "report_generator") {
    const exists = spec.allowed_tools.includes(tool);
    setSpec({
      ...spec,
      allowed_tools: exists
        ? spec.allowed_tools.filter((t) => t !== tool)
        : [...spec.allowed_tools, tool],
    });
  }

  function toggleFile(fileId: string) {
    const exists = spec.knowledge_file_ids.includes(fileId);
    setSpec({
      ...spec,
      knowledge_file_ids: exists
        ? spec.knowledge_file_ids.filter((id) => id !== fileId)
        : [...spec.knowledge_file_ids, fileId],
    });
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#1C1635]">
            {editingAgent ? `Editing: ${editingAgent.name}` : "No-Code Agent Studio"}
          </h1>
          <p className="text-xs text-[#5F5A75] mt-1">
            Use the 4-Step Builder or switch to the Visual Canvas anytime. Every save keeps a restorable snapshot.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="bg-[#EFEAFF] border border-[#DDD3FF] p-1 rounded-xl flex shrink-0">
            <button
              onClick={() => setMode("wizard")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                mode === "wizard" ? "bg-[#5B3FD9] text-white shadow-sm" : "text-[#463B70] hover:text-[#1C1635]"
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Guided Wizard
            </button>
            <button
              onClick={() => setMode("canvas")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                mode === "canvas" ? "bg-[#5B3FD9] text-white shadow-sm" : "text-[#463B70] hover:text-[#1C1635]"
              }`}
            >
              <Workflow className="w-3.5 h-3.5" />
              Visual Canvas
            </button>
          </div>

          {editingAgent && (
            <button
              onClick={() => setShowHistory(!showHistory)}
              className="px-3 py-2 rounded-xl bg-white hover:bg-[#F4F0FF] border border-[#DDD3FF] text-xs font-semibold text-[#4A30B8] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <History className="w-3.5 h-3.5" />
              Versions ({versions.length})
            </button>
          )}

          <button
            onClick={saveDraft}
            className="px-3 py-2 rounded-xl bg-white hover:bg-[#F4F0FF] border border-[#DDD3FF] text-xs font-semibold text-[#463B70] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            Save Draft
          </button>

          <button
            disabled={saving}
            onClick={publishAgent}
            className="px-4 py-2 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-xs font-semibold text-white border-b-2 border-[#C8431A] inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5" />
            {saving ? "Publishing..." : editingAgent ? "Save New Version" : "Publish Agent"}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-medium">
          {statusMsg}
        </div>
      )}

      {showHistory && editingAgent && (
        <div className="bg-white border border-[#E5E0EE] rounded-2xl p-4 space-y-2 shadow-sm">
          <div className="text-xs font-bold uppercase tracking-wider text-[#5F5A75]">
            Time-Travel Version History
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {versions.map((v) => (
              <div
                key={v.id}
                className="p-3 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE] flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold text-[#1C1635]">
                    v{v.version_number} {v.it_certified ? "• IT Certified" : ""}
                  </div>
                  <div className="text-[#5F5A75] truncate">{v.diff_summary}</div>
                </div>
                <button
                  onClick={() => handleRollback(v.version_number)}
                  className="px-2.5 py-1 rounded-lg bg-[#EFEAFF] hover:bg-[#5B3FD9] hover:text-white text-[#4A30B8] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Restore
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {mode === "wizard" ? (
        <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-6 shadow-sm">
          <div className="flex gap-2 border-b border-[#EFEAFF] pb-4 overflow-x-auto">
            {[
              [1, "1. Role & Dept"],
              [2, "2. Knowledge & Tools"],
              [3, "3. Rules & Guardrails"],
              [4, "4. Review & Launch"],
            ].map(([num, label]) => (
              <button
                key={num}
                onClick={() => setWizardStep(Number(num))}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold shrink-0 transition cursor-pointer ${
                  wizardStep === num
                    ? "bg-[#FF6B3D] text-white shadow-sm"
                    : "bg-[#EFEAFF] text-[#463B70] hover:bg-[#E4DCFF]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {wizardStep === 1 && (
            <div className="grid md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#463B70] mb-1">Agent Name *</label>
                <input
                  value={spec.name}
                  onChange={(e) => setSpec({ ...spec, name: e.target.value })}
                  placeholder="e.g. GST Invoice Auditor"
                  className="w-full px-3.5 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#463B70] mb-1">Department Access Scope *</label>
                <select
                  value={spec.department_id}
                  onChange={(e) => setSpec({ ...spec, department_id: e.target.value })}
                  className="w-full px-3.5 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
                >
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-[#463B70] mb-1">Description</label>
                <input
                  value={spec.description}
                  onChange={(e) => setSpec({ ...spec, description: e.target.value })}
                  placeholder="What business task does this agent help staff automate?"
                  className="w-full px-3.5 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-[#463B70] mb-1">Plain-English Instructions</label>
                <textarea
                  rows={4}
                  value={spec.system_instructions}
                  onChange={(e) => setSpec({ ...spec, system_instructions: e.target.value })}
                  className="w-full px-3.5 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
                />
              </div>
            </div>
          )}

          {wizardStep === 2 && (
            <div className="space-y-5">
              <div>
                <div className="text-xs font-bold text-[#1C1635] mb-2">Pick Allowed Local Tools</div>
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {(
                    [
                      ["rag_search", "PDF / Document Search"],
                      ["duckdb_sql", "DuckDB Excel/CSV SQL"],
                      ["ml_anomaly", "Local Anomaly Detection"],
                      ["report_generator", "Structured Summary"],
                    ] as const
                  ).map(([id, title]) => (
                    <label
                      key={id}
                      className={`p-3 rounded-2xl border text-xs font-semibold cursor-pointer flex items-center gap-2 transition ${
                        spec.allowed_tools.includes(id)
                          ? "bg-[#EFEAFF] border-[#5B3FD9] text-[#4A30B8]"
                          : "bg-[#FAF8F5] border-[#E5E0EE] text-[#5F5A75]"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={spec.allowed_tools.includes(id)}
                        onChange={() => toggleTool(id)}
                        className="accent-[#5B3FD9]"
                      />
                      {title}
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-xs font-bold text-[#1C1635] mb-2">
                  Restrict to Specific Department Files (leave all unchecked for full department access)
                </div>
                <div className="grid sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto">
                  {deptFiles.map((f) => (
                    <label
                      key={f.id}
                      className="p-2.5 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE] text-xs text-[#1C1635] flex items-center gap-2 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={spec.knowledge_file_ids.includes(f.id)}
                        onChange={() => toggleFile(f.id)}
                        className="accent-[#5B3FD9]"
                      />
                      <span className="truncate">{f.filename}</span>
                    </label>
                  ))}
                  {deptFiles.length === 0 && (
                    <div className="text-xs text-[#5F5A75]">
                      No files uploaded to this department yet. Upload them in Knowledge Vault anytime.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {wizardStep === 3 && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#463B70] mb-1">Local Quantized Model (Ollama)</label>
                <select
                  value={spec.model_preference}
                  onChange={(e) => setSpec({ ...spec, model_preference: e.target.value })}
                  className="w-full max-w-sm px-3.5 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635]"
                >
                  <option value="gemma4:4b">gemma4:4b (~3.5 GB RAM — Fast Laptop)</option>
                  <option value="qwen3:8b">qwen3:8b (~6 GB RAM — Balanced Office)</option>
                  <option value="qwen3:14b">qwen3:14b (~10.5 GB RAM — Heavy Reasoning)</option>
                  <option value="llama3.2:3b">llama3.2:3b (~3 GB RAM — Lightweight)</option>
                </select>
              </div>

              <div className="space-y-2.5">
                <label className="flex items-center gap-2.5 text-xs font-medium text-[#1C1635] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={spec.require_citations}
                    onChange={(e) => setSpec({ ...spec, require_citations: e.target.checked })}
                    className="accent-[#5B3FD9]"
                  />
                  Enforce Strict Citations & "Insufficient Local Evidence" Fallback
                </label>
                <label className="flex items-center gap-2.5 text-xs font-medium text-[#1C1635] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={spec.enforce_zero_egress}
                    onChange={(e) => setSpec({ ...spec, enforce_zero_egress: e.target.checked })}
                    className="accent-[#5B3FD9]"
                  />
                  Enforce Air-Gapped Zero External Egress Policy
                </label>
                <label className="flex items-center gap-2.5 text-xs font-semibold text-[#C8461E] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={spec.require_human_approval}
                    onChange={(e) => setSpec({ ...spec, require_human_approval: e.target.checked })}
                    className="accent-[#FF6B3D]"
                  />
                  Require Human-in-the-Loop Approval Gate before finalizing runs
                </label>
              </div>
            </div>
          )}

          {wizardStep === 4 && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#463B70] mb-1">Version Commit Note</label>
                <input
                  value={commitMessage}
                  onChange={(e) => setCommitMessage(e.target.value)}
                  placeholder="e.g. Enabled DuckDB ledger verification and human approval gate"
                  className="w-full px-3.5 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635]"
                />
              </div>
              <pre className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] text-[11px] text-[#3F2B96] overflow-x-auto max-h-72">
                {JSON.stringify(buildFinalSpec(), null, 2)}
              </pre>
            </div>
          )}
        </div>
      ) : (
        <div className="grid lg:grid-cols-12 gap-4">
          <div className="lg:col-span-3 bg-white border border-[#E5E0EE] rounded-2xl p-4 space-y-2 shadow-sm">
            <div className="text-xs font-bold uppercase tracking-wider text-[#5F5A75] mb-2">
              Click to Add Blocks
            </div>
            {NODE_PALETTE.map((item) => (
              <button
                key={item.type}
                onClick={() => addCanvasNode(item.type, item.label)}
                className="w-full text-left px-3 py-2 rounded-xl bg-[#FAF8F5] hover:bg-[#EFEAFF] border border-[#E5E0EE] hover:border-[#5B3FD9] text-xs font-semibold text-[#1C1635] flex items-center justify-between transition cursor-pointer"
              >
                {item.label}
                <Plus className="w-3.5 h-3.5 text-[#FF6B3D]" />
              </button>
            ))}
          </div>

          <div className="lg:col-span-9 h-[520px] bg-[#FAF8F5] border border-[#DDD3FF] rounded-2xl overflow-hidden shadow-sm">
            <ReactFlow
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              fitView
            >
              <Background color="#D7CEF2" gap={18} />
              <Controls />
            </ReactFlow>
          </div>
        </div>
      )}
    </div>
  );
}
