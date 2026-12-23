import { useEffect, useState } from "react";
import {
  FileLock2,
  FileText,
  Layers,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Upload,
  Workflow,
} from "lucide-react";
import { apiFetch } from "../api";
import type { AgentDSLSpec, AgentDefinition, Blueprint, Department } from "../types";
import { ROLE_OPTIONS } from "../utils/agentHelpers";
import { AgentFlowCanvas } from "./AgentFlowCanvas";

interface Props {
  departments: Department[];
  blueprints: Blueprint[];
  initialSpec: AgentDSLSpec;
  initialPurpose?: string;
  templateId: string | null;
  draftId: string | null;
  onCreated: (agent: AgentDefinition) => Promise<void>;
}

export function NewAgentPage({
  departments,
  blueprints,
  initialSpec,
  initialPurpose = "",
  templateId: initialTemplateId,
  draftId: initialDraftId,
  onCreated,
}: Props) {
  const [mode, setMode] = useState<"guided" | "canvas">("guided");
  const [spec, setSpec] = useState<AgentDSLSpec>({
    ...initialSpec,
    isolated_knowledge: true,
  });
  const [purpose, setPurpose] = useState(initialPurpose || initialSpec.description || "");
  const [allowedRoles, setAllowedRoles] = useState<string[]>([
    "Org_Admin",
    "Agent_Builder",
    "Department_Operator",
    "IT_Security_Officer",
  ]);
  const [queuedFiles, setQueuedFiles] = useState<File[]>([]);
  const [templateId, setTemplateId] = useState<string | null>(initialTemplateId);
  const [draftId, setDraftId] = useState<string | null>(initialDraftId);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    setSpec({ ...initialSpec, isolated_knowledge: true });
    setPurpose(initialPurpose || initialSpec.description || "");
    setTemplateId(initialTemplateId);
    setDraftId(initialDraftId);
  }, [initialSpec, initialPurpose, initialTemplateId, initialDraftId]);

  function applyBlueprint(bp: Blueprint) {
    setTemplateId(bp.template_id);
    setSpec({
      ...bp.default_spec,
      name: `${bp.name} (Custom)`,
      description: bp.description,
      department_id: spec.department_id || departments[0]?.id || "",
      knowledge_file_ids: [],
      isolated_knowledge: true,
    });
    setPurpose(bp.description);
    setStatusMsg(`Loaded template "${bp.name}" — customize anything before creating.`);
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

  function toggleRole(role: string) {
    setAllowedRoles((prev) =>
      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role]
    );
  }

  function handleFilePick(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files ? Array.from(e.target.files) : [];
    if (picked.length > 0) {
      setQueuedFiles((prev) => [...prev, ...picked]);
    }
    e.target.value = "";
  }

  async function saveDraft() {
    setError("");
    setStatusMsg("");
    try {
      const url = draftId ? `/api/studio/drafts?draft_id=${draftId}` : "/api/studio/drafts";
      const res = await apiFetch<{ id: string }>(url, {
        method: "POST",
        body: JSON.stringify({
          agent_id: null,
          title: spec.name.trim() || "Untitled Agent Draft",
          mode: mode === "canvas" ? "canvas" : "wizard",
          cursor_stage: "draft",
          draft_state: { ...spec, purpose, template_id: templateId },
        }),
      });
      setDraftId(res.id);
      setStatusMsg("Draft saved! You can step away and resume later from Overview.");
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function createAgent() {
    if (spec.name.trim().length < 2) {
      setError("Please give your agent a short name (at least 2 characters).");
      return;
    }
    setSaving(true);
    setError("");
    setStatusMsg("");
    try {
      const created = await apiFetch<AgentDefinition>("/api/studio/agents", {
        method: "POST",
        body: JSON.stringify({
          template_id: templateId,
          spec: { ...spec, isolated_knowledge: true },
          purpose: purpose.trim() || spec.description.trim() || "Built for private team workflows",
          is_available: true,
          allowed_roles: allowedRoles.length > 0 ? allowedRoles : ["Org_Admin", "Agent_Builder"],
          commit_message: "Initial agent created in workspace",
        }),
      });

      // Upload private knowledge files scoped exclusively to this new agent
      for (const file of queuedFiles) {
        const fd = new FormData();
        fd.append("agent_id", created.id);
        fd.append("department_id", created.department_id);
        fd.append("file", file);
        await apiFetch("/api/knowledge/upload", { method: "POST", body: fd });
      }

      if (draftId) {
        await apiFetch(`/api/studio/drafts/${draftId}`, { method: "DELETE" }).catch(() => {});
        setDraftId(null);
      }
      await onCreated(created);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 flex flex-col xl:flex-row xl:items-center justify-between gap-4 shadow-sm">
        <div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EFEAFF] text-[#5B3FD9] text-xs font-bold mb-2">
            <Plus className="w-3.5 h-3.5 text-[#FF6B3D]" />
            New Agent Builder
          </div>
          <h1 className="text-2xl font-extrabold text-[#1C1635] tracking-tight">
            Create Your Own Private Agent
          </h1>
          <p className="text-sm text-[#5F5A75] mt-1">
            Give it a purpose, drop in its own private documents or Excel sheets, and launch straight into its personal Playground.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="bg-[#EFEAFF] border border-[#DDD3FF] p-1 rounded-xl flex shrink-0">
            <button
              type="button"
              onClick={() => setMode("guided")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                mode === "guided" ? "bg-[#5B3FD9] text-white shadow-sm" : "text-[#463B70]"
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Easy Form
            </button>
            <button
              type="button"
              onClick={() => setMode("canvas")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                mode === "canvas" ? "bg-[#5B3FD9] text-white shadow-sm" : "text-[#463B70]"
              }`}
            >
              <Workflow className="w-3.5 h-3.5" />
              Visual Flow
            </button>
          </div>

          <button
            type="button"
            onClick={saveDraft}
            className="px-3.5 py-2 rounded-xl bg-white hover:bg-[#FAF8F5] border border-[#DDD3FF] text-xs font-bold text-[#463B70] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            Save Draft
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={createAgent}
            className="px-5 py-2.5 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-xs font-bold border-b-2 border-[#C8431A] inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer shadow-sm"
          >
            <Layers className="w-3.5 h-3.5" />
            {saving ? "Creating Agent..." : "Create & Open Workspace →"}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">
          {error}
        </div>
      )}
      {statusMsg && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-semibold">
          {statusMsg}
        </div>
      )}

      {/* Optional Quick Templates Strip */}
      {blueprints.length > 0 && (
        <div className="bg-white border border-[#E5E0EE] rounded-2xl p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[#5F5A75] mb-2.5">
            Optional: Start from a ready template (or build from scratch below)
          </div>
          <div className="flex flex-wrap gap-2">
            {blueprints.map((bp) => (
              <button
                key={bp.template_id}
                type="button"
                onClick={() => applyBlueprint(bp)}
                className={`px-3.5 py-2 rounded-xl border text-xs font-bold transition cursor-pointer ${
                  templateId === bp.template_id
                    ? "bg-[#5B3FD9] border-[#5B3FD9] text-white"
                    : "bg-[#FAF8F5] hover:bg-[#EFEAFF] border-[#E5E0EE] text-[#1C1635]"
                }`}
              >
                {bp.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {mode === "canvas" ? (
        <div className="space-y-3">
          <div className="bg-white border border-[#E5E0EE] rounded-2xl p-4 grid sm:grid-cols-2 gap-3 shadow-sm">
            <input
              value={spec.name}
              onChange={(e) => setSpec({ ...spec, name: e.target.value })}
              placeholder="Agent Name (e.g. Monthly GST Checker)"
              className="px-3.5 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm font-semibold text-[#1C1635]"
            />
            <input
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              placeholder="Why are we making this agent?"
              className="px-3.5 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635]"
            />
          </div>
          <AgentFlowCanvas
            spec={spec}
            onChange={(nodes, edges) => setSpec({ ...spec, nodes, edges })}
          />
        </div>
      ) : (
        <div className="grid lg:grid-cols-12 gap-6">
          {/* Left Column: Identity, Purpose, Instructions & Skills */}
          <div className="lg:col-span-7 space-y-5">
            <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4 shadow-sm">
              <h2 className="text-sm font-extrabold text-[#1C1635]">
                1. Identity & Why It Exists
              </h2>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-[#463B70] mb-1">
                    Agent Name *
                  </label>
                  <input
                    value={spec.name}
                    onChange={(e) => setSpec({ ...spec, name: e.target.value })}
                    placeholder="e.g. Vendor Invoice Checker"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#463B70] mb-1">
                    Home Department *
                  </label>
                  <select
                    value={spec.department_id}
                    onChange={(e) => setSpec({ ...spec, department_id: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
                  >
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#463B70] mb-1">
                  Why are we making this agent?
                </label>
                <input
                  value={purpose}
                  onChange={(e) => {
                    setPurpose(e.target.value);
                    setSpec({ ...spec, description: e.target.value });
                  }}
                  placeholder="e.g. Check vendor bills against our GST sheet before making payments"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#463B70] mb-1">
                  How should it answer? (Plain instructions)
                </label>
                <textarea
                  rows={4}
                  value={spec.system_instructions}
                  onChange={(e) => setSpec({ ...spec, system_instructions: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
                />
              </div>
            </div>

            <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4 shadow-sm">
              <h2 className="text-sm font-extrabold text-[#1C1635]">
                2. What Can This Agent Do?
              </h2>
              <div className="grid sm:grid-cols-2 gap-2.5">
                {(
                  [
                    ["rag_search", "Read PDFs, Word docs & policies"],
                    ["duckdb_sql", "Calculate exact CSV & Excel figures"],
                    ["ml_anomaly", "Spot unusual numbers automatically"],
                    ["report_generator", "Build structured citation reports"],
                  ] as const
                ).map(([toolKey, title]) => (
                  <label
                    key={toolKey}
                    className={`p-3 rounded-2xl border text-xs font-bold cursor-pointer flex items-center gap-2.5 transition ${
                      spec.allowed_tools.includes(toolKey)
                        ? "bg-[#EFEAFF] border-[#5B3FD9] text-[#4A30B8]"
                        : "bg-[#FAF8F5] border-[#E5E0EE] text-[#5F5A75]"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={spec.allowed_tools.includes(toolKey)}
                      onChange={() => toggleTool(toolKey)}
                      className="accent-[#5B3FD9]"
                    />
                    {title}
                  </label>
                ))}
              </div>

              <div className="grid sm:grid-cols-2 gap-3 pt-2">
                <div>
                  <label className="block text-xs font-bold text-[#463B70] mb-1">
                    Local AI Speed / Model
                  </label>
                  <select
                    value={spec.model_preference}
                    onChange={(e) => setSpec({ ...spec, model_preference: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-xs font-semibold text-[#1C1635]"
                  >
                    <option value="gemma4:4b">Fast & Light (gemma4:4b — 3.5 GB RAM)</option>
                    <option value="qwen3:8b">Balanced Office (qwen3:8b — 6 GB RAM)</option>
                    <option value="qwen3:14b">Deep Reasoning (qwen3:14b — 10.5 GB RAM)</option>
                    <option value="llama3.2:3b">Ultra-Light (llama3.2:3b — 3 GB RAM)</option>
                  </select>
                </div>

                <div className="flex flex-col justify-end space-y-2 text-xs">
                  <label className="flex items-center gap-2 font-semibold text-[#1C1635] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={spec.require_citations}
                      onChange={(e) => setSpec({ ...spec, require_citations: e.target.checked })}
                      className="accent-[#5B3FD9]"
                    />
                    Require source citations on every answer
                  </label>
                  <label className="flex items-center gap-2 font-semibold text-[#C8461E] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={spec.require_human_approval}
                      onChange={(e) =>
                        setSpec({ ...spec, require_human_approval: e.target.checked })
                      }
                      className="accent-[#FF6B3D]"
                    />
                    Pause for human approval before finalizing
                  </label>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Private Knowledge Upload + Audience */}
          <div className="lg:col-span-5 space-y-5">
            <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-extrabold text-[#1C1635] flex items-center gap-1.5">
                    <FileLock2 className="w-4 h-4 text-[#5B3FD9]" />
                    3. Private Knowledge Files
                  </h2>
                  <p className="text-xs text-[#5F5A75] mt-1">
                    Files uploaded here belong <strong>only to this agent</strong>—other agents will never see or share them, even after deployment.
                  </p>
                </div>
              </div>

              <label className="block border-2 border-dashed border-[#B4A7EB] hover:border-[#FF6B3D] bg-[#FAF8F5] rounded-2xl p-5 text-center cursor-pointer transition">
                <Upload className="w-6 h-6 text-[#5B3FD9] mx-auto mb-2" />
                <div className="text-xs font-bold text-[#1C1635]">
                  Click to add PDF, Word (.docx), TXT, CSV or Excel (.xlsx)
                </div>
                <div className="text-[11px] text-[#7E769B] mt-1">
                  You can also add or remove files later on this agent's personal page
                </div>
                <input
                  type="file"
                  multiple
                  accept=".pdf,.docx,.txt,.md,.csv,.xlsx"
                  onChange={handleFilePick}
                  className="hidden"
                />
              </label>

              {queuedFiles.length > 0 && (
                <div className="space-y-2 max-h-44 overflow-y-auto">
                  {queuedFiles.map((f, idx) => (
                    <div
                      key={`${f.name}-${idx}`}
                      className="px-3 py-2 rounded-xl bg-[#EFEAFF] border border-[#DDD3FF] flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="inline-flex items-center gap-2 font-semibold text-[#1C1635] truncate">
                        <FileText className="w-3.5 h-3.5 text-[#5B3FD9] shrink-0" />
                        <span className="truncate">{f.name}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setQueuedFiles((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="text-[#C8461E] hover:text-red-700 cursor-pointer shrink-0"
                        aria-label={`Remove ${f.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-3 shadow-sm">
              <h2 className="text-sm font-extrabold text-[#1C1635]">
                4. Who Is Allowed to Use This Agent?
              </h2>
              <p className="text-xs text-[#5F5A75]">
                Pick which roles in your organization can run this agent.
              </p>
              <div className="space-y-2">
                {ROLE_OPTIONS.map((r) => (
                  <label
                    key={r.value}
                    className="p-2.5 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE] flex items-center justify-between gap-3 text-xs cursor-pointer hover:border-[#B4A7EB]"
                  >
                    <span className="flex items-center gap-2.5 font-bold text-[#1C1635]">
                      <input
                        type="checkbox"
                        checked={allowedRoles.includes(r.value)}
                        onChange={() => toggleRole(r.value)}
                        className="accent-[#5B3FD9]"
                      />
                      {r.label}
                    </span>
                    <span className="text-[11px] text-[#7E769B]">{r.hint}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
