import { useEffect, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  KeyRound,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
  XCircle,
} from "lucide-react";
import { apiFetch, getToken, setToken } from "../api";
import { PageSkeleton } from "../components/PageSkeleton";
import { PortalAuthGate } from "../components/PortalAuthGate";
import { SunRayBurstOverlay, usePortalTheme } from "../hooks/usePortalTheme";
import { useSmoothMomentumScroll } from "../hooks/useSmoothScroll";
import type { Organization, User } from "../types";
import { formatShortDate } from "../utils/agentHelpers";

interface OwnerMember extends User {
  department_name: string;
  request_note: string;
  decision_note: string;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  created_at: string | null;
}

interface InviteRow {
  id: string;
  code_hint: string;
  assigned_role: string;
  department_id: string | null;
  department_name: string;
  target_email: string;
  max_uses: number;
  used_count: number;
  require_owner_final_approval: boolean;
  revoked: boolean;
  expired: boolean;
  expires_at: string;
  created_at: string | null;
  raw_code?: string;
}

const ALL_ROLES = [
  { value: "IT_Security_Officer", label: "IT Security Officer (/it)" },
  { value: "Infra_Admin", label: "System & Worker Admin (/admin)" },
  { value: "Agent_Builder", label: "Agent Creator (/)" },
  { value: "Department_Operator", label: "Staff Operator (/)" },
  { value: "Auditor", label: "Compliance Auditor" },
  { value: "Org_Admin", label: "Organization Co-Owner (/owner)" },
];

export function OwnerPortalApp() {
  const { isDark, sunBurst, themeBtnRef, toggleThemeWithSunRays } = usePortalTheme();
  const mainScrollRef = useRef<HTMLElement>(null);
  const mainInnerRef = useRef<HTMLDivElement>(null);

  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [org, setOrg] = useState<Organization | null>(null);
  const [tab, setTab] = useState<"approvals" | "invites" | "team">("approvals");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [dash, setDash] = useState<{
    organization: Organization;
    departments: Array<{ id: string; name: string; slug: string }>;
    pending_requests: OwnerMember[];
    active_users: OwnerMember[];
    rejected_requests: OwnerMember[];
    invite_codes: InviteRow[];
    recent_events: Array<{
      id: string;
      action: string;
      actor_email: string;
      details: any;
      created_at: string | null;
    }>;
  } | null>(null);

  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const [roleOverrides, setRoleOverrides] = useState<Record<string, string>>({});
  const [deptOverrides, setDeptOverrides] = useState<Record<string, string>>({});

  // Invite code builder
  const [inviteForm, setInviteForm] = useState({
    assigned_role: "IT_Security_Officer",
    department_id: "",
    target_email: "",
    max_uses: 1,
    expires_hours: 72,
    require_owner_final_approval: true,
  });
  const [latestCreatedInvite, setLatestCreatedInvite] = useState<string>("");

  // Direct assign member
  const [newUser, setNewUser] = useState({
    full_name: "",
    email: "",
    password: "",
    role: "IT_Security_Officer",
    department_id: "",
  });

  // Ownership transfer
  const [transferTargetId, setTransferTargetId] = useState("");
  const [transferPassword, setTransferPassword] = useState("");
  const [demoteSelfTo, setDemoteSelfTo] = useState("Org_Admin");

  const [copiedTag, setCopiedTag] = useState("");
  const [busyId, setBusyId] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  useSmoothMomentumScroll(mainScrollRef, mainInnerRef, Boolean(user && org));

  async function refreshAll() {
    try {
      const data = await apiFetch<any>("/api/owner/dashboard");
      setDash(data);
      setOrg(data.organization);
      if (data.departments?.length > 0) {
        if (!inviteForm.department_id) {
          setInviteForm((p) => ({ ...p, department_id: data.departments[0].id }));
        }
        if (!newUser.department_id) {
          setNewUser((p) => ({ ...p, department_id: data.departments[0].id }));
        }
      }
    } catch (e: any) {
      setErr(e?.message || "Failed to load Owner Governance dashboard");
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
      if (me.user.role !== "Org_Admin") {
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
    const t = setInterval(refreshAll, 8000);
    return () => clearInterval(t);
  }, [user]);

  async function decideRequest(applicant: OwnerMember, decision: "approved" | "rejected") {
    setBusyId(applicant.id);
    setErr("");
    setMsg("");
    try {
      const updated = await apiFetch<OwnerMember>(`/api/owner/requests/${applicant.id}/decide`, {
        method: "POST",
        body: JSON.stringify({
          decision,
          assigned_role:
            decision === "approved"
              ? roleOverrides[applicant.id] || applicant.requested_role || "Department_Operator"
              : undefined,
          department_id: deptOverrides[applicant.id] || applicant.department_id || undefined,
          decision_note: decisionNotes[applicant.id] || "",
        }),
      });
      setMsg(
        decision === "approved"
          ? `Approved ${updated.full_name} as ${updated.role}. They can now sign in.`
          : `Declined access request from ${updated.full_name}.`
      );
      await refreshAll();
    } catch (e: any) {
      setErr(e?.message || "Could not process approval");
    } finally {
      setBusyId("");
    }
  }

  async function createInviteCode(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setMsg("");
    try {
      const created = await apiFetch<InviteRow>("/api/owner/invite-codes", {
        method: "POST",
        body: JSON.stringify({
          ...inviteForm,
          department_id: inviteForm.department_id || null,
        }),
      });
      setLatestCreatedInvite(created.raw_code || created.code_hint);
      setMsg(
        `Created ${created.assigned_role} invite code (${created.raw_code || created.code_hint}).`
      );
      setInviteForm((p) => ({ ...p, target_email: "" }));
      await refreshAll();
    } catch (e: any) {
      setErr(e?.message || "Failed to generate invite code");
    }
  }

  async function revokeInvite(id: string) {
    setErr("");
    try {
      await apiFetch(`/api/owner/invite-codes/${id}`, { method: "DELETE" });
      await refreshAll();
    } catch (e: any) {
      setErr(e?.message || "Failed to revoke invite");
    }
  }

  async function rotateJoinCode() {
    setErr("");
    setMsg("");
    try {
      const res = await apiFetch<{ join_code: string }>("/api/owner/join-code/rotate", {
        method: "POST",
      });
      setMsg(`Workspace Join Code rotated cleanly to ${res.join_code}.`);
      await refreshAll();
    } catch (e: any) {
      setErr(e?.message || "Failed to rotate workspace join code");
    }
  }

  async function addDirectMember(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setMsg("");
    try {
      const created = await apiFetch<OwnerMember>("/api/owner/users", {
        method: "POST",
        body: JSON.stringify({
          ...newUser,
          department_id: newUser.department_id || dash?.departments?.[0]?.id || null,
          job_title: newUser.role.replace(/_/g, " "),
        }),
      });
      setMsg(`Assigned ${created.full_name} directly as ${created.role}.`);
      setNewUser((p) => ({ ...p, full_name: "", email: "", password: "" }));
      await refreshAll();
    } catch (e: any) {
      setErr(e?.message || "Could not create user");
    }
  }

  async function updateMember(member: OwnerMember, patch: { role?: string; is_active?: boolean }) {
    setErr("");
    setMsg("");
    try {
      const updated = await apiFetch<OwnerMember>(`/api/owner/users/${member.id}/role`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      setMsg(`Updated ${updated.full_name} (${updated.role}).`);
      await refreshAll();
    } catch (e: any) {
      setErr(e?.message || "Could not update member");
    }
  }

  async function transferOwnership(e: React.FormEvent) {
    e.preventDefault();
    if (!transferTargetId) return;
    setErr("");
    setMsg("");
    try {
      const res = await apiFetch<{ new_owner_email: string; your_new_role: string }>(
        "/api/owner/transfer-ownership",
        {
          method: "POST",
          body: JSON.stringify({
            target_user_id: transferTargetId,
            confirm_password: transferPassword,
            demote_self_to: demoteSelfTo,
          }),
        }
      );
      setTransferPassword("");
      setMsg(
        `Promoted ${res.new_owner_email} to Organization Owner. Your role is now ${res.your_new_role}.`
      );
      if (res.your_new_role !== "Org_Admin") {
        setTimeout(() => logout(), 1200);
      } else {
        await refreshAll();
      }
    } catch (e: any) {
      setErr(e?.message || "Ownership transfer failed");
    }
  }

  function copyValue(tag: string, value: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(value);
      setCopiedTag(tag);
      setTimeout(() => setCopiedTag(""), 2000);
    }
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
        portalTitle="Organization Owner Console"
        portalSubtitle="Strictly reserved for your Organization Owner (Org_Admin) to verify & approve team requests, issue role invite codes, and manage ownership."
        badgeLabel="AgentsAtMe • Owner Governance"
        allowedRoles={["Org_Admin"]}
        deniedMessage="Access denied: only the authorized Organization Owner (Org_Admin) can approve team access or change company roles."
        onAuthenticated={bootstrap}
      />
    );
  }

  const pending = dash?.pending_requests || [];
  const activeUsers = dash?.active_users || [];
  const rejected = dash?.rejected_requests || [];
  const invites = dash?.invite_codes || [];
  const depts = dash?.departments || [];
  const joinCode = dash?.organization?.join_code || org.join_code || "";
  const originUrl = typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:8000";

  const userInitials =
    user.full_name
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0])
      .join("")
      .toUpperCase() || "OW";

  return (
    <div className="h-screen overflow-hidden bg-[#FAF8F5] text-[#1C1635] flex">
      <SunRayBurstOverlay sunBurst={sunBurst} />
      {mobileNavOpen && (
        <div
          onClick={() => setMobileNavOpen(false)}
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 w-72 bg-[#EFEAFF] border-r border-[#DDD3FF] p-4 flex flex-col justify-between shrink-0 overflow-y-auto transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileNavOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full"
        }`}
      >
        <div>
          <div className="flex items-center justify-between gap-2 px-2 py-1.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#7C3AED] text-white flex items-center justify-center shrink-0">
                <Crown className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="font-extrabold text-sm text-[#1C1635] truncate">Owner Console</div>
                <div className="text-[11px] text-[#5F5A75] truncate">{org.name}</div>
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
                ["approvals", `Pending Approvals (${pending.length})`, Clock],
                ["invites", "Invites & Workspace Code", KeyRound],
                ["team", `Team & Ownership (${activeUsers.length})`, Users],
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
                <span className="truncate">{label}</span>
              </button>
            ))}
          </nav>
        </div>

        <div className="mt-6 pt-4 border-t border-[#DDD3FF] space-y-2.5 text-xs">
          <div className="w-full p-2 rounded-2xl border bg-white/80 border-[#DDD3FF] text-[#1C1635] flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-[#5B3FD9] text-white font-extrabold text-xs flex items-center justify-center shrink-0">
              {userInitials}
            </div>
            <div className="min-w-0 flex-1">
              <div className="font-bold truncate">{user.full_name}</div>
              <div className="text-[11px] text-[#5F5A75] truncate">Workspace Owner</div>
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
              AgentsAtMe Organization Owner Governance
            </span>
          </div>
          <button
            type="button"
            onClick={refreshAll}
            className="px-3 py-1.5 rounded-xl bg-[#EFEAFF] hover:bg-[#E4DCFF] text-[#4A30B8] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Sync Queue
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

            {/* Quick Summary KPI Row */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white border border-[#E5E0EE] rounded-2xl p-4 shadow-sm">
                <div className="text-xs font-semibold text-[#5F5A75]">Waiting Approval</div>
                <div className="text-2xl font-extrabold text-[#FF6B3D] mt-1">{pending.length}</div>
              </div>
              <div className="bg-white border border-[#E5E0EE] rounded-2xl p-4 shadow-sm">
                <div className="text-xs font-semibold text-[#5F5A75]">Active Team Members</div>
                <div className="text-2xl font-extrabold text-emerald-600 mt-1">{activeUsers.length}</div>
              </div>
              <div className="bg-white border border-[#E5E0EE] rounded-2xl p-4 shadow-sm">
                <div className="text-xs font-semibold text-[#5F5A75]">Active Invite Codes</div>
                <div className="text-2xl font-extrabold text-[#5B3FD9] mt-1">
                  {invites.filter((i) => !i.revoked && !i.expired && i.used_count < i.max_uses).length}
                </div>
              </div>
              <div className="bg-white border border-[#E5E0EE] rounded-2xl p-4 shadow-sm">
                <div className="text-xs font-semibold text-[#5F5A75]">Workspace Join Code</div>
                <div className="text-lg font-mono font-extrabold text-[#1C1635] mt-1.5">
                  {joinCode || "—"}
                </div>
              </div>
            </div>

            {tab === "approvals" && (
              <div className="space-y-6">
                <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-lg font-extrabold text-[#1C1635]">
                        Pending Access Requests ({pending.length})
                      </h2>
                      <p className="text-xs text-[#5F5A75] mt-0.5">
                        Every self-registered applicant has already verified their Email Domino OTP. Approve or decline their portal access below.
                      </p>
                    </div>
                  </div>

                  {pending.length === 0 ? (
                    <div className="p-8 rounded-2xl border-2 border-dashed border-[#DDD3FF] bg-[#FAF8F5] text-center space-y-2 text-xs text-[#5F5A75]">
                      <UserCheck className="w-8 h-8 text-[#5B3FD9] mx-auto" />
                      <div className="font-bold text-[#1C1635]">No pending signup requests</div>
                      <div>
                        Share your Workspace Join Code (<code className="font-mono font-bold">{joinCode}</code>) or create an Invite Code so teammates can request access on <code className="font-mono">/</code>, <code className="font-mono">/it</code>, or <code className="font-mono">/admin</code>.
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {pending.map((req) => (
                        <div
                          key={req.id}
                          className="p-5 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] space-y-4 text-xs"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-base font-extrabold text-[#1C1635]">
                                  {req.full_name}
                                </span>
                                <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-bold text-[11px] inline-flex items-center gap-1">
                                  <CheckCircle2 className="w-3 h-3" /> Email OTP Verified
                                </span>
                                <span className="px-2.5 py-0.5 rounded-full bg-[#EFEAFF] border border-[#DDD3FF] text-[#4A30B8] font-bold text-[11px]">
                                  Requested: {req.requested_role || req.role}
                                </span>
                              </div>
                              <div className="text-[#5F5A75] mt-1">
                                {req.email} • Submitted{" "}
                                {req.created_at ? formatShortDate(req.created_at) : "recently"}
                              </div>
                            </div>
                          </div>

                          {req.request_note && (
                            <div className="p-3 rounded-xl bg-white border border-[#E5E0EE] text-[#463B70]">
                              <strong>Applicant Note:</strong> {req.request_note}
                            </div>
                          )}

                          <div className="grid sm:grid-cols-3 gap-3">
                            <div>
                              <label className="block font-bold text-[#463B70] mb-1">
                                Assign Final Role
                              </label>
                              <select
                                value={roleOverrides[req.id] || req.requested_role || "Department_Operator"}
                                onChange={(e) =>
                                  setRoleOverrides({ ...roleOverrides, [req.id]: e.target.value })
                                }
                                className="w-full px-3 py-2 rounded-xl bg-white border border-[#DDD3FF] text-[#1C1635] font-semibold"
                              >
                                {ALL_ROLES.map((r) => (
                                  <option key={r.value} value={r.value}>
                                    {r.label}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div>
                              <label className="block font-bold text-[#463B70] mb-1">
                                Assign Department
                              </label>
                              <select
                                value={deptOverrides[req.id] || req.department_id || ""}
                                onChange={(e) =>
                                  setDeptOverrides({ ...deptOverrides, [req.id]: e.target.value })
                                }
                                className="w-full px-3 py-2 rounded-xl bg-white border border-[#DDD3FF] text-[#1C1635]"
                              >
                                {depts.map((d) => (
                                  <option key={d.id} value={d.id}>
                                    {d.name}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div>
                              <label className="block font-bold text-[#463B70] mb-1">
                                Owner Decision Note
                              </label>
                              <input
                                value={decisionNotes[req.id] || ""}
                                onChange={(e) =>
                                  setDecisionNotes({ ...decisionNotes, [req.id]: e.target.value })
                                }
                                placeholder="Approved for IT security duty..."
                                className="w-full px-3 py-2 rounded-xl bg-white border border-[#DDD3FF] text-[#1C1635]"
                              />
                            </div>
                          </div>

                          <div className="flex flex-wrap gap-2.5 pt-1">
                            <button
                              type="button"
                              disabled={busyId === req.id}
                              onClick={() => decideRequest(req, "approved")}
                              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Approve & Grant Access
                            </button>
                            <button
                              type="button"
                              disabled={busyId === req.id}
                              onClick={() => decideRequest(req, "rejected")}
                              className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Decline Request
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {rejected.length > 0 && (
                  <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-3 shadow-sm">
                    <h3 className="text-sm font-extrabold text-[#1C1635]">
                      Recently Declined Requests ({rejected.length})
                    </h3>
                    <div className="space-y-2 text-xs">
                      {rejected.map((r) => (
                        <div
                          key={r.id}
                          className="p-3 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] flex flex-wrap items-center justify-between gap-2"
                        >
                          <div>
                            <span className="font-bold text-[#1C1635]">{r.full_name}</span> ({r.email}) — requested{" "}
                            <strong>{r.requested_role}</strong>
                            {r.decision_note ? ` • Note: ${r.decision_note}` : ""}
                          </div>
                          <button
                            type="button"
                            onClick={() => decideRequest(r, "approved")}
                            className="px-3 py-1 rounded-xl bg-[#EFEAFF] hover:bg-[#E4DCFF] text-[#4A30B8] font-bold cursor-pointer"
                          >
                            Reconsider & Approve
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {tab === "invites" && (
              <div className="space-y-6">
                {/* Rotatable Workspace Join Code & Direct Links */}
                <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-extrabold text-[#1C1635]">
                        Organization Workspace Join Code
                      </h2>
                      <p className="text-xs text-[#5F5A75] mt-0.5">
                        Teammates enter this code when requesting access on <code className="font-mono">/</code>, <code className="font-mono">/it</code>, or <code className="font-mono">/admin</code>. Every request requires Email OTP + your final approval above.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={rotateJoinCode}
                      className="px-3.5 py-2 rounded-xl bg-[#EFEAFF] hover:bg-[#E4DCFF] text-[#4A30B8] text-xs font-bold cursor-pointer"
                    >
                      Rotate Code
                    </button>
                  </div>

                  <div className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] flex flex-wrap items-center justify-between gap-3">
                    <div className="font-mono text-2xl font-black tracking-widest text-[#5B3FD9]">
                      {joinCode}
                    </div>
                    <div className="flex flex-wrap gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => copyValue("join", joinCode)}
                        className="px-3 py-1.5 rounded-xl bg-white border border-[#DDD3FF] font-bold text-[#1C1635] inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedTag === "join" ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                        Copy Code
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          copyValue("link_emp", `${originUrl}/register?workspace=${joinCode}`)
                        }
                        className="px-3 py-1.5 rounded-xl bg-white border border-[#DDD3FF] font-bold text-[#463B70] cursor-pointer"
                      >
                        {copiedTag === "link_emp" ? "Copied Staff Link!" : "Copy Staff Link"}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          copyValue("link_it", `${originUrl}/it?workspace=${joinCode}`)
                        }
                        className="px-3 py-1.5 rounded-xl bg-white border border-[#DDD3FF] font-bold text-[#463B70] cursor-pointer"
                      >
                        {copiedTag === "link_it" ? "Copied IT Link!" : "Copy IT Link"}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          copyValue("link_admin", `${originUrl}/admin?workspace=${joinCode}`)
                        }
                        className="px-3 py-1.5 rounded-xl bg-white border border-[#DDD3FF] font-bold text-[#463B70] cursor-pointer"
                      >
                        {copiedTag === "link_admin" ? "Copied Admin Link!" : "Copy Admin Link"}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Single-Use Role Invite Builder */}
                <div className="grid lg:grid-cols-12 gap-6">
                  <form
                    onSubmit={createInviteCode}
                    className="lg:col-span-5 bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4 shadow-sm text-xs"
                  >
                    <h3 className="text-base font-extrabold text-[#1C1635]">
                      Mint Signed Role Invite Code
                    </h3>
                    <div>
                      <label className="block font-bold text-[#463B70] mb-1">Locked Role</label>
                      <select
                        value={inviteForm.assigned_role}
                        onChange={(e) =>
                          setInviteForm({ ...inviteForm, assigned_role: e.target.value })
                        }
                        className="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-[#1C1635] font-semibold"
                      >
                        {ALL_ROLES.map((r) => (
                          <option key={r.value} value={r.value}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-[#463B70] mb-1">
                        Lock to Specific Email (optional)
                      </label>
                      <input
                        type="email"
                        value={inviteForm.target_email}
                        onChange={(e) =>
                          setInviteForm({ ...inviteForm, target_email: e.target.value })
                        }
                        placeholder="rohan.it@company.com"
                        className="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-[#1C1635]"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block font-bold text-[#463B70] mb-1">Max Uses</label>
                        <input
                          type="number"
                          min={1}
                          max={50}
                          value={inviteForm.max_uses}
                          onChange={(e) =>
                            setInviteForm({ ...inviteForm, max_uses: Number(e.target.value) || 1 })
                          }
                          className="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-[#1C1635]"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-[#463B70] mb-1">Expires (Hours)</label>
                        <input
                          type="number"
                          min={1}
                          max={720}
                          value={inviteForm.expires_hours}
                          onChange={(e) =>
                            setInviteForm({
                              ...inviteForm,
                              expires_hours: Number(e.target.value) || 72,
                            })
                          }
                          className="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-[#1C1635]"
                        />
                      </div>
                    </div>
                    <label className="p-3 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] flex items-start gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={inviteForm.require_owner_final_approval}
                        onChange={(e) =>
                          setInviteForm({
                            ...inviteForm,
                            require_owner_final_approval: e.target.checked,
                          })
                        }
                        className="accent-[#5B3FD9] mt-0.5"
                      />
                      <span className="text-[#463B70] leading-relaxed">
                        <strong>Require final Owner approval after Email OTP</strong> (keep checked so invitees also appear in Pending Approvals before login).
                      </span>
                    </label>
                    <button
                      type="submit"
                      className="w-full py-2.5 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white font-bold border-b-2 border-[#C8431A] cursor-pointer"
                    >
                      Generate Invite Code
                    </button>

                    {latestCreatedInvite && (
                      <div className="p-3 rounded-xl bg-[#EFEAFF] border border-[#DDD3FF] space-y-1">
                        <div className="font-bold text-[#4A30B8]">Latest Invite Code:</div>
                        <div className="font-mono text-sm font-black text-[#1C1635]">
                          {latestCreatedInvite}
                        </div>
                      </div>
                    )}
                  </form>

                  <div className="lg:col-span-7 bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4 shadow-sm">
                    <h3 className="text-base font-extrabold text-[#1C1635]">
                      Issued Role Invite Codes ({invites.length})
                    </h3>
                    {invites.length === 0 ? (
                      <div className="text-xs text-[#5F5A75]">No custom role invite codes generated yet.</div>
                    ) : (
                      <div className="space-y-2.5 max-h-96 overflow-y-auto text-xs">
                        {invites.map((inv) => (
                          <div
                            key={inv.id}
                            className="p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="font-mono font-bold text-[#1C1635]">
                                {inv.code_hint}{" "}
                                <span className="font-sans text-[#5B3FD9]">
                                  • {inv.assigned_role}
                                </span>
                              </div>
                              <div className="text-[11px] text-[#5F5A75] mt-0.5">
                                Uses: {inv.used_count}/{inv.max_uses} •{" "}
                                {inv.target_email ? `Locked: ${inv.target_email} • ` : ""}
                                {inv.require_owner_final_approval
                                  ? "Requires Final Owner Approval"
                                  : "Pre-Approved on OTP"}
                                {inv.revoked ? " • REVOKED" : inv.expired ? " • EXPIRED" : ""}
                              </div>
                            </div>
                            {!inv.revoked && (
                              <button
                                type="button"
                                onClick={() => revokeInvite(inv.id)}
                                className="p-2 rounded-xl bg-red-50 hover:bg-red-600 text-red-600 hover:text-white border border-red-200 cursor-pointer"
                                title="Revoke invite"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {tab === "team" && (
              <div className="space-y-6">
                <div className="grid lg:grid-cols-12 gap-6">
                  {/* Direct Assign User */}
                  <form
                    onSubmit={addDirectMember}
                    className="lg:col-span-5 bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-3 shadow-sm text-xs"
                  >
                    <div className="font-extrabold text-base text-[#1C1635] flex items-center gap-2">
                      <UserPlus className="w-4 h-4 text-[#FF6B3D]" />
                      Directly Assign Member
                    </div>
                    <p className="text-[#5F5A75]">
                      Pre-provision an approved colleague directly as Organization Owner.
                    </p>
                    <input
                      required
                      value={newUser.full_name}
                      onChange={(e) => setNewUser({ ...newUser, full_name: e.target.value })}
                      placeholder="Full name"
                      className="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-[#1C1635]"
                    />
                    <input
                      required
                      type="email"
                      value={newUser.email}
                      onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
                      placeholder="Work email"
                      className="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-[#1C1635]"
                    />
                    <input
                      required
                      type="password"
                      minLength={8}
                      value={newUser.password}
                      onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                      placeholder="Temporary password (8+ chars)"
                      className="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-[#1C1635]"
                    />
                    <select
                      value={newUser.role}
                      onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-[#1C1635] font-semibold"
                    >
                      {ALL_ROLES.map((r) => (
                        <option key={r.value} value={r.value}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={newUser.department_id}
                      onChange={(e) => setNewUser({ ...newUser, department_id: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-[#1C1635]"
                    >
                      {depts.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="submit"
                      className="w-full py-2.5 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white font-bold border-b-2 border-[#C8431A] cursor-pointer"
                    >
                      Create & Approve Account
                    </button>
                  </form>

                  {/* Active Team Directory */}
                  <div className="lg:col-span-7 bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4 shadow-sm">
                    <h3 className="text-base font-extrabold text-[#1C1635]">
                      Approved Team Directory ({activeUsers.length})
                    </h3>
                    <div className="space-y-2.5 max-h-96 overflow-y-auto text-xs">
                      {activeUsers.map((m) => (
                        <div
                          key={m.id}
                          className="p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-[#1C1635]">
                              {m.full_name}{" "}
                              {m.id === user.id && (
                                <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#EFEAFF] text-[#5B3FD9]">
                                  You
                                </span>
                              )}
                            </div>
                            <div className="text-[#5F5A75]">
                              {m.email} • {m.department_name}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <select
                              value={m.role}
                              disabled={m.id === user.id}
                              onChange={(e) => updateMember(m, { role: e.target.value })}
                              className="px-2.5 py-1.5 rounded-xl bg-white border border-[#DDD3FF] text-[#1C1635] font-semibold"
                            >
                              {ALL_ROLES.map((r) => (
                                <option key={r.value} value={r.value}>
                                  {r.value}
                                </option>
                              ))}
                            </select>
                            {m.id !== user.id && (
                              <button
                                type="button"
                                onClick={() => updateMember(m, { is_active: !(m.is_active ?? true) })}
                                className={`px-2.5 py-1.5 rounded-xl font-bold cursor-pointer ${
                                  m.is_active ?? true
                                    ? "bg-red-50 text-red-600 border border-red-200"
                                    : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                }`}
                              >
                                {m.is_active ?? true ? "Suspend" : "Restore"}
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Leadership Handover / Transfer Ownership */}
                <form
                  onSubmit={transferOwnership}
                  className="bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4 shadow-sm text-xs"
                >
                  <div className="flex items-center gap-2 text-base font-extrabold text-[#1C1635]">
                    <ShieldCheck className="w-4 h-4 text-[#5B3FD9]" />
                    Transfer Organization Ownership (Leadership Changeover)
                  </div>
                  <p className="text-[#5F5A75]">
                    Appoint another approved team member as Organization Owner (<code className="font-mono">Org_Admin</code>) when leadership changes, or keep both of you as co-owners.
                  </p>
                  <div className="grid sm:grid-cols-3 gap-3">
                    <select
                      required
                      value={transferTargetId}
                      onChange={(e) => setTransferTargetId(e.target.value)}
                      className="px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-[#1C1635]"
                    >
                      <option value="">Select approved colleague...</option>
                      {activeUsers
                        .filter((m) => m.id !== user.id && (m.is_active ?? true))
                        .map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.full_name} ({m.email})
                          </option>
                        ))}
                    </select>
                    <select
                      value={demoteSelfTo}
                      onChange={(e) => setDemoteSelfTo(e.target.value)}
                      className="px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-[#1C1635]"
                    >
                      <option value="Org_Admin">Keep me as Co-Owner (Org_Admin)</option>
                      <option value="IT_Security_Officer">Step down to IT Security Officer</option>
                      <option value="Infra_Admin">Step down to Infra Admin</option>
                      <option value="Agent_Builder">Step down to Agent Builder</option>
                    </select>
                    <input
                      required
                      type="password"
                      value={transferPassword}
                      onChange={(e) => setTransferPassword(e.target.value)}
                      placeholder="Confirm your current password"
                      className="px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-[#1C1635]"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-5 py-2.5 rounded-xl bg-[#5B3FD9] hover:bg-[#4A30B8] text-white font-bold cursor-pointer"
                  >
                    Confirm Ownership Update
                  </button>
                </form>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
