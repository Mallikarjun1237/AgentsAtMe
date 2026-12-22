import { useEffect, useState } from "react";
import { CheckCircle, Clock, FileCheck, Play, ShieldAlert, XCircle } from "lucide-react";
import { apiFetch } from "../api";
import type { AgentDefinition } from "../types";

interface Props {
  agents: AgentDefinition[];
  selectedAgentId: string | null;
  onRunCompleted?: () => Promise<void>;
}

export function AgentRunner({ agents, selectedAgentId, onRunCompleted }: Props) {
  const [agentId, setAgentId] = useState(selectedAgentId || agents[0]?.id || "");
  const [query, setQuery] = useState("");
  const [running, setRunning] = useState(false);
  const [latestRun, setLatestRun] = useState<any>(null);
  const [approvals, setApprovals] = useState<any[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    if (selectedAgentId) setAgentId(selectedAgentId);
  }, [selectedAgentId]);

  async function loadApprovals() {
    try {
      const list = await apiFetch<any[]>("/api/runtime/approvals");
      setApprovals(list);
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    loadApprovals();
  }, []);

  async function runAgent(e: React.FormEvent) {
    e.preventDefault();
    if (!agentId || !query.trim()) return;
    setRunning(true);
    setError("");
    try {
      const res = await apiFetch<{ run: any; approval_request: any }>(
        `/api/runtime/agents/${agentId}/run`,
        { method: "POST", body: JSON.stringify({ query }) }
      );
      setLatestRun(res.run);
      await loadApprovals();
      if (onRunCompleted) await onRunCompleted();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setRunning(false);
    }
  }

  async function decide(approvalId: string, decision: "approved" | "rejected") {
    try {
      const res = await apiFetch<{ run: any }>(`/api/runtime/approvals/${approvalId}/decide`, {
        method: "POST",
        body: JSON.stringify({
          decision,
          review_note: decision === "approved" ? "Approved by reviewer" : "Rejected by reviewer",
        }),
      });
      setLatestRun(res.run);
      await loadApprovals();
    } catch (err: any) {
      setError(err.message);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#1C1635]">Test Your Agent & Review Approvals</h1>
          <p className="text-sm text-[#5F5A75] mt-1">
            Run any custom agent locally with verified citations, DuckDB SQL proof, and human review checkpoints.
          </p>
        </div>
        <select
          value={agentId}
          onChange={(e) => setAgentId(e.target.value)}
          className="px-3.5 py-2.5 rounded-xl bg-white border border-[#DDD3FF] text-sm font-semibold text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
        >
          {agents.length === 0 && <option value="">No agents built yet</option>}
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} (v{a.active_version?.version_number || 1})
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
          {error}
        </div>
      )}

      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-[#E5E0EE] rounded-2xl p-5 space-y-4 shadow-sm">
          <form onSubmit={runAgent} className="space-y-3">
            <label className="text-xs font-bold text-[#463B70]">Ask or Trigger Agent</label>
            <textarea
              rows={3}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. Calculate the total invoice amount in the ledger and check approval policy thresholds"
              className="w-full px-3.5 py-2.5 rounded-2xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
            />
            <button
              disabled={running || !agentId}
              type="submit"
              className="px-5 py-2.5 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-sm font-semibold border-b-2 border-[#C8431A] inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              <Play className="w-4 h-4" />
              {running ? "Running Locally..." : "Execute Agent"}
            </button>
          </form>

          {latestRun && (
            <div className="pt-4 border-t border-[#F0ECF8] space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-[#1C1635]">Execution Result</span>
                <span
                  className={`px-2.5 py-0.5 rounded-full border font-semibold ${
                    latestRun.status === "completed"
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : latestRun.status === "awaiting_approval"
                        ? "bg-[#FFF0EA] text-[#C8461E] border-[#FFD1C2]"
                        : "bg-red-50 text-red-700 border-red-200"
                  }`}
                >
                  {latestRun.status}
                </span>
              </div>

              <div className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] text-sm text-[#1C1635] whitespace-pre-wrap">
                {latestRun.output?.answer}
              </div>

              {latestRun.output?.inference_mode && (
                <div className="text-[11px] text-[#7E769B] font-medium">
                  Runtime mode: {latestRun.output.inference_mode}
                </div>
              )}

              {latestRun.checkpoint?.trace?.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-bold text-[#463B70]">
                    Workflow Step Trace
                  </div>
                  <div className="grid sm:grid-cols-2 gap-1.5">
                    {latestRun.checkpoint.trace.map((step: any, i: number) => (
                      <div key={i} className="px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE] text-[11px] flex items-center justify-between gap-2">
                        <span className="text-[#1C1635] font-semibold">{step.label}</span>
                        <span className="text-[#5B3FD9] font-medium text-right">{step.detail} ({step.duration_ms}ms)</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {latestRun.citations?.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-[#463B70] flex items-center gap-1.5">
                    <FileCheck className="w-3.5 h-3.5 text-emerald-600" />
                    Verifiable Source Citations ({latestRun.citations.length})
                  </div>
                  {latestRun.citations.map((c: any, idx: number) => (
                    <div
                      key={idx}
                      className="p-3 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE] text-xs"
                    >
                      {c.type === "document" ? (
                        <>
                          <div className="text-[#5B3FD9] font-bold">
                            {c.filename} • Page {c.page_number}
                          </div>
                          <div className="text-[#2D2745] mt-1">{c.snippet}</div>
                        </>
                      ) : (
                        <>
                          <div className="text-emerald-700 font-mono font-semibold">{c.sql}</div>
                          <div className="text-[#5F5A75] mt-1">
                            Returned {c.row_count} row(s): {JSON.stringify(c.rows_preview)}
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

        <div className="lg:col-span-5 bg-white border border-[#E5E0EE] rounded-2xl p-5 space-y-3 shadow-sm">
          <div className="flex items-center gap-2 text-sm font-bold text-[#1C1635]">
            <ShieldAlert className="w-4 h-4 text-[#FF6B3D]" />
            Human-in-the-Loop Approval Queue
          </div>
          <div className="space-y-3 max-h-[460px] overflow-y-auto">
            {approvals.map((a) => (
              <div key={a.id} className="p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#1C1635]">Run {a.run_id.slice(0, 8)}</span>
                  <span
                    className={`px-2.5 py-0.5 rounded-full font-semibold ${
                      a.status === "pending"
                        ? "bg-[#FFF0EA] text-[#C8461E]"
                        : a.status === "approved"
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-red-50 text-red-700"
                    }`}
                  >
                    {a.status}
                  </span>
                </div>
                <div className="text-[#5F5A75]">{a.reason}</div>
                <div className="p-2.5 rounded-xl bg-white border border-[#E5E0EE] text-[#2D2745] font-mono text-[11px]">
                  {a.proposed_action?.answer_preview}
                </div>
                {a.status === "pending" && (
                  <div className="flex gap-2 pt-1">
                    <button
                      onClick={() => decide(a.id, "approved")}
                      className="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <CheckCircle className="w-3.5 h-3.5" />
                      Approve
                    </button>
                    <button
                      onClick={() => decide(a.id, "rejected")}
                      className="flex-1 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Reject
                    </button>
                  </div>
                )}
              </div>
            ))}
            {approvals.length === 0 && (
              <div className="text-xs text-[#7E769B] flex items-center gap-2">
                <Clock className="w-4 h-4" />
                No approval requests pending.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
