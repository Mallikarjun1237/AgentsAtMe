import { useEffect, useState } from "react";
import {
  Activity,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  FileLock2,
  FileSpreadsheet,
  FileText,
  History,
  Layers,
  PauseCircle,
  Play,
  PlayCircle,
  RotateCcw,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Workflow,
  XCircle,
} from "lucide-react";
import { apiFetch } from "../api";
import type {
  AgentDSLSpec,
  AgentDetailPayload,
  Department,
  User,
} from "../types";
import {
  ROLE_OPTIONS,
  explainWorkflowStep,
  formatRoleList,
  formatShortDate,
  statusBadgeInfo,
} from "../utils/agentHelpers";
import { AgentFlowCanvas } from "./AgentFlowCanvas";
import { PageSkeleton } from "./PageSkeleton";

type SubTab = "playground" | "knowledge" | "workflow" | "analytics" | "it_review";

interface Props {
  agentId: string;
  currentUser: User;
  departments: Department[];
  initialSubTab?: SubTab;
  onBackToAgents: () => void;
  onWorkspaceChanged: () => Promise<void>;
}

export function AgentDetailPage({
  agentId,
  currentUser: _currentUser,
  departments,
  initialSubTab = "playground",
  onBackToAgents,
  onWorkspaceChanged,
}: Props) {
  const [subTab, setSubTab] = useState<SubTab>(initialSubTab);
  const [detail, setDetail] = useState<AgentDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [verifiers, setVerifiers] = useState<User[]>([]);
  const [bannerMsg, setBannerMsg] = useState("");
  const [bannerErr, setBannerErr] = useState("");

  // Playground state
  const [query, setQuery] = useState("");
  const [running, setRunning] = useState(false);
  const [latestRun, setLatestRun] = useState<any>(null);

  // Knowledge state
  const [uploading, setUploading] = useState(false);
  const [useDistributed, setUseDistributed] = useState(false);
  const [kbQuery, setKbQuery] = useState("");
  const [kbHits, setKbHits] = useState<any[]>([]);
  const [sqlInput, setSqlInput] = useState("");
  const [sqlResult, setSqlResult] = useState<any>(null);

  // Edit / Redeploy state
  const [editMode, setEditMode] = useState<"easy" | "canvas">("easy");
  const [editSpec, setEditSpec] = useState<AgentDSLSpec | null>(null);
  const [editPurpose, setEditPurpose] = useState("");
  const [editRoles, setEditRoles] = useState<string[]>([]);
  const [commitNote, setCommitNote] = useState("");
  const [savingVersion, setSavingVersion] = useState(false);

  // IT Review state
  const [builderNote, setBuilderNote] = useState("");
  const [selectedVerifierId, setSelectedVerifierId] = useState("");
  const [submittingIt, setSubmittingIt] = useState(false);
  const [sharePath, setSharePath] = useState("");
  const [copiedLink, setCopiedLink] = useState(false);

  async function loadDetail() {
    setLoading(true);
    try {
      const [d, v] = await Promise.all([
        apiFetch<AgentDetailPayload>(`/api/studio/agents/${agentId}`),
        apiFetch<User[]>("/api/org/verifiers").catch(() => []),
      ]);
      setDetail(d);
      setVerifiers(v);
      if (d.agent.active_version) {
        setEditSpec({ ...d.agent.active_version.spec, isolated_knowledge: true });
      }
      setEditPurpose(d.agent.purpose || d.agent.description || "");
      setEditRoles(d.agent.allowed_roles || []);
      if (d.tables.length > 0 && !sqlInput) {
        setSqlInput(`SELECT * FROM "${d.tables[0].table_name}" LIMIT 15`);
      }
      if (!latestRun && d.recent_runs.length > 0) {
        setLatestRun(d.recent_runs[0]);
      }
      if (v.length > 0 && !selectedVerifierId) {
        const dedicated = v.find((u) => u.role === "IT_Security_Officer") || v[0];
        setSelectedVerifierId(dedicated.id);
      }
    } catch (err: any) {
      setBannerErr(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setLatestRun(null);
    setSharePath("");
    setBannerMsg("");
    setBannerErr("");
    loadDetail();
  }, [agentId]);

  // Poll distributed files if any file is still processing on LAN workers
  useEffect(() => {
    if (!detail) return;
    const pending = detail.knowledge_files.filter((f) => f.status === "processing");
    if (pending.length === 0) return;
    const timer = setInterval(async () => {
      for (const f of pending) {
        try {
          const st = await apiFetch<any>(`/api/knowledge/files/${f.id}/job-status`);
          if (st.status === "indexed") {
            await loadDetail();
            break;
          }
        } catch {
          // ignore poll transient errors
        }
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [detail]);

  if (loading && !detail) {
    return <PageSkeleton variant="agent_detail" />;
  }

  if (!detail) {
    return (
      <div className="max-w-3xl mx-auto bg-white border border-[#E5E0EE] rounded-3xl p-8 text-center space-y-4">
        <div className="text-lg font-bold text-[#1C1635]">Agent not found</div>
        <p className="text-xs text-[#5F5A75]">{bannerErr || "Unable to load this agent."}</p>
        <button
          onClick={onBackToAgents}
          className="px-4 py-2 rounded-xl bg-[#5B3FD9] text-white text-xs font-bold cursor-pointer"
        >
          ← Back to My Agents
        </button>
      </div>
    );
  }

  const { agent, versions, knowledge_files, tables, analytics, recent_runs, approvals, security_reports } = detail;
  const badge = statusBadgeInfo(agent.status, agent.is_available ?? true);
  const latestItReport = security_reports[0] || null;
  const deptName =
    agent.department_name ||
    departments.find((d) => d.id === agent.department_id)?.name ||
    "Workspace";

  async function toggleAvailability() {
    setBannerErr("");
    setBannerMsg("");
    try {
      const nextAvailable = !(agent.is_available ?? true);
      await apiFetch(`/api/studio/agents/${agent.id}/settings`, {
        method: "PATCH",
        body: JSON.stringify({ is_available: nextAvailable }),
      });
      setBannerMsg(
        nextAvailable
          ? `${agent.name} is now active and available for allowed team members.`
          : `${agent.name} is now paused—staff cannot run it until you resume.`
      );
      await loadDetail();
      await onWorkspaceChanged();
    } catch (err: any) {
      setBannerErr(err.message);
    }
  }

  async function runPlayground(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setRunning(true);
    setBannerErr("");
    setBannerMsg("");
    try {
      const res = await apiFetch<{ run: any }>(`/api/runtime/agents/${agent.id}/run`, {
        method: "POST",
        body: JSON.stringify({ query }),
      });
      setLatestRun(res.run);
      await loadDetail();
      await onWorkspaceChanged();
    } catch (err: any) {
      setBannerErr(err.message);
    } finally {
      setRunning(false);
    }
  }

  async function decideApproval(approvalId: string, decision: "approved" | "rejected") {
    setBannerErr("");
    try {
      const res = await apiFetch<{ run: any }>(`/api/runtime/approvals/${approvalId}/decide`, {
        method: "POST",
        body: JSON.stringify({
          decision,
          review_note: decision === "approved" ? "Approved in Agent Playground" : "Rejected in Agent Playground",
        }),
      });
      setLatestRun(res.run);
      await loadDetail();
    } catch (err: any) {
      setBannerErr(err.message);
    }
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setBannerErr("");
    setBannerMsg("");
    try {
      for (const file of Array.from(fileList)) {
        const fd = new FormData();
        fd.append("agent_id", agent.id);
        fd.append("department_id", agent.department_id);
        fd.append("file", file);
        const endpoint = useDistributed
          ? "/api/knowledge/upload-distributed"
          : "/api/knowledge/upload";
        const res = await apiFetch<{ deduplicated: boolean; file: any }>(endpoint, {
          method: "POST",
          body: fd,
        });
        setBannerMsg(
          res.deduplicated
            ? `${res.file.filename} is already inside ${agent.name}'s private folder.`
            : `Added "${res.file.filename}" strictly to ${agent.name}'s private knowledge base.`
        );
      }
      await loadDetail();
      await onWorkspaceChanged();
    } catch (err: any) {
      setBannerErr(err.message);
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  }

  async function deletePrivateFile(fileId: string, filename: string) {
    setBannerErr("");
    setBannerMsg("");
    try {
      await apiFetch(`/api/knowledge/files/${fileId}`, { method: "DELETE" });
      setBannerMsg(`Removed "${filename}" from ${agent.name}.`);
      await loadDetail();
      await onWorkspaceChanged();
    } catch (err: any) {
      setBannerErr(err.message);
    }
  }

  async function runPrivateSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!kbQuery.trim()) return;
    try {
      const res = await apiFetch<{ hits: any[] }>("/api/knowledge/search", {
        method: "POST",
        body: JSON.stringify({
          department_id: agent.department_id,
          agent_id: agent.id,
          query: kbQuery,
          top_k: 5,
        }),
      });
      setKbHits(res.hits);
    } catch (err: any) {
      setBannerErr(err.message);
    }
  }

  async function runPrivateSql(e: React.FormEvent) {
    e.preventDefault();
    if (!sqlInput.trim()) return;
    setBannerErr("");
    try {
      const res = await apiFetch("/api/knowledge/sql", {
        method: "POST",
        body: JSON.stringify({
          department_id: agent.department_id,
          agent_id: agent.id,
          sql: sqlInput,
        }),
      });
      setSqlResult(res);
    } catch (err: any) {
      setBannerErr(err.message);
    }
  }

  async function saveAndRedeploy() {
    if (!editSpec) return;
    setSavingVersion(true);
    setBannerErr("");
    setBannerMsg("");
    try {
      await apiFetch(`/api/studio/agents/${agent.id}`, {
        method: "PUT",
        body: JSON.stringify({
          template_id: agent.template_id,
          spec: { ...editSpec, isolated_knowledge: true },
          purpose: editPurpose,
          allowed_roles: editRoles,
          commit_message: commitNote.trim() || "Updated & redeployed from agent workspace",
        }),
      });
      setCommitNote("");
      setBannerMsg(
        "Saved and redeployed a new version! Note: changes to logic reset IT status so IT can re-verify if needed."
      );
      await loadDetail();
      await onWorkspaceChanged();
    } catch (err: any) {
      setBannerErr(err.message);
    } finally {
      setSavingVersion(false);
    }
  }

  async function savePermissionsOnly() {
    setBannerErr("");
    setBannerMsg("");
    try {
      await apiFetch(`/api/studio/agents/${agent.id}/settings`, {
        method: "PATCH",
        body: JSON.stringify({
          purpose: editPurpose,
          allowed_roles: editRoles,
        }),
      });
      setBannerMsg("Updated agent purpose and allowed audience cleanly.");
      await loadDetail();
      await onWorkspaceChanged();
    } catch (err: any) {
      setBannerErr(err.message);
    }
  }

  async function rollbackToVersion(versionNum: number) {
    setBannerErr("");
    setBannerMsg("");
    try {
      await apiFetch(`/api/studio/agents/${agent.id}/rollback`, {
        method: "POST",
        body: JSON.stringify({
          target_version_number: versionNum,
          reason: `Restored v${versionNum} from agent workspace`,
        }),
      });
      setBannerMsg(`Restored snapshot v${versionNum} as a brand-new active version.`);
      await loadDetail();
      await onWorkspaceChanged();
    } catch (err: any) {
      setBannerErr(err.message);
    }
  }

  async function submitToItVerifier() {
    setSubmittingIt(true);
    setBannerErr("");
    setBannerMsg("");
    try {
      const res = await apiFetch<{ report: any; review_path: string }>(
        `/api/studio/agents/${agent.id}/submit-it-review`,
        {
          method: "POST",
          body: JSON.stringify({
            builder_note: builderNote,
            assigned_to_user_id: selectedVerifierId || null,
          }),
        }
      );
      setSharePath(res.review_path);
      setBannerMsg(
        res.report.overall_passed
          ? "Pre-flight safety checks passed! Sent to IT Verifier for final approval."
          : "Automated safety scan flagged an item—review details below before IT approval."
      );
      await loadDetail();
      await onWorkspaceChanged();
    } catch (err: any) {
      setBannerErr(err.message);
    } finally {
      setSubmittingIt(false);
    }
  }

  function copyReviewLink() {
    const fullUrl =
      typeof window !== "undefined" ? `${window.location.origin}${sharePath || `/it?agent=${agent.id}`}` : sharePath;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(fullUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    }
  }

  const pendingApprovals = approvals.filter((a) => a.status === "pending");

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Top Hero Header & Plain-English Ownership Summary */}
      <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-5 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <button
              type="button"
              onClick={onBackToAgents}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#5B3FD9] hover:text-[#FF6B3D] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to My Agents
            </button>

            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl sm:text-3xl font-extrabold text-[#1C1635] tracking-tight truncate">
                {agent.name}
              </h1>
              <span className={`text-xs font-bold px-3 py-1 rounded-full border ${badge.classes}`}>
                {badge.label}
              </span>
              <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-[#EFEAFF] text-[#5B3FD9]">
                v{agent.active_version?.version_number || 1}
              </span>
              <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-[#FAF8F5] border border-[#E5E0EE] text-[#463B70]">
                {deptName}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={toggleAvailability}
              className={`px-4 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition ${
                agent.is_available !== false
                  ? "bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-amber-50 hover:border-amber-200 hover:text-amber-800"
                  : "bg-amber-50 border-amber-200 text-amber-800 hover:bg-emerald-50 hover:border-emerald-200 hover:text-emerald-700"
              }`}
            >
              {agent.is_available !== false ? (
                <>
                  <PauseCircle className="w-3.5 h-3.5" />
                  Available (Click to Pause)
                </>
              ) : (
                <>
                  <PlayCircle className="w-3.5 h-3.5" />
                  Paused (Click to Resume)
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setSubTab("it_review")}
              className="px-4 py-2 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-xs font-bold border-b-2 border-[#C8431A] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              Send to IT Verifier
            </button>
          </div>
        </div>

        {/* Plain-English At-a-Glance Answer Strip */}
        <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-2 border-t border-[#F0ECF8] text-xs">
          <div className="p-3 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE]">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#7E769B]">
              Why It Was Made
            </div>
            <div className="font-semibold text-[#1C1635] mt-1 line-clamp-2">
              {agent.purpose || agent.description || "Custom team assistant"}
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE]">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#7E769B]">
              Created By & When
            </div>
            <div className="font-semibold text-[#1C1635] mt-1">
              {agent.creator_name || "Workspace Owner"}
            </div>
            <div className="text-[11px] text-[#5F5A75]">{formatShortDate(agent.created_at)}</div>
          </div>

          <div className="p-3 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE]">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#7E769B]">
              IT Approval Status
            </div>
            {agent.approved_at ? (
              <>
                <div className="font-semibold text-emerald-700 mt-1">
                  Approved by {agent.approver_name || "IT Officer"}
                </div>
                <div className="text-[11px] text-[#5F5A75]">
                  {formatShortDate(agent.approved_at)}
                </div>
              </>
            ) : (
              <div className="font-semibold text-[#463B70] mt-1">
                {agent.status === "pending_it_review"
                  ? "Waiting on IT Verifier"
                  : "Not approved yet (Testing)"}
              </div>
            )}
          </div>

          <div className="p-3 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE]">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#7E769B]">
              Available To Use?
            </div>
            <div
              className={`font-bold mt-1 ${
                agent.is_available !== false ? "text-emerald-700" : "text-amber-700"
              }`}
            >
              {agent.is_available !== false ? "Yes — Active Now" : "Paused by Owner"}
            </div>
            <div className="text-[11px] text-[#5F5A75]">
              {knowledge_files.length} private file{knowledge_files.length === 1 ? "" : "s"}
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE]">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#7E769B]">
              Who Can Use It
            </div>
            <div className="font-semibold text-[#1C1635] mt-1 line-clamp-2">
              {formatRoleList(agent.allowed_roles)}
            </div>
          </div>
        </div>

        {/* Sub-navigation tabs */}
        <div className="flex flex-wrap gap-2 pt-1">
          {(
            [
              ["playground", "Playground", Play],
              ["knowledge", `Private Knowledge (${knowledge_files.length})`, FileLock2],
              ["workflow", "How It Works & Edit", Workflow],
              ["analytics", `Analytics (${analytics.total_runs})`, Activity],
              ["it_review", "IT Verification Gate", ShieldCheck],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
                subTab === id
                  ? "bg-[#5B3FD9] text-white shadow-sm"
                  : "bg-[#EFEAFF] hover:bg-[#E4DCFF] text-[#4A30B8]"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {bannerErr && (
        <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">
          {bannerErr}
        </div>
      )}
      {bannerMsg && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-semibold">
          {bannerMsg}
        </div>
      )}

      {/* SUBTAB 1: PLAYGROUND */}
      {subTab === "playground" && (
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-extrabold text-[#1C1635]">
                  Try {agent.name} Live
                </h2>
                <p className="text-xs text-[#5F5A75] mt-0.5">
                  Reads strictly from this agent's {knowledge_files.length} private file
                  {knowledge_files.length === 1 ? "" : "s"} on your local computers.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSubTab("knowledge")}
                className="px-3 py-1.5 rounded-xl bg-[#EFEAFF] hover:bg-[#E4DCFF] text-[#4A30B8] text-xs font-bold shrink-0 cursor-pointer"
              >
                Manage Files
              </button>
            </div>

            {knowledge_files.length === 0 && (
              <div className="p-4 rounded-2xl bg-[#FFF0EA] border border-[#FFD1C2] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="text-[#7D2B12]">
                  <strong>No files attached to {agent.name} yet.</strong> Upload PDFs, Word docs, or spreadsheets into its Private Knowledge folder so it can answer with real facts.
                </div>
                <button
                  type="button"
                  onClick={() => setSubTab("knowledge")}
                  className="px-3.5 py-2 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white font-bold shrink-0 cursor-pointer"
                >
                  + Add Private Files
                </button>
              </div>
            )}

            <form onSubmit={runPlayground} className="space-y-3">
              <textarea
                rows={3}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Ask ${agent.name} a question about its uploaded documents or spreadsheet numbers...`}
                className="w-full px-4 py-3 rounded-2xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                {tables.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setQuery(
                        `Check table ${tables[0].table_name} totals and summarize any uploaded policy rules`
                      )
                    }
                    className="text-[11px] font-bold px-3 py-1.5 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE] text-[#4A30B8] hover:border-[#5B3FD9] cursor-pointer"
                  >
                    Try sample: Check {tables[0].table_name}
                  </button>
                )}
                <button
                  type="submit"
                  disabled={running || !query.trim() || agent.is_available === false}
                  className="ml-auto px-5 py-2.5 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-xs font-bold border-b-2 border-[#C8431A] inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  {running ? "Running Locally..." : "Run Agent"}
                </button>
              </div>
            </form>

            {latestRun && (
              <div className="pt-4 border-t border-[#F0ECF8] space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#5F5A75]">
                    Latest Result
                  </span>
                  <span
                    className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                      latestRun.status === "completed"
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : latestRun.status === "awaiting_approval"
                          ? "bg-[#FFF0EA] text-[#C8461E] border-[#FFD1C2]"
                          : "bg-red-50 text-red-700 border-red-200"
                    }`}
                  >
                    {latestRun.status === "awaiting_approval"
                      ? "Waiting for Human Approval"
                      : latestRun.status}
                  </span>
                </div>

                <div className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] text-sm text-[#1C1635] whitespace-pre-wrap leading-relaxed">
                  {latestRun.output?.answer}
                </div>

                {latestRun.checkpoint?.trace && latestRun.checkpoint.trace.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#7E769B]">
                      Steps Executed
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {latestRun.checkpoint.trace.map((step: any, i: number) => (
                        <span
                          key={i}
                          className="text-[11px] px-2.5 py-1 rounded-lg bg-[#EFEAFF] text-[#4A30B8] font-semibold"
                        >
                          {i + 1}. {step.label} ({step.detail})
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {latestRun.citations && latestRun.citations.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#7E769B]">
                      Verified Local Proof ({latestRun.citations.length})
                    </div>
                    {latestRun.citations.map((c: any, idx: number) => (
                      <div
                        key={idx}
                        className="p-3 rounded-xl bg-white border border-[#E5E0EE] text-xs space-y-1"
                      >
                        {c.type === "document" ? (
                          <>
                            <div className="font-bold text-[#5B3FD9]">
                              {c.filename} — Page {c.page_number}
                            </div>
                            <div className="text-[#463B70]">{c.snippet}</div>
                          </>
                        ) : (
                          <>
                            <div className="font-bold text-emerald-700 font-mono">
                              Exact SQL: {c.sql}
                            </div>
                            <div className="text-[#463B70] font-mono text-[11px]">
                              {JSON.stringify(c.rows_preview)}
                            </div>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right: Approval Queue + Quick Info */}
          <div className="lg:col-span-5 space-y-5">
            <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-3 shadow-sm">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-[#1C1635]">
                  Human Sign-Off Requests ({pendingApprovals.length})
                </h3>
                <Clock className="w-4 h-4 text-[#FF6B3D]" />
              </div>
              {pendingApprovals.length === 0 ? (
                <p className="text-xs text-[#5F5A75]">
                  No runs waiting for approval right now. Enable "Pause for human approval" under Edit if you want managers to sign off before results finalize.
                </p>
              ) : (
                <div className="space-y-3">
                  {pendingApprovals.map((a) => (
                    <div
                      key={a.id}
                      className="p-4 rounded-2xl bg-[#FFF0EA] border border-[#FFD1C2] space-y-2.5 text-xs"
                    >
                      <div className="font-bold text-[#7D2B12]">{a.reason}</div>
                      <div className="p-2.5 rounded-xl bg-white text-[#1C1635]">
                        <strong>Question:</strong> {a.proposed_action?.query}
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => decideApproval(a.id, "approved")}
                          className="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer"
                        >
                          Approve Result
                        </button>
                        <button
                          type="button"
                          onClick={() => decideApproval(a.id, "rejected")}
                          className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold cursor-pointer"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-3 shadow-sm">
              <h3 className="text-sm font-extrabold text-[#1C1635]">Private Data Isolation</h3>
              <p className="text-xs text-[#5F5A75] leading-relaxed">
                This Playground queries <strong>only</strong> the files uploaded to <strong>{agent.name}</strong>. Other deployed agents in {deptName} cannot see these files or tables.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setSubTab("knowledge")}
                  className="px-3.5 py-2 rounded-xl bg-[#EFEAFF] hover:bg-[#E4DCFF] text-[#4A30B8] text-xs font-bold cursor-pointer"
                >
                  Open Private Knowledge ({knowledge_files.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSubTab("workflow")}
                  className="px-3.5 py-2 rounded-xl bg-[#FAF8F5] hover:bg-[#EFEAFF] border border-[#E5E0EE] text-[#1C1635] text-xs font-bold cursor-pointer"
                >
                  Edit & Redeploy
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 2: PRIVATE KNOWLEDGE (STRICTLY PER-AGENT) */}
      {subTab === "knowledge" && (
        <div className="space-y-6">
          <div className="bg-[#EFEAFF] border border-[#DDD3FF] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs text-[#3F2B96]">
              <FileLock2 className="w-4 h-4 text-[#5B3FD9] shrink-0 mt-0.5" />
              <div>
                <strong>Isolated Knowledge Vault for {agent.name}:</strong> Every PDF, Word file, CSV, or Excel workbook you add here belongs solely to this agent—even after deployment.
              </div>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-bold text-[#4A30B8] shrink-0 cursor-pointer">
              <input
                type="checkbox"
                checked={useDistributed}
                onChange={(e) => setUseDistributed(e.target.checked)}
                className="accent-[#5B3FD9]"
              />
              Split large PDFs across LAN PCs
            </label>
          </div>

          <div className="grid lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4 shadow-sm">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-extrabold text-[#1C1635]">
                  Upload Documents & Spreadsheets
                </h2>
                <label className="px-4 py-2 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-xs font-bold border-b-2 border-[#C8431A] inline-flex items-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  {uploading ? "Uploading..." : "Add Private Files"}
                  <input
                    type="file"
                    multiple
                    disabled={uploading}
                    accept=".pdf,.docx,.txt,.md,.csv,.xlsx"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
              </div>

              {knowledge_files.length === 0 ? (
                <div className="p-6 rounded-2xl border-2 border-dashed border-[#DDD3FF] bg-[#FAF8F5] text-center text-xs text-[#5F5A75]">
                  No files uploaded to {agent.name} yet. Click "Add Private Files" above to feed it documents or spreadsheets.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {knowledge_files.map((f) => (
                    <div
                      key={f.id}
                      className="p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {f.duckdb_table ? (
                          <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                        ) : (
                          <FileText className="w-4 h-4 text-[#5B3FD9] shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="font-bold text-[#1C1635] truncate">{f.filename}</div>
                          <div className="text-[11px] text-[#5F5A75]">
                            {f.duckdb_table
                              ? `Table "${f.duckdb_table}" (${f.row_count} rows)`
                              : f.status === "processing"
                                ? "Processing across LAN workers..."
                                : `${f.chunk_count} searchable sections`}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => deletePrivateFile(f.id, f.filename)}
                        className="p-2 rounded-xl hover:bg-red-50 text-[#C8461E] cursor-pointer shrink-0"
                        title="Remove file from this agent"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Search private docs */}
              <form onSubmit={runPrivateSearch} className="pt-3 border-t border-[#F0ECF8] space-y-2">
                <div className="text-xs font-bold text-[#463B70]">
                  Test Search Inside {agent.name}'s Documents
                </div>
                <div className="flex gap-2">
                  <input
                    value={kbQuery}
                    onChange={(e) => setKbQuery(e.target.value)}
                    placeholder="Type any keyword or policy rule..."
                    className="flex-1 px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-xs text-[#1C1635]"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-[#5B3FD9] text-white text-xs font-bold cursor-pointer"
                  >
                    Search
                  </button>
                </div>
                {kbHits.map((h, i) => (
                  <div key={i} className="p-2.5 rounded-xl bg-[#EFEAFF] text-xs text-[#1C1635]">
                    <div className="font-bold text-[#5B3FD9]">
                      {h.filename} (Page {h.page_number})
                    </div>
                    <div className="text-[#463B70] mt-0.5">{h.snippet}</div>
                  </div>
                ))}
              </form>
            </div>

            <div className="lg:col-span-6 bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4 shadow-sm">
              <div className="flex items-center gap-2 text-sm font-extrabold text-[#1C1635]">
                <Database className="w-4 h-4 text-emerald-600" />
                Private Spreadsheet Tables ({tables.length})
              </div>

              {tables.length === 0 ? (
                <div className="p-6 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] text-xs text-[#5F5A75]">
                  Upload any `.csv` or `.xlsx` file to inspect exact columns and run verified read-only queries strictly for this agent.
                </div>
              ) : (
                <>
                  <div className="space-y-2">
                    {tables.map((t) => (
                      <div
                        key={t.table_name}
                        className="p-3 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] text-xs"
                      >
                        <div className="font-bold text-[#1C1635] flex items-center justify-between">
                          <span>{t.table_name}</span>
                          <span className="text-emerald-700">{t.row_count} rows</span>
                        </div>
                        <div className="text-[11px] text-[#5F5A75] mt-1">
                          Columns: {t.columns.map((c) => `${c.column} (${c.type})`).join(", ")}
                        </div>
                      </div>
                    ))}
                  </div>

                  <form onSubmit={runPrivateSql} className="space-y-2">
                    <textarea
                      rows={2}
                      value={sqlInput}
                      onChange={(e) => setSqlInput(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] font-mono text-xs text-[#1C1635]"
                    />
                    <button
                      type="submit"
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                    >
                      Run Exact Spreadsheet Check
                    </button>
                  </form>

                  {sqlResult && (
                    <div className="overflow-x-auto rounded-xl border border-[#E5E0EE] max-h-56">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[#EFEAFF] text-[#4A30B8]">
                          <tr>
                            {sqlResult.columns.map((col: string) => (
                              <th key={col} className="py-2 px-3">
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F0ECF8]">
                          {sqlResult.rows.map((r: any, idx: number) => (
                            <tr key={idx}>
                              {sqlResult.columns.map((col: string) => (
                                <td key={col} className="py-1.5 px-3 text-[#1C1635]">
                                  {String(r[col] ?? "")}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 3: HOW IT WORKS + EDIT / REDEPLOY + ACCESS */}
      {subTab === "workflow" && editSpec && (
        <div className="space-y-6">
          {/* Plain-English How It Works */}
          <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4 shadow-sm">
            <h2 className="text-base font-extrabold text-[#1C1635]">
              How {agent.name} Works (Step by Step)
            </h2>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {editSpec.nodes.map((node, idx) => {
                const info = explainWorkflowStep(node.node_type, node.label);
                return (
                  <div
                    key={node.id}
                    className={`p-4 rounded-2xl border space-y-1.5 ${info.accent}`}
                  >
                    <div className="text-[11px] font-extrabold uppercase tracking-wider">
                      Step {idx + 1}
                    </div>
                    <div className="font-bold text-sm text-[#1C1635]">{info.stepTitle}</div>
                    <p className="text-xs text-[#463B70] leading-relaxed">{info.plainSummary}</p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Edit & Redeploy */}
          <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-5 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold text-[#1C1635]">
                  Edit Configuration & Redeploy New Version
                </h2>
                <p className="text-xs text-[#5F5A75] mt-0.5">
                  Every save keeps full snapshot history so you can roll back to any version in one click.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <div className="bg-[#EFEAFF] border border-[#DDD3FF] p-1 rounded-xl flex">
                  <button
                    type="button"
                    onClick={() => setEditMode("easy")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                      editMode === "easy" ? "bg-[#5B3FD9] text-white" : "text-[#463B70]"
                    }`}
                  >
                    Easy Editor
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditMode("canvas")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                      editMode === "canvas" ? "bg-[#5B3FD9] text-white" : "text-[#463B70]"
                    }`}
                  >
                    Visual Canvas
                  </button>
                </div>
                <button
                  type="button"
                  disabled={savingVersion}
                  onClick={saveAndRedeploy}
                  className="px-4 py-2 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-xs font-bold border-b-2 border-[#C8431A] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Layers className="w-3.5 h-3.5" />
                  {savingVersion ? "Redeploying..." : "Save & Redeploy"}
                </button>
              </div>
            </div>

            {editMode === "canvas" ? (
              <AgentFlowCanvas
                spec={editSpec}
                onChange={(nodes, edges) => setEditSpec({ ...editSpec, nodes, edges })}
              />
            ) : (
              <div className="grid md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-[#463B70] mb-1">Agent Name</label>
                  <input
                    value={editSpec.name}
                    onChange={(e) => setEditSpec({ ...editSpec, name: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#463B70] mb-1">Local Model</label>
                  <select
                    value={editSpec.model_preference}
                    onChange={(e) =>
                      setEditSpec({ ...editSpec, model_preference: e.target.value })
                    }
                    className="w-full px-3.5 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635]"
                  >
                    <option value="gemma4:4b">gemma4:4b (3.5 GB — Fast)</option>
                    <option value="qwen3:8b">qwen3:8b (6 GB — Balanced)</option>
                    <option value="qwen3:14b">qwen3:14b (10.5 GB — Deep Reasoning)</option>
                    <option value="llama3.2:3b">llama3.2:3b (3 GB — Light)</option>
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-bold text-[#463B70] mb-1">
                    Why Was This Agent Made?
                  </label>
                  <input
                    value={editPurpose}
                    onChange={(e) => {
                      setEditPurpose(e.target.value);
                      setEditSpec({ ...editSpec, description: e.target.value });
                    }}
                    className="w-full px-3.5 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635]"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-bold text-[#463B70] mb-1">
                    Instructions
                  </label>
                  <textarea
                    rows={4}
                    value={editSpec.system_instructions}
                    onChange={(e) =>
                      setEditSpec({ ...editSpec, system_instructions: e.target.value })
                    }
                    className="w-full px-3.5 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#463B70] mb-1">
                    What Changed in This Update?
                  </label>
                  <input
                    value={commitNote}
                    onChange={(e) => setCommitNote(e.target.value)}
                    placeholder="e.g. Updated GST check instructions"
                    className="w-full px-3.5 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-xs text-[#1C1635]"
                  />
                </div>
                <div className="flex flex-col justify-end space-y-2 text-xs">
                  <label className="flex items-center gap-2 font-semibold text-[#1C1635] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editSpec.require_citations}
                      onChange={(e) =>
                        setEditSpec({ ...editSpec, require_citations: e.target.checked })
                      }
                      className="accent-[#5B3FD9]"
                    />
                    Always show source citations
                  </label>
                  <label className="flex items-center gap-2 font-semibold text-[#C8461E] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editSpec.require_human_approval}
                      onChange={(e) =>
                        setEditSpec({ ...editSpec, require_human_approval: e.target.checked })
                      }
                      className="accent-[#FF6B3D]"
                    />
                    Require human sign-off before finalizing
                  </label>
                </div>
              </div>
            )}
          </div>

          {/* Who Can Use It + Version Snapshots */}
          <div className="grid lg:grid-cols-2 gap-6">
            <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4 shadow-sm">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-[#1C1635] flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#5B3FD9]" />
                  Who Is Allowed to Use This Agent?
                </h3>
                <button
                  type="button"
                  onClick={savePermissionsOnly}
                  className="px-3.5 py-1.5 rounded-xl bg-[#5B3FD9] hover:bg-[#4A30B8] text-white text-xs font-bold cursor-pointer"
                >
                  Save Audience
                </button>
              </div>
              <div className="space-y-2">
                {ROLE_OPTIONS.map((r) => (
                  <label
                    key={r.value}
                    className="p-2.5 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE] flex items-center justify-between text-xs cursor-pointer"
                  >
                    <span className="flex items-center gap-2 font-bold text-[#1C1635]">
                      <input
                        type="checkbox"
                        checked={editRoles.includes(r.value)}
                        onChange={() =>
                          setEditRoles((prev) =>
                            prev.includes(r.value)
                              ? prev.filter((x) => x !== r.value)
                              : [...prev, r.value]
                          )
                        }
                        className="accent-[#5B3FD9]"
                      />
                      {r.label}
                    </span>
                    <span className="text-[11px] text-[#7E769B]">{r.hint}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-3 shadow-sm">
              <h3 className="text-sm font-extrabold text-[#1C1635] flex items-center gap-2">
                <History className="w-4 h-4 text-[#FF6B3D]" />
                Saved Versions & Rollback ({versions.length})
              </h3>
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {versions.map((v) => (
                  <div
                    key={v.id}
                    className="p-3 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE] flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-[#1C1635]">
                        v{v.version_number} {v.id === agent.active_version_id ? "• Active" : ""}{" "}
                        {v.it_certified ? "• IT Approved" : ""}
                      </div>
                      <div className="text-[#5F5A75] truncate">{v.diff_summary}</div>
                    </div>
                    {v.id !== agent.active_version_id && (
                      <button
                        type="button"
                        onClick={() => rollbackToVersion(v.version_number)}
                        className="px-2.5 py-1 rounded-lg bg-[#EFEAFF] hover:bg-[#5B3FD9] hover:text-white text-[#4A30B8] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Restore
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 4: ANALYTICS */}
      {subTab === "analytics" && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              ["Total Runs", analytics.total_runs],
              ["Completed", analytics.completed_runs],
              ["Awaiting / Blocked", analytics.awaiting_approval_runs + analytics.failed_runs],
              ["Citations Served", analytics.total_citations],
              ["Avg Step (ms)", analytics.avg_step_ms],
              ["Private Files", analytics.total_knowledge_files],
            ].map(([label, val]) => (
              <div key={String(label)} className="bg-white border border-[#E5E0EE] rounded-2xl p-4 shadow-sm">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#7E769B]">
                  {label}
                </div>
                <div className="text-2xl font-extrabold text-[#1C1635] mt-1">{val}</div>
              </div>
            ))}
          </div>

          <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-3 shadow-sm">
            <h2 className="text-base font-extrabold text-[#1C1635]">Recent Run Activity</h2>
            {recent_runs.length === 0 ? (
              <div className="p-6 rounded-2xl bg-[#FAF8F5] text-xs text-[#5F5A75] text-center">
                No runs recorded yet. Try asking a question inside the Playground tab!
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#FAF8F5] text-[#4A30B8] border-b border-[#E5E0EE]">
                    <tr>
                      <th className="py-2.5 px-3">Run By</th>
                      <th className="py-2.5 px-3">Question</th>
                      <th className="py-2.5 px-3">Outcome</th>
                      <th className="py-2.5 px-3">Citations</th>
                      <th className="py-2.5 px-3">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0ECF8]">
                    {recent_runs.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2.5 px-3 font-semibold text-[#1C1635]">
                          {r.triggered_by_name}
                        </td>
                        <td className="py-2.5 px-3 text-[#463B70] max-w-xs truncate">
                          {r.input?.query}
                        </td>
                        <td className="py-2.5 px-3 font-bold text-[#5B3FD9]">{r.status}</td>
                        <td className="py-2.5 px-3 text-[#5F5A75]">{r.citations?.length || 0}</td>
                        <td className="py-2.5 px-3 text-[#5F5A75]">{formatShortDate(r.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBTAB 5: SEND TO IT VERIFIER */}
      {subTab === "it_review" && (
        <div className="space-y-6">
          {/* Clear 3-step explanation */}
          <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4 shadow-sm">
            <h2 className="text-base font-extrabold text-[#1C1635]">
              How IT Approval Works Before Wide Rollout
            </h2>
            <div className="grid md:grid-cols-3 gap-3 text-xs">
              <div className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] space-y-1">
                <div className="font-bold text-[#5B3FD9]">1. Pre-Flight Safety Check</div>
                <p className="text-[#5F5A75]">
                  AgentsAtMe automatically checks zero-external-URL rules, prompt injection blocks, and hardware RAM fit.
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] space-y-1">
                <div className="font-bold text-[#FF6B3D]">2. Send to Your IT Verifier</div>
                <p className="text-[#5F5A75]">
                  Assign an IT officer (or copy the direct review link) so your IT team inspects this agent's files & workflow.
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] space-y-1">
                <div className="font-bold text-emerald-700">3. Certified & Marked Live</div>
                <p className="text-[#5F5A75]">
                  Once IT clicks Approve, a permanent SHA-256 stamp records who verified it and unlocks full trust for your team.
                </p>
              </div>
            </div>

            <div className="grid lg:grid-cols-12 gap-5 pt-3 border-t border-[#F0ECF8]">
              <div className="lg:col-span-7 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-[#463B70]">
                    Choose IT Department Verifier
                  </label>
                  <span className="text-[11px] font-semibold text-[#7E769B]">
                    Reviewed inside dedicated IT Portal (<code className="font-mono">/it</code>)
                  </span>
                </div>

                <select
                  value={selectedVerifierId}
                  onChange={(e) => setSelectedVerifierId(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-xs font-semibold text-[#1C1635]"
                >
                  {verifiers.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.full_name} ({v.role === "IT_Security_Officer" ? "IT Verifier" : "Workspace Admin"} — {v.email})
                    </option>
                  ))}
                  {verifiers.length === 0 && <option value="">Any IT Verifier / Admin</option>}
                </select>

                <div>
                  <label className="block text-xs font-bold text-[#463B70] mb-1">
                    Note for IT Verifier (optional)
                  </label>
                  <textarea
                    rows={3}
                    value={builderNote}
                    onChange={(e) => setBuilderNote(e.target.value)}
                    placeholder="Explain what this agent checks, which files it uses, and who in the company should have access..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-xs text-[#1C1635]"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={submittingIt}
                    onClick={submitToItVerifier}
                    className="px-5 py-2.5 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-xs font-bold border-b-2 border-[#C8431A] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {submittingIt ? "Running Safety Scan..." : "Run Safety Scan & Send to IT Verifier"}
                  </button>

                  {(sharePath || latestItReport) && (
                    <button
                      type="button"
                      onClick={copyReviewLink}
                      className="px-4 py-2.5 rounded-xl bg-[#EFEAFF] hover:bg-[#E4DCFF] text-[#4A30B8] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedLink ? "Review Link Copied!" : "Copy Direct IT Review Link"}
                    </button>
                  )}
                </div>
              </div>

              <div className="lg:col-span-5 bg-[#FAF8F5] border border-[#E5E0EE] rounded-2xl p-4 space-y-3 text-xs">
                <div className="font-bold text-[#1C1635] flex items-center gap-1.5">
                  <Settings2 className="w-4 h-4 text-[#5B3FD9]" />
                  Current Review Package Summary
                </div>
                <div className="space-y-1.5 text-[#463B70]">
                  <div>
                    <strong>Version:</strong> v{agent.active_version?.version_number || 1}
                  </div>
                  <div>
                    <strong>Private Files Included:</strong> {knowledge_files.length}
                  </div>
                  <div>
                    <strong>Allowed Audience:</strong> {formatRoleList(agent.allowed_roles)}
                  </div>
                  <div>
                    <strong>Zero Cloud Leakage:</strong>{" "}
                    {agent.active_version?.spec.enforce_zero_egress ? "Enforced" : "Off"}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Security Reports & Inline IT Decision */}
          {security_reports.length > 0 && (
            <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4 shadow-sm">
              <h3 className="text-base font-extrabold text-[#1C1635]">
                IT Verification History ({security_reports.length})
              </h3>
              <div className="space-y-4">
                {security_reports.map((rep) => (
                  <div
                    key={rep.id}
                    className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] space-y-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-bold text-[#1C1635]">
                        Review submitted {formatShortDate(rep.created_at)}
                        {rep.assigned_to_name ? ` → Assigned to ${rep.assigned_to_name}` : ""}
                      </div>
                      <span
                        className={`font-bold px-3 py-0.5 rounded-full border ${
                          rep.decision === "approved"
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : rep.decision === "rejected"
                              ? "bg-red-50 text-red-700 border-red-200"
                              : "bg-[#FFF0EA] text-[#C8461E] border-[#FFD1C2]"
                        }`}
                      >
                        {rep.decision === "approved"
                          ? "IT Certified & Approved"
                          : rep.decision === "rejected"
                            ? "Sent Back for Edits"
                            : "Waiting for IT Decision"}
                      </span>
                    </div>

                    {rep.builder_note && (
                      <div className="p-2.5 rounded-xl bg-white border border-[#E5E0EE] text-[#463B70]">
                        <strong>Builder Note:</strong> {rep.builder_note}
                      </div>
                    )}

                    <div className="grid sm:grid-cols-2 gap-2">
                      {rep.checks.map((c, idx) => (
                        <div key={idx} className="flex items-start gap-2 text-[#463B70]">
                          {c.passed ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                          )}
                          <div>
                            <span className="font-bold text-[#1C1635]">{c.check}: </span>
                            {c.detail}
                          </div>
                        </div>
                      ))}
                    </div>

                    {rep.review_note && (
                      <div className="p-2.5 rounded-xl bg-white border border-[#E5E0EE] text-[#1C1635]">
                        <strong>IT Verifier Note ({rep.reviewed_by_name || "IT"}):</strong>{" "}
                        {rep.review_note}
                      </div>
                    )}

                    {rep.clearance_hash && (
                      <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono text-[11px]">
                        SHA-256 Clearance Stamp: {rep.clearance_hash.slice(0, 28)}...
                      </div>
                    )}

                    {rep.decision === "pending" && (
                      <div className="p-2.5 rounded-xl bg-white border border-[#E5E0EE] text-[#5F5A75]">
                        This submission is queued in the standalone <strong>IT Verification Portal</strong> (<code className="font-mono">/it</code>). An IT Security Officer will test, size hardware requirements, and issue final approval there.
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
