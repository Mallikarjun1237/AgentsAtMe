import { Suspense, lazy, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  Circle,
  FolderSync,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  Plus,
  ShieldAlert,
  Sparkles,
  Sun,
  Trophy,
  WifiOff,
  X,
} from "lucide-react";
import { apiFetch, getToken, setToken } from "./api";
import { useSmoothMomentumScroll } from "./hooks/useSmoothScroll";
import { SunRayBurstOverlay, usePortalTheme } from "./hooks/usePortalTheme";
import { PageSkeleton, type SkeletonVariant } from "./components/PageSkeleton";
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

const AgentDetailPage = lazy(() =>
  import("./components/AgentDetailPage").then((m) => ({ default: m.AgentDetailPage }))
);
const AutomationsHub = lazy(() =>
  import("./components/AutomationsHub").then((m) => ({ default: m.AutomationsHub }))
);
const LegalGateModal = lazy(() =>
  import("./components/LegalGateModal").then((m) => ({ default: m.LegalGateModal }))
);
const MyAgentsPage = lazy(() =>
  import("./components/MyAgentsPage").then((m) => ({ default: m.MyAgentsPage }))
);
const NewAgentPage = lazy(() =>
  import("./components/NewAgentPage").then((m) => ({ default: m.NewAgentPage }))
);
const OnboardingGate = lazy(() =>
  import("./components/OnboardingGate").then((m) => ({ default: m.OnboardingGate }))
);
const OverviewPage = lazy(() =>
  import("./components/OverviewPage").then((m) => ({ default: m.OverviewPage }))
);
const ProfilePage = lazy(() =>
  import("./components/ProfilePage").then((m) => ({ default: m.ProfilePage }))
);

type Tab =
  | "overview"
  | "agents"
  | "agent_detail"
  | "new_agent"
  | "automations"
  | "profile";

const TAB_PATHS: Record<Exclude<Tab, "agent_detail">, string> = {
  overview: "/overview",
  agents: "/agents",
  new_agent: "/new-agent",
  automations: "/automations",
  profile: "/profile",
};

interface ParsedRoute {
  tab: Tab;
  agentId: string | null;
}

function readRouteFromUrl(): ParsedRoute {
  if (typeof window === "undefined") {
    return { tab: "overview", agentId: null };
  }
  const path = window.location.pathname.replace(/\/+$/, "") || "/";

  if (path.startsWith("/agents/")) {
    const id = path.slice("/agents/".length).split("/")[0];
    if (id) {
      return { tab: "agent_detail", agentId: id };
    }
  }
  if (path === "/agents" || path === "/dashboard" || path === "/runner" || path === "/knowledge") {
    return { tab: "agents", agentId: null };
  }
  if (path === "/new-agent" || path === "/studio") {
    return { tab: "new_agent", agentId: null };
  }
  if (path === "/automations") {
    return { tab: "automations", agentId: null };
  }
  if (path === "/profile") {
    return { tab: "profile", agentId: null };
  }
  return { tab: "overview", agentId: null };
}

function buildUrlForRoute(tab: Tab, agentId?: string | null): string {
  if (tab === "agent_detail" && agentId) {
    return `/agents/${agentId}`;
  }
  if (tab === "agent_detail") {
    return "/agents";
  }
  return TAB_PATHS[tab];
}

interface NavHistoryState {
  tab?: Tab;
  agentId?: string | null;
  navIndex?: number;
}

export function App() {
  const initialRoute = readRouteFromUrl();
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [org, setOrg] = useState<Organization | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [legalStatus, setLegalStatus] = useState<LegalStatus | null>(null);

  const [tab, setTab] = useState<Tab>(initialRoute.tab);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(initialRoute.agentId);
  const [navIndex, setNavIndex] = useState(0);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [desktopCollapsed, setDesktopCollapsed] = useState(false);

  const [agents, setAgents] = useState<AgentDefinition[]>([]);
  const [blueprints, setBlueprints] = useState<Blueprint[]>([]);
  const [drafts, setDrafts] = useState<DraftSession[]>([]);
  const [fileCount, setFileCount] = useState(0);
  const [runCount, setRunCount] = useState(0);

  const [newTemplateId, setNewTemplateId] = useState<string | null>(null);
  const [newDraftId, setNewDraftId] = useState<string | null>(null);
  const [newSpec, setNewSpec] = useState<AgentDSLSpec | null>(null);
  const [newPurpose, setNewPurpose] = useState("");
  const [onboardingMode, setOnboardingMode] = useState<"login" | "register" | undefined>(undefined);
  const [onboardingNotice, setOnboardingNotice] = useState<string>("");

  const { isDark, sunBurst, themeBtnRef, toggleThemeWithSunRays } = usePortalTheme();
  const mainScrollRef = useRef<HTMLElement>(null);
  const mainInnerRef = useRef<HTMLDivElement>(null);

  useSmoothMomentumScroll(mainScrollRef, mainInnerRef, Boolean(user && org));

  function defaultBlankSpec(depts: Department[]): AgentDSLSpec {
    return {
      name: "",
      description: "",
      department_id: depts[0]?.id || "",
      model_preference: "qwen3:8b",
      system_instructions:
        "Answer strictly from this agent's uploaded files and spreadsheet tables. Always cite source filenames and page numbers.",
      allowed_tools: ["rag_search", "duckdb_sql", "report_generator"],
      knowledge_file_ids: [],
      isolated_knowledge: true,
      require_citations: true,
      enforce_zero_egress: true,
      require_human_approval: false,
      nodes: [
        {
          id: "n1",
          node_type: "trigger_manual",
          label: "Staff Trigger",
          config: {},
          position: { x: 60, y: 120 },
        },
        {
          id: "n2",
          node_type: "rag_retriever",
          label: "Read Private Docs",
          config: {},
          position: { x: 260, y: 70 },
        },
        {
          id: "n3",
          node_type: "duckdb_analyst",
          label: "Check Private Spreadsheets",
          config: {},
          position: { x: 260, y: 190 },
        },
        {
          id: "n4",
          node_type: "llm_reasoner",
          label: "Local AI Reasoner",
          config: {},
          position: { x: 520, y: 120 },
        },
      ],
      edges: [
        { id: "e1", source: "n1", target: "n2" },
        { id: "e2", source: "n1", target: "n3" },
        { id: "e3", source: "n2", target: "n4" },
        { id: "e4", source: "n3", target: "n4" },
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
    if (!newSpec && depts.length > 0) {
      setNewSpec(defaultBlankSpec(depts));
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
      const parsed = readRouteFromUrl();
      setTab(parsed.tab);
      setSelectedAgentId(parsed.agentId);
      setNavIndex(0);
      window.history.replaceState(
        {
          tab: parsed.tab,
          agentId: parsed.agentId,
          navIndex: 0,
        } satisfies NavHistoryState,
        "",
        buildUrlForRoute(parsed.tab, parsed.agentId)
      );
    }

    function handlePopState(event: PopStateEvent) {
      const st = event.state as NavHistoryState | null;
      const parsed = readRouteFromUrl();
      const nextTab = st?.tab || parsed.tab;
      const nextAgentId = st && "agentId" in st ? st.agentId ?? null : parsed.agentId;
      setTab(nextTab);
      setSelectedAgentId(nextAgentId);
      setNavIndex(typeof st?.navIndex === "number" ? st.navIndex : 0);
      setMobileNavOpen(false);
    }

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [inWorkspace]);

  function navigateTo(
    nextTab: Tab,
    opts?: { agentId?: string | null; forcePush?: boolean }
  ) {
    setMobileNavOpen(false);
    const nextAgentId =
      opts && "agentId" in opts ? opts.agentId ?? null : nextTab === "agent_detail" ? selectedAgentId : null;

    setSelectedAgentId(nextAgentId);

    const sameRoute = nextTab === tab && nextAgentId === selectedAgentId;
    if (sameRoute && !opts?.forcePush) {
      return;
    }

    const nextIndex = navIndex + 1;
    setTab(nextTab);
    setNavIndex(nextIndex);
    if (typeof window !== "undefined") {
      window.history.pushState(
        {
          tab: nextTab,
          agentId: nextAgentId,
          navIndex: nextIndex,
        } satisfies NavHistoryState,
        "",
        buildUrlForRoute(nextTab, nextAgentId)
      );
    }
  }

  function logout(targetMode: "login" | "register" = "login", notice = "") {
    setToken(null);
    setUser(null);
    setOrg(null);
    setLegalStatus(null);
    setTab("overview");
    setSelectedAgentId(null);
    setNavIndex(0);
    setMobileNavOpen(false);
    setOnboardingMode(targetMode);
    setOnboardingNotice(notice);
    if (typeof window !== "undefined") {
      const nextPath = targetMode === "register" ? "/register" : "/login";
      window.history.replaceState({ authMode: targetMode }, "", nextPath);
    }
  }

  function openNewAgent(bp?: Blueprint) {
    setNewDraftId(null);
    if (bp) {
      setNewTemplateId(bp.template_id);
      setNewPurpose(bp.description);
      setNewSpec({
        ...bp.default_spec,
        name: `${bp.name} (Custom)`,
        description: bp.description,
        department_id: departments[0]?.id || "",
        knowledge_file_ids: [],
        isolated_knowledge: true,
      });
    } else {
      setNewTemplateId(null);
      setNewPurpose("");
      setNewSpec(defaultBlankSpec(departments));
    }
    navigateTo("new_agent", { forcePush: true });
  }

  function resumeDraft(draft: DraftSession) {
    const base = defaultBlankSpec(departments);
    const savedState: any = draft.draft_state || {};
    setNewTemplateId(savedState.template_id || null);
    setNewDraftId(draft.id);
    setNewPurpose(savedState.purpose || savedState.description || "");
    setNewSpec({
      ...base,
      ...savedState,
      department_id: savedState.department_id || base.department_id,
      isolated_knowledge: true,
    });
    navigateTo("new_agent", { forcePush: true });
  }

  if (loading) {
    return <PageSkeleton variant="workspace" />;
  }

  if (!user || !org) {
    return (
      <Suspense fallback={<PageSkeleton variant="workspace" />}>
        <OnboardingGate
          onAuthenticated={async () => {
            setOnboardingNotice("");
            await bootstrap();
          }}
          defaultMode={onboardingMode}
          notice={onboardingNotice}
        />
      </Suspense>
    );
  }

  if (user.role === "IT_Security_Officer" || user.role === "Infra_Admin") {
    const dedicatedPath = user.role === "IT_Security_Officer" ? "/it" : "/admin";
    const dedicatedName =
      user.role === "IT_Security_Officer"
        ? "IT Verification Portal"
        : "System & Worker Admin Portal";
    return (
      <div className="min-h-screen workspace-dot-grid bg-[#FAF8F5] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-[#E5E0EE] rounded-3xl p-7 shadow-xl space-y-4 text-center">
          <div className="w-12 h-12 rounded-2xl bg-[#EFEAFF] text-[#5B3FD9] flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-extrabold text-[#1C1635]">Dedicated Portal Account</h1>
          <p className="text-xs text-[#5F5A75] leading-relaxed">
            Your account (<strong>{user.email}</strong>) holds the{" "}
            <code className="font-mono font-bold">{user.role}</code> role. Open your dedicated{" "}
            <strong>{dedicatedName}</strong> instead of Employee Studio, or sign out to use an
            employee account.
          </p>
          <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
            <a
              href={dedicatedPath}
              className="flex-1 py-2.5 px-4 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold transition text-center"
            >
              Open {dedicatedName} →
            </a>
            <button
              type="button"
              onClick={() => logout("login")}
              className="py-2.5 px-4 rounded-xl bg-[#FAF8F5] hover:bg-[#EFEAFF] border border-[#DDD3FF] text-[#463B70] text-xs font-bold cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (legalStatus && !legalStatus.all_accepted) {
    return (
      <Suspense fallback={<PageSkeleton variant="workspace" />}>
        <LegalGateModal
          legalStatus={legalStatus}
          user={user}
          onAccepted={bootstrap}
          onBackToSignIn={() => logout("login", "Signed out. Sign back in anytime to continue setup.")}
          onRegistrationCancelled={() =>
            logout("register", "Pending registration was cancelled cleanly.")
          }
        />
      </Suspense>
    );
  }

  const navItems: Array<{ id: Exclude<Tab, "agent_detail" | "profile">; label: string; icon: any }> = [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "agents", label: "My Agents", icon: Bot },
    { id: "new_agent", label: "New Agent", icon: Plus },
    { id: "automations", label: "Automations", icon: FolderSync },
  ];

  const currentAgentObj = agents.find((a) => a.id === selectedAgentId) || null;
  const pageTitle =
    tab === "agent_detail"
      ? currentAgentObj
        ? `My Agents / ${currentAgentObj.name}`
        : "Agent Workspace"
      : tab === "overview"
        ? "Overview"
        : tab === "agents"
          ? "My Agents"
          : tab === "new_agent"
            ? "New Agent"
            : tab === "automations"
              ? "Automations"
              : "User Profile";

  const activeSkeleton: SkeletonVariant =
    tab === "agents"
      ? "agents"
      : tab === "agent_detail"
        ? "agent_detail"
        : tab === "new_agent"
          ? "new_agent"
          : tab === "automations"
            ? "automations"
            : tab === "profile"
              ? "profile"
              : "overview";

  const hasCertified = agents.some((a) => a.status === "certified");
  const quests: Array<{ label: string; done: boolean; action: () => void }> = [
    {
      label: "Create first agent",
      done: agents.length > 0,
      action: () => openNewAgent(),
    },
    {
      label: "Add private file",
      done: fileCount > 0,
      action: () =>
        agents[0]
          ? navigateTo("agent_detail", { agentId: agents[0].id, forcePush: true })
          : openNewAgent(),
    },
    {
      label: "Test in Playground",
      done: runCount > 0,
      action: () =>
        agents[0]
          ? navigateTo("agent_detail", { agentId: agents[0].id, forcePush: true })
          : openNewAgent(),
    },
    {
      label: "IT approve live",
      done: hasCertified,
      action: () =>
        agents[0]
          ? navigateTo("agent_detail", { agentId: agents[0].id, forcePush: true })
          : navigateTo("agents"),
    },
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
      .toUpperCase() || "AM";

  return (
    <div className="h-screen overflow-hidden bg-[#FAF8F5] text-[#1C1635] flex">
      <SunRayBurstOverlay sunBurst={sunBurst} />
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
            <button
              type="button"
              onClick={() => navigateTo("overview")}
              className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
            >
              <div className="w-9 h-9 rounded-xl bg-[#5B3FD9] text-white flex items-center justify-center shadow-sm shrink-0">
                <Sparkles className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="font-bold text-[#1C1635] leading-none tracking-tight">AgentsAtMe</div>
                <div className="text-[11px] font-medium text-[#5B3FD9] mt-1 truncate">{org.name}</div>
              </div>
            </button>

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
              const active =
                tab === item.id || (item.id === "agents" && tab === "agent_detail");
              const isNewBtn = item.id === "new_agent";
              return (
                <button
                  key={item.id}
                  onClick={() =>
                    item.id === "new_agent" ? openNewAgent() : navigateTo(item.id)
                  }
                  className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition cursor-pointer ${
                    active
                      ? isNewBtn
                        ? "bg-[#FF6B3D] text-white shadow-sm"
                        : "bg-[#5B3FD9] text-white shadow-sm"
                      : isNewBtn
                        ? "sidebar-new-agent-idle bg-[#FFF3EF] text-[#DF4D29] hover:bg-[#FFE6DE] border border-[#FFD1C4]"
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
              <span className="text-[#FF6B3D]">
                {completedQuests}/{quests.length}
              </span>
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
                  onClick={q.action}
                  className="w-full flex items-center gap-2 text-left text-[11px] py-0.5 text-[#463B70] hover:text-[#5B3FD9] cursor-pointer"
                >
                  {q.done ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  ) : (
                    <Circle className="w-3.5 h-3.5 text-[#B4A7EB] shrink-0" />
                  )}
                  <span className={q.done ? "line-through text-[#7E769B]" : "font-medium"}>
                    {q.label}
                  </span>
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
          <div
            className={`w-full p-2 rounded-2xl border flex items-center gap-2 transition ${
              tab === "profile"
                ? "bg-[#5B3FD9] border-[#5B3FD9] text-white shadow-sm"
                : "bg-white/80 border-[#DDD3FF] text-[#1C1635]"
            }`}
          >
            <button
              type="button"
              onClick={() => navigateTo("profile")}
              className="flex-1 min-w-0 flex items-center gap-2.5 text-left rounded-xl p-0.5 cursor-pointer"
            >
              <div
                className={`w-9 h-9 rounded-xl font-extrabold text-xs flex items-center justify-center shrink-0 ${
                  tab === "profile" ? "bg-white text-[#5B3FD9]" : "bg-[#5B3FD9] text-white"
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
                  {user.role === "Org_Admin" ? "Workspace Owner" : user.role} • Profile
                </div>
              </div>
            </button>

            <button
              ref={themeBtnRef}
              type="button"
              onClick={toggleThemeWithSunRays}
              aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
              title={isDark ? "Switch to light mode" : "Switch to dark mode"}
              className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 transition cursor-pointer ${
                tab === "profile"
                  ? "bg-white/15 hover:bg-white/25 border-white/25 text-white"
                  : isDark
                    ? "bg-[#1A1A20] hover:bg-[#24242D] border-[#2C2C36] text-[#FCD34D]"
                    : "bg-[#EFEAFF] hover:bg-[#E4DCFF] border-[#DDD3FF] text-[#5B3FD9]"
              }`}
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
          <button
            onClick={() => logout("login")}
            className="w-full px-3 py-2 rounded-xl bg-white hover:bg-[#F7F4FF] border border-[#DDD3FF] text-[#463B70] font-medium flex items-center gap-2 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Right Content Shell */}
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

            <div className="font-bold text-sm text-[#1C1635] truncate">{pageTitle}</div>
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

        <main ref={mainScrollRef} className="workspace-dot-grid flex-1 overflow-y-auto p-5 sm:p-6 md:p-8">
          <div ref={mainInnerRef} className="will-change-transform">
            <Suspense fallback={<PageSkeleton variant={activeSkeleton} />}>
              {tab === "overview" && (
                <OverviewPage
                  user={user}
                  org={org}
                  agents={agents}
                  blueprints={blueprints}
                  drafts={drafts}
                  departments={departments}
                  totalRuns={runCount}
                  onGoMyAgents={() => navigateTo("agents")}
                  onGoNewAgent={(bp) => openNewAgent(bp)}
                  onOpenAgent={(id) =>
                    navigateTo("agent_detail", { agentId: id, forcePush: true })
                  }
                  onResumeDraft={resumeDraft}
                />
              )}

              {tab === "agents" && (
                <MyAgentsPage
                  agents={agents}
                  departments={departments}
                  currentUser={user}
                  onOpenAgent={(id) =>
                    navigateTo("agent_detail", { agentId: id, forcePush: true })
                  }
                  onGoNewAgent={() => openNewAgent()}
                  onAgentDeleted={async (deletedId) => {
                    if (selectedAgentId === deletedId) setSelectedAgentId(null);
                    await loadWorkspaceData(departments);
                  }}
                />
              )}

              {tab === "agent_detail" && selectedAgentId && (
                <AgentDetailPage
                  agentId={selectedAgentId}
                  currentUser={user}
                  departments={departments}
                  onBackToAgents={() => navigateTo("agents", { forcePush: true })}
                  onWorkspaceChanged={() => loadWorkspaceData(departments)}
                />
              )}

              {tab === "new_agent" && newSpec && (
                <NewAgentPage
                  departments={departments}
                  blueprints={blueprints}
                  initialSpec={newSpec}
                  initialPurpose={newPurpose}
                  templateId={newTemplateId}
                  draftId={newDraftId}
                  onCreated={async (created) => {
                    await loadWorkspaceData(departments);
                    navigateTo("agent_detail", { agentId: created.id, forcePush: true });
                  }}
                />
              )}

              {tab === "automations" && (
                <AutomationsHub departments={departments} agents={agents} />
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
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  );
}
export default App;
