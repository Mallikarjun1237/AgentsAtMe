import { useEffect, useState } from "react";
import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  Circle,
  Database,
  FolderSync,
  LogOut,
  Menu,
  PanelLeftClose,
  Play,
  RotateCcw,
  Server,
  ShieldCheck,
  Sparkles,
  Trophy,
  WifiOff,
  X,
} from "lucide-react";
import { apiFetch, getToken, setToken } from "./api";
import { AgentRunner } from "./components/AgentRunner";
import { AgentStudio } from "./components/AgentStudio";
import { AgentsDashboard } from "./components/AgentsDashboard";
import { AutomationsHub } from "./components/AutomationsHub";
import { ClusterMonitor } from "./components/ClusterMonitor";
import { GovernanceCenter } from "./components/GovernanceCenter";
import { KnowledgeVault } from "./components/KnowledgeVault";
import { LegalGateModal } from "./components/LegalGateModal";
import { OnboardingGate } from "./components/OnboardingGate";
import { ProfilePage } from "./components/ProfilePage";
import type {
  AgentDSLSpec,
  AgentDefinition,
  Blueprint,
  Department,
  DraftSession,
  LegalStatus,
  Organization,
  User,
} from "./types";

type Tab =
  | "dashboard"
  | "studio"
  | "knowledge"
  | "automations"
  | "runner"
  | "cluster"
  | "governance"
  | "profile";

const TAB_PATHS: Record<Tab, string> = {
  dashboard: "/dashboard",
  studio: "/studio",
  knowledge: "/knowledge",
  automations: "/automations",
  runner: "/runner",
  cluster: "/cluster",
  governance: "/governance",
  profile: "/profile",
};

const TAB_LABELS: Record<Tab, string> = {
  dashboard: "My Agents",
  studio: "Agent Studio",
  knowledge: "Knowledge Vault",
  automations: "Automations",
  runner: "Run & Approvals",
  cluster: "LAN Cluster",
  governance: "IT & Safety",
  profile: "User Profile",
};

function readTabFromUrl(): Tab {
  if (typeof window === "undefined") return "dashboard";
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  const found = (Object.entries(TAB_PATHS) as Array<[Tab, string]>).find(([, p]) => p === path);
  return found ? found[0] : "dashboard";
}

interface NavHistoryState {
  tab?: Tab;
  navIndex?: number;
  runnerAgentId?: string | null;
}

export function App() {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [org, setOrg] = useState<Organization | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [legalStatus, setLegalStatus] = useState<LegalStatus | null>(null);

  const [tab, setTab] = useState<Tab>(readTabFromUrl);
  const [navIndex, setNavIndex] = useState(0);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [desktopCollapsed, setDesktopCollapsed] = useState(false);
  const [agents, setAgents] = useState<AgentDefinition[]>([]);
  const [blueprints, setBlueprints] = useState<Blueprint[]>([]);
  const [drafts, setDrafts] = useState<DraftSession[]>([]);
  const [fileCount, setFileCount] = useState(0);
  const [runCount, setRunCount] = useState(0);

  const [studioEditingAgent, setStudioEditingAgent] = useState<AgentDefinition | null>(null);
  const [studioTemplateId, setStudioTemplateId] = useState<string | null>(null);
  const [studioDraftId, setStudioDraftId] = useState<string | null>(null);
  const [studioSpec, setStudioSpec] = useState<AgentDSLSpec | null>(null);
  const [runnerAgentId, setRunnerAgentId] = useState<string | null>(null);
  const [onboardingMode, setOnboardingMode] = useState<"login" | "register" | undefined>(undefined);
  const [onboardingNotice, setOnboardingNotice] = useState<string>("");

  function defaultBlankSpec(depts: Department[]): AgentDSLSpec {
    return {
      name: "",
      description: "",
      department_id: depts[0]?.id || "",
      model_preference: "qwen3:8b",
      system_instructions:
        "Answer strictly from uploaded departmental documents and DuckDB tables. Always cite filenames and page numbers.",
      allowed_tools: ["rag_search", "duckdb_sql"],
      knowledge_file_ids: [],
      require_citations: true,
      enforce_zero_egress: true,
      require_human_approval: false,
      nodes: [
        { id: "n1", node_type: "trigger_manual", label: "Staff Trigger", config: {}, position: { x: 80, y: 120 } },
        { id: "n2", node_type: "rag_retriever", label: "Local Knowledge Search", config: {}, position: { x: 320, y: 120 } },
        { id: "n3", node_type: "llm_reasoner", label: "Local LLM Reasoner", config: {}, position: { x: 560, y: 120 } },
      ],
      edges: [
        { id: "e1", source: "n1", target: "n2" },
        { id: "e2", source: "n2", target: "n3" },
      ],
    };
  }

  async function loadWorkspaceData(depts: Department[]) {
    const [agentList, bpRes, draftList, filesList, runsList] = await Promise.all([
      apiFetch<AgentDefinition[]>("/api/studio/agents"),
      apiFetch<{ blueprints: Blueprint[] }>("/api/studio/blueprints"),
      apiFetch<DraftSession[]>("/api/studio/drafts"),
      apiFetch<any[]>("/api/knowledge/files").catch(() => []),
      apiFetch<any[]>("/api/runtime/runs").catch(() => []),
    ]);
    setAgents(agentList);
    setBlueprints(bpRes.blueprints);
    setDrafts(draftList);
    setFileCount(filesList.length);
    setRunCount(runsList.length);
    if (!studioSpec && depts.length > 0) {
      setStudioSpec(defaultBlankSpec(depts));
    }
  }

  async function bootstrap() {
    if (!getToken()) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const me = await apiFetch<{
        user: User;
        organization: Organization;
        departments: Department[];
        legal_status: LegalStatus;
      }>("/api/auth/me");
      setUser(me.user);
      setOrg(me.organization);
      setDepartments(me.departments);
      setLegalStatus(me.legal_status);
      if (me.legal_status.all_accepted) {
        await loadWorkspaceData(me.departments);
      }
    } catch {
      setToken(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    bootstrap();
  }, []);

  const inWorkspace = Boolean(user && org && (!legalStatus || legalStatus.all_accepted));

  useEffect(() => {
    if (!inWorkspace || typeof window === "undefined") return;
    const currentState = window.history.state as NavHistoryState | null;
    if (!currentState?.tab) {
      const initialTab = readTabFromUrl();
      setTab(initialTab);
      setNavIndex(0);
      window.history.replaceState(
        { tab: initialTab, navIndex: 0, runnerAgentId } satisfies NavHistoryState,
        "",
        TAB_PATHS[initialTab]
      );
    }

    function handlePopState(event: PopStateEvent) {
      const st = event.state as NavHistoryState | null;
      const nextTab = st?.tab || readTabFromUrl();
      setTab(nextTab);
      setNavIndex(typeof st?.navIndex === "number" ? st.navIndex : 0);
      if (st && "runnerAgentId" in st) {
        setRunnerAgentId(st.runnerAgentId ?? null);
      }
      setMobileNavOpen(false);
    }

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [inWorkspace]);

  function navigateTo(
    nextTab: Tab,
    opts?: { runnerAgentId?: string | null; forcePush?: boolean }
  ) {
    setMobileNavOpen(false);
    const nextRunnerId = opts && "runnerAgentId" in opts ? opts.runnerAgentId ?? null : runnerAgentId;
    if (opts && "runnerAgentId" in opts) {
      setRunnerAgentId(nextRunnerId);
    }
    if (nextTab === tab && !opts?.forcePush) {
      return;
    }
    const nextIndex = navIndex + 1;
    setTab(nextTab);
    setNavIndex(nextIndex);
    if (typeof window !== "undefined") {
      window.history.pushState(
        { tab: nextTab, navIndex: nextIndex, runnerAgentId: nextRunnerId } satisfies NavHistoryState,
        "",
        TAB_PATHS[nextTab]
      );
    }
  }

  function logout(targetMode: "login" | "register" = "login", notice = "") {
    setToken(null);
    setUser(null);
    setOrg(null);
    setLegalStatus(null);
    setTab("dashboard");
    setNavIndex(0);
    setMobileNavOpen(false);
    setOnboardingMode(targetMode);
    setOnboardingNotice(notice);
    if (typeof window !== "undefined") {
      const nextPath = targetMode === "register" ? "/register" : "/login";
      window.history.replaceState({ authMode: targetMode }, "", nextPath);
    }
  }

  function startFromBlueprint(bp: Blueprint) {
    setStudioEditingAgent(null);
    setStudioTemplateId(bp.template_id);
    setStudioDraftId(null);
    setStudioSpec({
      ...bp.default_spec,
      name: `${bp.name} (Custom)`,
      description: bp.description,
      department_id: departments[0]?.id || "",
      knowledge_file_ids: [],
    });
    navigateTo("studio", { forcePush: true });
  }

  function startBlank() {
    setStudioEditingAgent(null);
    setStudioTemplateId(null);
    setStudioDraftId(null);
    setStudioSpec(defaultBlankSpec(departments));
    navigateTo("studio", { forcePush: true });
  }

  function openEditAgent(agent: AgentDefinition) {
    setStudioEditingAgent(agent);
    setStudioTemplateId(agent.template_id);
    setStudioDraftId(null);
    if (agent.active_version) {
      setStudioSpec(agent.active_version.spec);
    }
    navigateTo("studio", { forcePush: true });
  }

  function resumeDraft(draft: DraftSession) {
    const base = defaultBlankSpec(departments);
    setStudioEditingAgent(
      draft.agent_id ? agents.find((a) => a.id === draft.agent_id) || null : null
    );
    setStudioTemplateId(draft.draft_state.template_id || null);
    setStudioDraftId(draft.id);
    setStudioSpec({
      ...base,
      ...draft.draft_state,
      department_id: draft.draft_state.department_id || base.department_id,
    });
    navigateTo("studio", { forcePush: true });
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FAF8F5] flex items-center justify-center text-[#5F5A75] text-sm font-medium">
        Opening your SovereignForge workspace...
      </div>
    );
  }

  if (!user || !org) {
    return (
      <OnboardingGate
        onAuthenticated={async () => {
          setOnboardingNotice("");
          await bootstrap();
        }}
        defaultMode={onboardingMode}
        notice={onboardingNotice}
      />
    );
  }

  if (legalStatus && !legalStatus.all_accepted) {
    return (
      <LegalGateModal
        legalStatus={legalStatus}
        user={user}
        onAccepted={bootstrap}
        onBackToSignIn={() => logout("login", "Signed out. Sign back in anytime to continue setup.")}
        onRegistrationCancelled={() =>
          logout("register", "Pending registration was cancelled cleanly.")
        }
      />
    );
  }

  const navItems: Array<{ id: Tab; label: string; icon: any }> = [
    { id: "dashboard", label: "My Agents", icon: Bot },
    { id: "studio", label: "Agent Studio", icon: Sparkles },
    { id: "knowledge", label: "Knowledge Vault", icon: Database },
    { id: "automations", label: "Automations", icon: FolderSync },
    { id: "runner", label: "Run & Approvals", icon: Play },
    { id: "cluster", label: "LAN Cluster", icon: Server },
    { id: "governance", label: "IT & Safety", icon: ShieldCheck },
  ];

  const hasCertified = agents.some((a) => a.status === "certified");
  const quests: Array<{ label: string; done: boolean; target: Tab }> = [
    { label: "Upload first file", done: fileCount > 0, target: "knowledge" },
    { label: "Build an agent", done: agents.length > 0, target: "studio" },
    { label: "Test run agent", done: runCount > 0, target: "runner" },
    { label: "IT certify live", done: hasCertified, target: "governance" },
  ];
  const completedQuests = quests.filter((q) => q.done).length;
  const questPct = Math.round((completedQuests / quests.length) * 100);

  const userInitials =
    user.full_name
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0])
      .join("")
      .toUpperCase() || "SF";

  return (
    <div className="h-screen overflow-hidden bg-[#FAF8F5] text-[#1C1635] flex">
      {/* Backdrop for narrow/mobile slide-out sidebar drawer */}
      {mobileNavOpen && (
        <div
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
          className="fixed inset-0 z-40 bg-[#1C1635]/35 backdrop-blur-[1px] lg:hidden"
        />
      )}

      <aside
        aria-label="Workspace navigation"
        className={`fixed inset-y-0 left-0 z-50 w-72 bg-[#EFEAFF] border-r border-[#DDD3FF] p-4 flex flex-col justify-between shrink-0 overflow-y-auto transition-transform duration-200 ease-out ${
          mobileNavOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full"
        } ${
          desktopCollapsed ? "lg:hidden" : "lg:static lg:translate-x-0 lg:w-68 lg:h-full"
        }`}
      >
        <div>
          <div className="flex items-center justify-between gap-2 px-2 py-1.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#5B3FD9] text-white flex items-center justify-center shadow-sm shrink-0">
                <Sparkles className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="font-bold text-[#1C1635] leading-none tracking-tight">SovereignForge</div>
                <div className="text-[11px] font-medium text-[#5B3FD9] mt-1 truncate">{org.name}</div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              aria-label="Close navigation menu"
              className="lg:hidden p-1.5 rounded-lg text-[#463B70] hover:bg-[#E4DCFF] cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setDesktopCollapsed(true)}
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              className="hidden lg:inline-flex p-1.5 rounded-lg text-[#463B70] hover:bg-[#E4DCFF] cursor-pointer shrink-0"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          </div>

          <nav className="mt-5 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => navigateTo(item.id)}
                  className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition cursor-pointer ${
                    active
                      ? "bg-[#5B3FD9] text-white shadow-sm"
                      : "text-[#463B70] hover:bg-[#E4DCFF] hover:text-[#1C1635]"
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="mt-6 p-3.5 rounded-2xl bg-white border border-[#DDD3FF] space-y-2.5">
            <div className="flex items-center justify-between text-xs font-bold text-[#1C1635]">
              <span className="inline-flex items-center gap-1.5">
                <Trophy className="w-3.5 h-3.5 text-[#FF6B3D]" />
                Launch Quest
              </span>
              <span className="text-[#FF6B3D]">{completedQuests}/{quests.length}</span>
            </div>
            <div className="h-2 rounded-full bg-[#EFEAFF] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#FF6B3D] transition-all duration-300"
                style={{ width: `${Math.max(questPct, 8)}%` }}
              />
            </div>
            <div className="space-y-1">
              {quests.map((q) => (
                <button
                  key={q.label}
                  onClick={() => navigateTo(q.target)}
                  className="w-full flex items-center gap-2 text-left text-[11px] py-0.5 text-[#463B70] hover:text-[#5B3FD9] cursor-pointer"
                >
                  {q.done ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  ) : (
                    <Circle className="w-3.5 h-3.5 text-[#B4A7EB] shrink-0" />
                  )}
                  <span className={q.done ? "line-through text-[#7E769B]" : "font-medium"}>{q.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-6 pt-4 border-t border-[#DDD3FF] space-y-2.5 text-xs">
          {org.airgap_enforced && (
            <div className="px-2.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 font-medium flex items-center gap-1.5">
              <WifiOff className="w-3.5 h-3.5 shrink-0" />
              Private Local Mode Active
            </div>
          )}
          <button
            type="button"
            onClick={() => navigateTo("profile")}
            className={`w-full p-2.5 rounded-2xl border flex items-center gap-2.5 text-left transition cursor-pointer ${
              tab === "profile"
                ? "bg-[#5B3FD9] border-[#5B3FD9] text-white shadow-sm"
                : "bg-white/80 hover:bg-white border-[#DDD3FF] text-[#1C1635]"
            }`}
          >
            <div
              className={`w-9 h-9 rounded-xl font-extrabold text-xs flex items-center justify-center shrink-0 ${
                tab === "profile"
                  ? "bg-white text-[#5B3FD9]"
                  : "bg-[#5B3FD9] text-white"
              }`}
            >
              {userInitials}
            </div>
            <div className="min-w-0 flex-1">
              <div className="font-bold truncate">{user.full_name}</div>
              <div
                className={`text-[11px] truncate ${
                  tab === "profile" ? "text-white/80" : "text-[#5F5A75]"
                }`}
              >
                {user.role} • View Profile
              </div>
            </div>
          </button>
          <button
            onClick={() => logout("login")}
            className="w-full px-3 py-2 rounded-xl bg-white hover:bg-[#F7F4FF] border border-[#DDD3FF] text-[#463B70] font-medium flex items-center gap-2 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Right Content Shell: Fixed Slim Top Bar (Hamburger + Back + Avatar) + Independently Scrolling Main */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        <header
          className={`h-14 px-4 sm:px-6 bg-white/90 backdrop-blur border-b border-[#E5E0EE] flex items-center justify-between gap-3 shrink-0 ${
            desktopCollapsed || navIndex > 0 ? "" : "lg:hidden"
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-xl bg-[#EFEAFF] hover:bg-[#E4DCFF] border border-[#DDD3FF] text-[#463B70] cursor-pointer shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>

            {desktopCollapsed && (
              <button
                type="button"
                onClick={() => setDesktopCollapsed(false)}
                aria-label="Expand sidebar"
                title="Expand sidebar"
                className="hidden lg:inline-flex p-2 rounded-xl bg-[#EFEAFF] hover:bg-[#E4DCFF] border border-[#DDD3FF] text-[#463B70] cursor-pointer shrink-0"
              >
                <Menu className="w-4 h-4" />
              </button>
            )}

            {navIndex > 0 && (
              <button
                type="button"
                onClick={() => window.history.back()}
                aria-label="Go back to previous page"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#FAF8F5] hover:bg-[#EFEAFF] border border-[#DDD3FF] text-xs font-bold text-[#463B70] cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
            )}

            <div className="font-bold text-sm text-[#1C1635] truncate">
              {TAB_LABELS[tab]}
            </div>
          </div>

          <button
            type="button"
            onClick={() => navigateTo("profile")}
            aria-label="Open profile settings"
            className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-xl border text-xs font-bold cursor-pointer shrink-0 transition ${
              tab === "profile"
                ? "bg-[#5B3FD9] border-[#5B3FD9] text-white"
                : "bg-[#FAF8F5] hover:bg-[#EFEAFF] border-[#DDD3FF] text-[#1C1635]"
            }`}
          >
            <span
              className={`w-6 h-6 rounded-lg font-extrabold text-[10px] flex items-center justify-center ${
                tab === "profile" ? "bg-white text-[#5B3FD9]" : "bg-[#5B3FD9] text-white"
              }`}
            >
              {userInitials}
            </span>
            <span className="hidden sm:inline truncate max-w-[120px]">{user.full_name}</span>
          </button>
        </header>

        <main className="flex-1 overflow-y-auto p-5 sm:p-6 md:p-8">
        {drafts.length > 0 && tab !== "studio" && (
          <div className="mb-6 p-3.5 rounded-2xl bg-[#FFF0EA] border border-[#FFD1C2] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs text-[#7D2B12]">
              <RotateCcw className="w-4 h-4 text-[#FF6B3D] shrink-0" />
              <span>
                Pick up where you left off: <strong>{drafts[0].title}</strong> ({drafts[0].cursor_stage})
              </span>
            </div>
            <button
              onClick={() => resumeDraft(drafts[0])}
              className="px-4 py-1.5 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-xs font-semibold border-b-2 border-[#C8431A] shrink-0 cursor-pointer"
            >
              Resume Draft
            </button>
          </div>
        )}

        {tab === "dashboard" && (
          <AgentsDashboard
            agents={agents}
            blueprints={blueprints}
            departments={departments}
            questsDone={completedQuests}
            questsTotal={quests.length}
            onStartFromBlueprint={startFromBlueprint}
            onStartBlank={startBlank}
            onEditAgent={openEditAgent}
            onRunAgent={(a) => {
              navigateTo("runner", { runnerAgentId: a.id, forcePush: true });
            }}
          />
        )}

        {tab === "studio" && studioSpec && (
          <AgentStudio
            departments={departments}
            initialSpec={studioSpec}
            editingAgent={studioEditingAgent}
            templateId={studioTemplateId}
            draftId={studioDraftId}
            onSaved={async (saved) => {
              setStudioEditingAgent(saved);
              await loadWorkspaceData(departments);
            }}
          />
        )}

        {tab === "knowledge" && (
          <KnowledgeVault
            departments={departments}
            onDataChanged={() => loadWorkspaceData(departments)}
          />
        )}

        {tab === "automations" && <AutomationsHub departments={departments} agents={agents} />}

        {tab === "runner" && (
          <AgentRunner
            agents={agents}
            selectedAgentId={runnerAgentId}
            onRunCompleted={() => loadWorkspaceData(departments)}
          />
        )}

        {tab === "cluster" && <ClusterMonitor />}

        {tab === "governance" && (
          <GovernanceCenter
            agents={agents}
            onRefreshAgents={() => loadWorkspaceData(departments)}
          />
        )}

        {tab === "profile" && (
          <ProfilePage
            user={user}
            org={org}
            departments={departments}
            onUpdated={(next) => {
              setUser(next.user);
              setOrg(next.organization);
              setDepartments(next.departments);
            }}
          />
        )}
        </main>
      </div>
    </div>
  );
}
export default App;
