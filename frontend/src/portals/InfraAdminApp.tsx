import { useEffect, useRef, useState } from "react";
import {
  Activity,
  Cpu,
  Download,
  HardDrive,
  KeyRound,
  LogOut,
  Menu,
  Moon,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Server,
  Settings2,
  ShieldAlert,
  Sun,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { apiFetch, getToken, setToken } from "../api";
import { PageSkeleton } from "../components/PageSkeleton";
import { PortalAuthGate } from "../components/PortalAuthGate";
import { SunRayBurstOverlay, usePortalTheme } from "../hooks/usePortalTheme";
import { useSmoothMomentumScroll } from "../hooks/useSmoothScroll";
import type { Organization, User } from "../types";

interface AdminWorker {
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
  status: string;
  idle_only: boolean;
  is_busy_user: boolean;
  admin_disabled: boolean;
  agent_access_mode: "all" | "allowlist" | "blocklist";
  agent_policy_ids: string[];
  allowed_department_ids: string[];
  min_free_ram_reserve_gb: number;
  max_concurrent_tasks: number;
  notes: string;
  reachability: "reachable" | "busy_user" | "draining" | "out_of_reach" | "quarantined";
  last_heartbeat_at: string;
}

const ALL_CAPABILITIES = [
  "OCR_EXTRACT",
  "DOC_CHUNK_EMBED",
  "DUCKDB_ANALYTICS",
  "ML_TRAIN_PREDICT",
  "LLM_INFERENCE",
];

function reachabilityBadge(r: AdminWorker["reachability"]) {
  if (r === "reachable") {
    return { label: "Online & Reachable", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" };
  }
  if (r === "busy_user") {
    return { label: "Paused (Staff Busy)", cls: "bg-amber-50 text-amber-800 border-amber-200" };
  }
  if (r === "draining") {
    return { label: "Draining Tasks", cls: "bg-amber-50 text-amber-800 border-amber-200" };
  }
  if (r === "quarantined") {
    return { label: "Quarantined / Disabled", cls: "bg-red-50 text-red-700 border-red-200" };
  }
  return { label: "Offline / Out of Reach", cls: "bg-red-50 text-red-700 border-red-200" };
}

export function InfraAdminApp() {
  const { isDark, sunBurst, themeBtnRef, toggleThemeWithSunRays } = usePortalTheme();
  const mainScrollRef = useRef<HTMLElement>(null);
  const mainInnerRef = useRef<HTMLDivElement>(null);

  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [org, setOrg] = useState<Organization | null>(null);
  const [tab, setTab] = useState<"fleet" | "kit" | "matrix">("fleet");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [dash, setDash] = useState<any>(null);
  const [pairingToken, setPairingToken] = useState<string>("");
  const [kitIdleOnly, setKitIdleOnly] = useState(true);
  const [downloadingKit, setDownloadingKit] = useState(false);
  const [editingWorker, setEditingWorker] = useState<AdminWorker | null>(null);
  const [policyForm, setPolicyForm] = useState<any>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  useSmoothMomentumScroll(mainScrollRef, mainInnerRef, Boolean(user && org));

  async function refreshAll() {
    try {
      const d = await apiFetch<any>("/api/infra/dashboard");
      setDash(d);
    } catch (e: any) {
      setErr(e?.message || "Failed to load cluster control data");
    }
  }

  async function bootstrap() {
    if (!getToken()) {
      setUser(null);
      setBooting(false);
      return;
    }
    try {
      const me = await apiFetch<{ user: User; organization: Organization }>("/api/auth/me");
      if (me.user.role !== "Infra_Admin" && me.user.role !== "Org_Admin") {
        setToken(null);
        setUser(null);
        setBooting(false);
        return;
      }
      setUser(me.user);
      setOrg(me.organization);
      await refreshAll();
    } catch {
      setToken(null);
      setUser(null);
    } finally {
      setBooting(false);
    }
  }

  useEffect(() => {
    bootstrap();
  }, []);

  useEffect(() => {
    if (!user) return;
    const timer = setInterval(refreshAll, 7000);
    return () => clearInterval(timer);
  }, [user]);

  function openPolicyEditor(w: AdminWorker) {
    setEditingWorker(w);
    setPolicyForm({
      idle_only: w.idle_only,
      admin_disabled: w.admin_disabled,
      min_free_ram_reserve_gb: w.min_free_ram_reserve_gb,
      capabilities: [...(w.capabilities || [])],
      agent_access_mode: w.agent_access_mode || "all",
      agent_policy_ids: [...(w.agent_policy_ids || [])],
      allowed_department_ids: [...(w.allowed_department_ids || [])],
      notes: w.notes || "",
    });
  }

  async function saveWorkerPolicy(e: React.FormEvent) {
    e.preventDefault();
    if (!editingWorker || !policyForm) return;
    setErr("");
    setMsg("");
    try {
      await apiFetch(`/api/infra/workers/${editingWorker.id}/policy`, {
        method: "PATCH",
        body: JSON.stringify(policyForm),
      });
      setMsg(`Updated system policy & restrictions for "${editingWorker.node_name}".`);
      setEditingWorker(null);
      await refreshAll();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function quickQuarantineToggle(w: AdminWorker) {
    setErr("");
    try {
      await apiFetch(`/api/infra/workers/${w.id}/policy`, {
        method: "PATCH",
        body: JSON.stringify({ admin_disabled: !w.admin_disabled }),
      });
      await refreshAll();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function toggleDrain(w: AdminWorker) {
    try {
      await apiFetch(`/api/infra/workers/${w.id}/drain`, { method: "POST" });
      await refreshAll();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function revokeWorker(w: AdminWorker) {
    setErr("");
    setMsg("");
    try {
      await apiFetch(`/api/infra/workers/${w.id}`, { method: "DELETE" });
      setMsg(`Revoked worker "${w.node_name}" from organization mesh.`);
      await refreshAll();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function downloadWorkerKit() {
    setDownloadingKit(true);
    setErr("");
    setMsg("");
    try {
      const token = getToken();
      const resp = await fetch(`/api/infra/worker-kit.zip?idle_only=${kitIdleOnly}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) throw new Error(`Failed (${resp.status})`);
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "agentsatme-worker-kit.zip";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setMsg("Downloaded ready-to-run Worker Kit ZIP with embedded pairing token & Master URL.");
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setDownloadingKit(false);
    }
  }

  async function createPairingToken() {
    setErr("");
    try {
      const res = await apiFetch<{ pairing_token: string }>("/api/infra/pairing-tokens", {
        method: "POST",
      });
      setPairingToken(res.pairing_token);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function retryTask(id: string) {
    await apiFetch(`/api/infra/tasks/${id}/retry`, { method: "POST" });
    await refreshAll();
  }

  async function cancelTask(id: string) {
    await apiFetch(`/api/infra/tasks/${id}/cancel`, { method: "POST" });
    await refreshAll();
  }

  function logout() {
    setToken(null);
    setUser(null);
    setOrg(null);
  }

  if (booting) {
    return (
      <div className="workspace-dot-grid min-h-screen p-6 md:p-10">
        <PageSkeleton variant="admin_portal" />
      </div>
    );
  }

  if (!user || !org) {
    return (
      <PortalAuthGate
        portalTitle="System & Worker Admin"
        portalSubtitle="Sign in with an approved Infra_Admin or Org_Admin account, or request System Admin access for your organization."
        badgeLabel="AgentsAtMe • Infrastructure Admin"
        allowedRoles={["Infra_Admin", "Org_Admin"]}
        deniedMessage="Access denied: only authorized System & Infrastructure Administrators (Infra_Admin or Org_Admin) may manage LAN worker nodes."
        requestConfig={{ portalLabel: "System & Worker Admin", requestedRole: "Infra_Admin" }}
        onAuthenticated={bootstrap}
      />
    );
  }

  const summary = dash?.summary || {};
  const workers: AdminWorker[] = dash?.workers || [];
  const tasks: any[] = dash?.tasks || [];
  const agentsList: any[] = dash?.agents || [];
  const deptsList: any[] = dash?.departments || [];
  const matrix: any[] = dash?.eligibility_matrix || [];
  const masterUrl = dash?.master_url_hint || "http://127.0.0.1:8000";

  const userInitials =
    user.full_name
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0])
      .join("")
      .toUpperCase() || "AD";

  return (
    <div className="h-screen overflow-hidden bg-[#FAF8F5] text-[#1C1635] flex">
      <SunRayBurstOverlay sunBurst={sunBurst} />
      {mobileNavOpen && (
        <div
          onClick={() => setMobileNavOpen(false)}
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
        />
      )}

      {/* Worker Policy Configuration Modal */}
      {editingWorker && policyForm && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={saveWorkerPolicy}
            className="w-full max-w-xl bg-white border border-[#DDD3FF] rounded-3xl p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-extrabold text-[#1C1635]">
                  Configure Node: {editingWorker.node_name}
                </h2>
                <p className="text-[#5F5A75]">
                  {editingWorker.ip_address} • {editingWorker.os_platform}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingWorker(null)}
                className="p-2 rounded-xl hover:bg-[#EFEAFF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <label className="p-3 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] flex items-center gap-2 font-bold text-[#1C1635] cursor-pointer">
                <input
                  type="checkbox"
                  checked={policyForm.admin_disabled}
                  onChange={(e) =>
                    setPolicyForm({ ...policyForm, admin_disabled: e.target.checked })
                  }
                  className="accent-red-600"
                />
                Quarantine / Disable this machine
              </label>

              <label className="p-3 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] flex items-center gap-2 font-bold text-[#1C1635] cursor-pointer">
                <input
                  type="checkbox"
                  checked={policyForm.idle_only}
                  onChange={(e) => setPolicyForm({ ...policyForm, idle_only: e.target.checked })}
                  className="accent-[#5B3FD9]"
                />
                Idle-Only (pause when staff active)
              </label>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-[#463B70] mb-1">
                  Min Free RAM Reserve (GB)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  max={64}
                  value={policyForm.min_free_ram_reserve_gb}
                  onChange={(e) =>
                    setPolicyForm({
                      ...policyForm,
                      min_free_ram_reserve_gb: Number(e.target.value),
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-[#1C1635]"
                />
              </div>

              <div>
                <label className="block font-bold text-[#463B70] mb-1">Agent Access Rule</label>
                <select
                  value={policyForm.agent_access_mode}
                  onChange={(e) =>
                    setPolicyForm({ ...policyForm, agent_access_mode: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-[#1C1635] font-semibold"
                >
                  <option value="all">Allow All Organization Agents</option>
                  <option value="allowlist">Allow ONLY Selected Agents</option>
                  <option value="blocklist">Block Selected Agents</option>
                </select>
              </div>
            </div>

            {policyForm.agent_access_mode !== "all" && (
              <div className="p-3 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] space-y-2">
                <div className="font-bold text-[#1C1635]">
                  {policyForm.agent_access_mode === "allowlist"
                    ? "Select Agents Permitted on This Node"
                    : "Select Agents Blocked on This Node"}
                </div>
                <div className="grid sm:grid-cols-2 gap-1.5 max-h-36 overflow-y-auto">
                  {agentsList.map((a) => (
                    <label
                      key={a.id}
                      className="flex items-center gap-2 p-2 rounded-xl bg-white border border-[#E5E0EE] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={policyForm.agent_policy_ids.includes(a.id)}
                        onChange={() =>
                          setPolicyForm((p: any) => ({
                            ...p,
                            agent_policy_ids: p.agent_policy_ids.includes(a.id)
                              ? p.agent_policy_ids.filter((x: string) => x !== a.id)
                              : [...p.agent_policy_ids, a.id],
                          }))
                        }
                        className="accent-[#5B3FD9]"
                      />
                      <span className="truncate font-semibold text-[#1C1635]">{a.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="font-bold text-[#463B70]">Allowed Task Capabilities</div>
              <div className="flex flex-wrap gap-2">
                {ALL_CAPABILITIES.map((cap) => (
                  <label
                    key={cap}
                    className="px-2.5 py-1.5 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE] flex items-center gap-1.5 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={policyForm.capabilities.includes(cap)}
                      onChange={() =>
                        setPolicyForm((p: any) => ({
                          ...p,
                          capabilities: p.capabilities.includes(cap)
                            ? p.capabilities.filter((x: string) => x !== cap)
                            : [...p.capabilities, cap],
                        }))
                      }
                      className="accent-[#5B3FD9]"
                    />
                    <span>{cap}</span>
                  </label>
                ))}
              </div>
            </div>

            <div>
              <label className="block font-bold text-[#463B70] mb-1">Admin Notes</label>
              <input
                value={policyForm.notes}
                onChange={(e) => setPolicyForm({ ...policyForm, notes: e.target.value })}
                placeholder="e.g. Reserved for Finance batch runs only"
                className="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-[#1C1635]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingWorker(null)}
                className="px-4 py-2 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE] font-bold text-[#463B70] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white font-bold border-b-2 border-[#C8431A] cursor-pointer"
              >
                Save & Sync to Worker
              </button>
            </div>
          </form>
        </div>
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 w-72 bg-[#EFEAFF] border-r border-[#DDD3FF] p-4 flex flex-col justify-between shrink-0 overflow-y-auto transition-transform duration-200 ${
          mobileNavOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full"
        } lg:static lg:translate-x-0 lg:w-68 lg:h-full`}
      >
        <div>
          <div className="flex items-center justify-between gap-2 px-2 py-1.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#5B3FD9] text-white flex items-center justify-center shrink-0">
                <Server className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="font-bold text-[#1C1635] leading-none">System Admin</div>
                <div className="text-[11px] font-medium text-[#5B3FD9] mt-1 truncate">
                  {org.name} • Worker Mesh
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              className="lg:hidden p-1.5 rounded-lg text-[#463B70] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <nav className="mt-5 space-y-1">
            {(
              [
                ["fleet", "Worker Fleet & Policies", Cpu],
                ["kit", "Worker Kit & Pairing", Download],
                ["matrix", "Eligibility & Task Queue", Activity],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setTab(id);
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-sm font-semibold cursor-pointer ${
                  tab === id
                    ? "bg-[#5B3FD9] text-white shadow-sm"
                    : "text-[#463B70] hover:bg-[#E4DCFF]"
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {label}
              </button>
            ))}
          </nav>

          <div className="mt-6 p-3.5 rounded-2xl bg-white border border-[#DDD3FF] space-y-2 text-xs">
            <div className="font-bold text-[#1C1635]">Coordinator Heartbeat</div>
            <div className="text-[#5F5A75] leading-relaxed">
              Sweeps every 10s automatically, marks lost laptops offline after 25s, and pushes policies to worker daemons on every 15s heartbeat.
            </div>
          </div>
        </div>

        <div className="mt-6 pt-4 border-t border-[#DDD3FF] space-y-2.5 text-xs">
          <div className="w-full p-2 rounded-2xl border bg-white/80 border-[#DDD3FF] text-[#1C1635] flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-[#5B3FD9] text-white font-extrabold text-xs flex items-center justify-center shrink-0">
              {userInitials}
            </div>
            <div className="min-w-0 flex-1">
              <div className="font-bold truncate">{user.full_name}</div>
              <div className="text-[11px] text-[#5F5A75] truncate">{user.role}</div>
            </div>
            <button
              ref={themeBtnRef}
              type="button"
              onClick={toggleThemeWithSunRays}
              aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
              className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 cursor-pointer ${
                isDark
                  ? "bg-[#1A1A20] border-[#2C2C36] text-[#FCD34D]"
                  : "bg-[#EFEAFF] border-[#DDD3FF] text-[#5B3FD9]"
              }`}
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
          <button
            type="button"
            onClick={logout}
            className="w-full px-3 py-2 rounded-xl bg-white hover:bg-[#F7F4FF] border border-[#DDD3FF] text-[#463B70] font-medium flex items-center gap-2 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        <header className="h-14 px-4 sm:px-6 bg-white/90 backdrop-blur border-b border-[#E5E0EE] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open menu"
              className="lg:hidden p-2 rounded-xl bg-[#EFEAFF] border border-[#DDD3FF] text-[#463B70] cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>
            <span className="font-extrabold text-sm text-[#1C1635]">
              AgentsAtMe System & Worker Mesh Administration
            </span>
          </div>
          <button
            type="button"
            onClick={refreshAll}
            className="px-3 py-1.5 rounded-xl bg-[#EFEAFF] hover:bg-[#E4DCFF] text-[#4A30B8] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Sync Now
          </button>
        </header>

        <main ref={mainScrollRef} className="workspace-dot-grid flex-1 overflow-y-auto p-5 sm:p-6 md:p-8">
          <div ref={mainInnerRef} className="will-change-transform max-w-6xl mx-auto space-y-6">
            {err && (
              <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">
                {err}
              </div>
            )}
            {msg && (
              <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-semibold">
                {msg}
              </div>
            )}

            {!dash ? (
              <PageSkeleton variant="admin_portal" />
            ) : tab === "fleet" ? (
              <>
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                  {[
                    ["Reachable Systems", summary.reachable_workers ?? 0, "text-emerald-700"],
                    ["Busy (Employee Active)", summary.busy_workers ?? 0, "text-amber-700"],
                    ["Offline / Out of Reach", summary.offline_workers ?? 0, "text-red-600"],
                    ["Quarantined / Blocked", summary.quarantined_workers ?? 0, "text-[#FF6B3D]"],
                    [
                      "Available Mesh RAM",
                      `${summary.free_ram_gb ?? 0} / ${summary.total_ram_gb ?? 0} GB`,
                      "text-[#5B3FD9]",
                    ],
                  ].map(([label, val, color]) => (
                    <div
                      key={String(label)}
                      className="bg-white border border-[#E5E0EE] rounded-2xl p-4 shadow-sm"
                    >
                      <div className="text-[11px] font-bold text-[#7E769B]">{label}</div>
                      <div className={`text-xl font-extrabold mt-1 ${color}`}>{val}</div>
                    </div>
                  ))}
                </div>

                {workers.length === 0 ? (
                  <div className="bg-white border-2 border-dashed border-[#DDD3FF] rounded-3xl p-10 text-center space-y-3">
                    <Server className="w-10 h-10 text-[#5B3FD9] mx-auto" />
                    <div className="text-lg font-bold text-[#1C1635]">No worker computers paired yet</div>
                    <p className="text-xs text-[#5F5A75] max-w-md mx-auto">
                      Download the bundled Worker Kit ZIP from the "Worker Kit & Pairing" tab and run it on office laptops or desktops to add compute capacity.
                    </p>
                    <button
                      type="button"
                      onClick={() => setTab("kit")}
                      className="px-5 py-2.5 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-xs font-bold border-b-2 border-[#C8431A] cursor-pointer"
                    >
                      Open Worker Kit Provisioner →
                    </button>
                  </div>
                ) : (
                  <div className="grid md:grid-cols-2 gap-4">
                    {workers.map((w) => {
                      const badge = reachabilityBadge(w.reachability);
                      return (
                        <div
                          key={w.id}
                          className="bg-white border border-[#E5E0EE] rounded-3xl p-5 space-y-4 shadow-sm"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="font-extrabold text-base text-[#1C1635]">
                                {w.node_name}
                              </div>
                              <div className="text-[11px] text-[#5F5A75]">
                                {w.ip_address} • {w.os_platform} • {w.cpu_cores} cores
                              </div>
                            </div>
                            <span
                              className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border shrink-0 ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                          </div>

                          <div className="grid grid-cols-3 gap-2 text-xs">
                            <div className="p-2.5 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE]">
                              <div className="text-[10px] text-[#7E769B] flex items-center gap-1">
                                <HardDrive className="w-3 h-3" /> Free RAM
                              </div>
                              <div className="font-bold text-[#1C1635] mt-0.5">
                                {w.ram_free_gb}/{w.ram_total_gb} GB
                              </div>
                            </div>
                            <div className="p-2.5 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE]">
                              <div className="text-[10px] text-[#7E769B] flex items-center gap-1">
                                <Cpu className="w-3 h-3" /> CPU Load
                              </div>
                              <div className="font-bold text-[#1C1635] mt-0.5">{w.cpu_load_pct}%</div>
                            </div>
                            <div className="p-2.5 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE]">
                              <div className="text-[10px] text-[#7E769B] flex items-center gap-1">
                                <Zap className="w-3 h-3" /> Tasks Done
                              </div>
                              <div className="font-bold text-[#1C1635] mt-0.5">
                                {w.tasks_completed}
                              </div>
                            </div>
                          </div>

                          <div className="text-xs text-[#5F5A75] space-y-1">
                            <div>
                              <strong>Agent Policy:</strong>{" "}
                              {w.agent_access_mode === "all"
                                ? "All agents permitted"
                                : w.agent_access_mode === "allowlist"
                                  ? `Allowlist (${w.agent_policy_ids.length} agent(s))`
                                  : `Blocklist (${w.agent_policy_ids.length} blocked)`}
                            </div>
                            <div>
                              <strong>Capabilities:</strong> {w.capabilities.join(", ")}
                            </div>
                            {w.notes && (
                              <div>
                                <strong>Note:</strong> {w.notes}
                              </div>
                            )}
                          </div>

                          <div className="pt-3 border-t border-[#F0ECF8] flex flex-wrap gap-2 text-xs">
                            <button
                              type="button"
                              onClick={() => openPolicyEditor(w)}
                              className="px-3 py-1.5 rounded-xl bg-[#EFEAFF] hover:bg-[#E4DCFF] text-[#4A30B8] font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Settings2 className="w-3.5 h-3.5" />
                              Configure / Restrict
                            </button>
                            <button
                              type="button"
                              onClick={() => quickQuarantineToggle(w)}
                              className="px-3 py-1.5 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE] text-[#1C1635] font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <ShieldAlert className="w-3.5 h-3.5 text-[#FF6B3D]" />
                              {w.admin_disabled ? "Re-Enable" : "Quarantine"}
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleDrain(w)}
                              className="px-3 py-1.5 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE] text-[#1C1635] font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              {w.status === "draining" ? (
                                <>
                                  <PlayCircle className="w-3.5 h-3.5 text-emerald-600" />
                                  Undrain
                                </>
                              ) : (
                                <>
                                  <PauseCircle className="w-3.5 h-3.5 text-amber-600" />
                                  Drain
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => revokeWorker(w)}
                              className="ml-auto px-2.5 py-1.5 rounded-xl bg-red-50 hover:bg-red-600 border border-red-200 text-red-600 hover:text-white cursor-pointer"
                              title="Revoke & remove worker"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            ) : tab === "kit" ? (
              <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-5 shadow-sm">
                <div>
                  <h2 className="text-lg font-extrabold text-[#1C1635]">
                    Worker Folder Provisioning & Pairing Kit
                  </h2>
                  <p className="text-xs text-[#5F5A75] mt-1">
                    Download the packaged AgentsAtMe worker daemon folder pre-configured with this control plane's URL and a fresh pairing token.
                  </p>
                </div>

                <div className="p-5 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] space-y-4">
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-[#1C1635] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={kitIdleOnly}
                      onChange={(e) => setKitIdleOnly(e.target.checked)}
                      className="accent-[#5B3FD9]"
                    />
                    Configure worker kit with Idle-Only default (pauses automatically when staff CPU &gt; 65%)
                  </label>

                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      disabled={downloadingKit}
                      onClick={downloadWorkerKit}
                      className="px-5 py-3 rounded-2xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-xs font-bold border-b-2 border-[#C8431A] inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      <Download className="w-4 h-4" />
                      {downloadingKit ? "Packaging ZIP..." : "Download Worker Kit (.zip)"}
                    </button>

                    <button
                      type="button"
                      onClick={createPairingToken}
                      className="px-4 py-3 rounded-2xl bg-[#EFEAFF] hover:bg-[#E4DCFF] text-[#4A30B8] text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                    >
                      <KeyRound className="w-4 h-4" />
                      Generate CLI Pairing Token
                    </button>
                  </div>

                  {pairingToken && (
                    <div className="p-4 rounded-2xl bg-white border border-[#DDD3FF] space-y-2 text-xs">
                      <div className="font-bold text-[#5B3FD9]">
                        Pairing Token (valid 24h): <span className="font-mono">{pairingToken}</span>
                      </div>
                      <pre className="p-3 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE] font-mono text-[11px] text-[#1C1635] overflow-x-auto">
                        {`uv run python worker_daemon.py --master ${masterUrl} --token ${pairingToken} --idle-only`}
                      </pre>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-6">
                <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4 shadow-sm">
                  <h2 className="text-base font-extrabold text-[#1C1635]">
                    Agent-to-Worker Eligibility Matrix ({matrix.length})
                  </h2>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#FAF8F5] text-[#4A30B8] border-b border-[#E5E0EE]">
                        <tr>
                          <th className="py-2.5 px-3">Agent</th>
                          <th className="py-2.5 px-3">Model / RAM</th>
                          <th className="py-2.5 px-3">Eligible Nodes</th>
                          <th className="py-2.5 px-3">Blocked</th>
                          <th className="py-2.5 px-3">Sizing Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F0ECF8]">
                        {matrix.map((m) => (
                          <tr key={m.agent_id}>
                            <td className="py-2.5 px-3 font-bold text-[#1C1635]">{m.agent_name}</td>
                            <td className="py-2.5 px-3 text-[#463B70]">
                              {m.model_preference} (~{m.estimated_ram_gb} GB)
                            </td>
                            <td className="py-2.5 px-3 font-bold text-emerald-700">
                              {m.eligible_online_workers} / {m.total_workers}
                            </td>
                            <td className="py-2.5 px-3 font-bold text-[#FF6B3D]">
                              {m.restricted_workers}
                            </td>
                            <td className="py-2.5 px-3 text-[#5F5A75] max-w-md">{m.sizing_advisory}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4 shadow-sm">
                  <h2 className="text-base font-extrabold text-[#1C1635]">
                    Distributed Task Queue ({tasks.length})
                  </h2>
                  <div className="overflow-x-auto max-h-80">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#FAF8F5] text-[#4A30B8] border-b border-[#E5E0EE]">
                        <tr>
                          <th className="py-2.5 px-3">Task Type</th>
                          <th className="py-2.5 px-3">Status</th>
                          <th className="py-2.5 px-3">Attempts</th>
                          <th className="py-2.5 px-3">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F0ECF8]">
                        {tasks.map((t) => (
                          <tr key={t.id}>
                            <td className="py-2 px-3 font-bold text-[#1C1635]">{t.task_type}</td>
                            <td className="py-2 px-3 text-[#463B70]">{t.status}</td>
                            <td className="py-2 px-3 text-[#5F5A75]">
                              {t.attempt_count}/{t.max_attempts}
                            </td>
                            <td className="py-2 px-3 flex gap-2">
                              {t.status === "failed" && (
                                <button
                                  type="button"
                                  onClick={() => retryTask(t.id)}
                                  className="px-2.5 py-1 rounded-lg bg-[#EFEAFF] text-[#4A30B8] font-bold cursor-pointer"
                                >
                                  Retry
                                </button>
                              )}
                              {(t.status === "queued" || t.status === "leased") && (
                                <button
                                  type="button"
                                  onClick={() => cancelTask(t.id)}
                                  className="px-2.5 py-1 rounded-lg bg-red-50 text-red-600 font-bold cursor-pointer"
                                >
                                  Cancel
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
