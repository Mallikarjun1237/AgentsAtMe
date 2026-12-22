import { useEffect, useState } from "react";
import { Award, CheckCircle2, Download, Key, Lock, ShieldCheck, XCircle } from "lucide-react";
import { apiFetch } from "../api";
import type { AgentDefinition } from "../types";

interface Props {
  agents: AgentDefinition[];
  onRefreshAgents: () => Promise<void>;
}

export function GovernanceCenter({ agents, onRefreshAgents }: Props) {
  const [selectedAgentId, setSelectedAgentId] = useState(agents[0]?.id || "");
  const [reports, setReports] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [chainStatus, setChainStatus] = useState<any>(null);
  const [licenseInfo, setLicenseInfo] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  async function refreshAll() {
    try {
      const [reps, logs, chain, lic] = await Promise.all([
        apiFetch<any[]>("/api/governance/security-reports"),
        apiFetch<any[]>("/api/governance/audit-logs?limit=50"),
        apiFetch("/api/governance/audit-logs/verify"),
        apiFetch("/api/license/status"),
      ]);
      setReports(reps);
      setAuditLogs(logs);
      setChainStatus(chain);
      setLicenseInfo(lic);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    refreshAll();
  }, []);

  async function runSecurityScan() {
    if (!selectedAgentId) return;
    setErr("");
    setMsg("");
    try {
      await apiFetch(`/api/governance/agents/${selectedAgentId}/security-scan`, { method: "POST" });
      setMsg("Automated IT Security & Red-Team Probe completed.");
      await refreshAll();
      await onRefreshAgents();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function decideReport(reportId: string, decision: "approved" | "rejected") {
    setErr("");
    try {
      await apiFetch(`/api/governance/security-reports/${reportId}/decide`, {
        method: "POST",
        body: JSON.stringify({
          decision,
          review_note: decision === "approved" ? "Certified for production operations" : "Rejected by IT",
        }),
      });
      await refreshAll();
      await onRefreshAgents();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function testUpgradeTier(tier: "business_cluster" | "enterprise_sovereign") {
    setErr("");
    try {
      const signed = await apiFetch("/api/license/demo-generate", {
        method: "POST",
        body: JSON.stringify({ tier, days_valid: 365 }),
      });
      await apiFetch("/api/license/activate", {
        method: "POST",
        body: JSON.stringify(signed),
      });
      setMsg(`Verified Ed25519 signature and activated offline license tier: ${tier}`);
      await refreshAll();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function downloadComplianceBundle() {
    const bundle = await apiFetch("/api/governance/compliance-export");
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "sovereignforge_compliance_bundle.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#1C1635]">IT Safety, Audit & Licensing</h1>
          <p className="text-sm text-[#5F5A75] mt-1">
            Pre-deployment safety checks, tamper-evident audit logs, and offline Ed25519 license tiers.
          </p>
        </div>
        <button
          onClick={downloadComplianceBundle}
          className="px-4 py-2 rounded-xl bg-white hover:bg-[#EFEAFF] border border-[#DDD3FF] text-[#4A30B8] text-xs font-semibold inline-flex items-center gap-2 shrink-0 cursor-pointer"
        >
          <Download className="w-4 h-4" />
          Export Compliance Bundle
        </button>
      </div>

      {err && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium">{err}</div>}
      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-medium">{msg}</div>}

      <div className="grid lg:grid-cols-2 gap-6">
        <div className="bg-white border border-[#E5E0EE] rounded-2xl p-5 space-y-4 shadow-sm">
          <div className="flex items-center gap-2 font-bold text-[#1C1635] text-sm">
            <ShieldCheck className="w-4 h-4 text-[#5B3FD9]" />
            IT Security & Compatibility Certification Gate
          </div>

          <div className="flex gap-2">
            <select
              value={selectedAgentId}
              onChange={(e) => setSelectedAgentId(e.target.value)}
              className="flex-1 px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-xs font-semibold text-[#1C1635]"
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.status})
                </option>
              ))}
            </select>
            <button
              disabled={!selectedAgentId}
              onClick={runSecurityScan}
              className="px-4 py-2 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-xs font-semibold border-b-2 border-[#C8431A] disabled:opacity-50 cursor-pointer"
            >
              Run Pre-Flight Scan
            </button>
          </div>

          <div className="space-y-3 max-h-80 overflow-y-auto">
            {reports.map((r) => (
              <div key={r.id} className="p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#1C1635]">Report {r.id.slice(0, 8)}</span>
                  <span className={`font-semibold ${r.overall_passed ? "text-emerald-700" : "text-red-700"}`}>
                    {r.overall_passed ? "All Checks Passed" : "Checks Failed"} • {r.decision}
                  </span>
                </div>
                {r.checks.map((c: any, i: number) => (
                  <div key={i} className="flex items-start gap-2 text-[#463B70]">
                    {c.passed ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <span className="font-semibold text-[#1C1635]">{c.check}: </span>
                      {c.detail}
                    </div>
                  </div>
                ))}
                {r.clearance_hash && (
                  <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono text-[11px]">
                    IT Clearance Hash: {r.clearance_hash.slice(0, 24)}...
                  </div>
                )}
                {r.decision === "pending" && r.overall_passed && (
                  <div className="flex gap-2 pt-1">
                    <button
                      onClick={() => decideReport(r.id, "approved")}
                      className="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
                    >
                      Certify & Approve Production
                    </button>
                    <button
                      onClick={() => decideReport(r.id, "rejected")}
                      className="px-3 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white font-semibold cursor-pointer"
                    >
                      Reject
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-[#E5E0EE] rounded-2xl p-5 space-y-4 shadow-sm">
          <div className="flex items-center gap-2 font-bold text-[#1C1635] text-sm">
            <Award className="w-4 h-4 text-[#FF6B3D]" />
            Offline Ed25519 License & Quota Enforcement
          </div>
          {licenseInfo && (
            <div className="space-y-3 text-xs">
              <div className="p-3.5 rounded-2xl bg-[#EFEAFF] border border-[#DDD3FF] flex items-center justify-between">
                <div>
                  <div className="text-[#4A30B8] font-medium">Active Tier</div>
                  <div className="text-base font-bold text-[#1C1635]">{licenseInfo.tier_name}</div>
                  <div className="text-[11px] text-[#5F5A75] font-mono">{licenseInfo.license_key_id}</div>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                  Signature Valid
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="p-3 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE]">
                  <div className="text-[#5F5A75]">LAN Nodes</div>
                  <div className="text-sm font-bold text-[#1C1635] mt-0.5">
                    {licenseInfo.usage.lan_nodes} / {licenseInfo.limits.max_lan_nodes}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE]">
                  <div className="text-[#5F5A75]">Agents</div>
                  <div className="text-sm font-bold text-[#1C1635] mt-0.5">
                    {licenseInfo.usage.agents} / {licenseInfo.limits.max_active_agents}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE]">
                  <div className="text-[#5F5A75]">Storage</div>
                  <div className="text-sm font-bold text-[#1C1635] mt-0.5">
                    {licenseInfo.usage.storage_mb} / {licenseInfo.limits.max_storage_mb} MB
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-2">
                <button
                  onClick={() => testUpgradeTier("business_cluster")}
                  className="px-3.5 py-2 rounded-xl bg-[#EFEAFF] hover:bg-[#5B3FD9] hover:text-white text-[#4A30B8] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Key className="w-3.5 h-3.5" />
                  Test Signed Business License (12 Nodes)
                </button>
                <button
                  onClick={() => testUpgradeTier("enterprise_sovereign")}
                  className="px-3.5 py-2 rounded-xl bg-[#EFEAFF] hover:bg-[#5B3FD9] hover:text-white text-[#4A30B8] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  Test Signed Enterprise License (100 Nodes)
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="bg-white border border-[#E5E0EE] rounded-2xl p-5 space-y-3 shadow-sm">
        <div className="flex items-center justify-between">
          <div className="font-bold text-[#1C1635] text-sm">
            Tamper-Evident Audit Chain ({auditLogs.length} recent events)
          </div>
          {chainStatus && (
            <span
              className={`text-xs font-semibold px-2.5 py-1 rounded-full border ${
                chainStatus.valid
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : "bg-red-50 text-red-700 border-red-200"
              }`}
            >
              {chainStatus.valid
                ? `Hash Chain Verified (${chainStatus.total_events} events)`
                : `Chain Tampered at #${chainStatus.broken_seq}`}
            </span>
          )}
        </div>
        <div className="overflow-x-auto max-h-72">
          <table className="w-full text-left text-xs">
            <thead className="text-[#4A30B8] bg-[#FAF8F5] border-b border-[#E5E0EE]">
              <tr>
                <th className="py-2 px-3">#</th>
                <th className="py-2 px-3">Action</th>
                <th className="py-2 px-3">Actor</th>
                <th className="py-2 px-3">Event Hash</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0ECF8]">
              {auditLogs.map((e) => (
                <tr key={e.id}>
                  <td className="py-2 px-3 text-[#5F5A75]">{e.seq_num}</td>
                  <td className="py-2 px-3 font-semibold text-[#1C1635]">{e.action}</td>
                  <td className="py-2 px-3 text-[#463B70]">{e.actor_email}</td>
                  <td className="py-2 px-3 font-mono text-[#7E769B]">{e.event_hash.slice(0, 18)}...</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
