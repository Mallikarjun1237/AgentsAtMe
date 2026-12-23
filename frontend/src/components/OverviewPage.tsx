import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Clock,
  FileLock2,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type { AgentDefinition, Blueprint, Department, DraftSession, Organization, User } from "../types";
import { formatShortDate, statusBadgeInfo } from "../utils/agentHelpers";

interface Props {
  user: User;
  org: Organization;
  agents: AgentDefinition[];
  blueprints: Blueprint[];
  drafts: DraftSession[];
  departments: Department[];
  totalRuns: number;
  onGoMyAgents: () => void;
  onGoNewAgent: (blueprint?: Blueprint) => void;
  onOpenAgent: (agentId: string) => void;
  onResumeDraft: (draft: DraftSession) => void;
}

export function OverviewPage({
  user,
  org,
  agents,
  blueprints,
  drafts,
  totalRuns,
  onGoMyAgents,
  onGoNewAgent,
  onOpenAgent,
  onResumeDraft,
}: Props) {
  const certifiedCount = agents.filter((a) => a.status === "certified").length;
  const pendingItCount = agents.filter((a) => a.status === "pending_it_review").length;
  const firstName = user.full_name.trim().split(/\s+/)[0] || "there";

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Welcome Hero */}
      <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6 shadow-sm">
        <div className="space-y-2 max-w-2xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#EFEAFF] text-[#5B3FD9] text-xs font-bold">
            <Sparkles className="w-3.5 h-3.5 text-[#FF6B3D]" />
            AgentsAtMe Workspace • {org.name}
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#1C1635] tracking-tight">
            Hi {firstName}, welcome to your private AI workspace
          </h1>
          <p className="text-sm text-[#5F5A75] leading-relaxed">
            Every agent you create here gets its <strong>own private knowledge folder</strong>, interactive playground, analytics, and a simple IT check before company-wide rollout. Nothing ever leaves your office computers.
          </p>
        </div>

        <div className="flex flex-wrap gap-3 shrink-0">
          <button
            onClick={() => onGoNewAgent()}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-sm font-bold border-b-2 border-[#C8431A] transition cursor-pointer shadow-sm"
          >
            <Plus className="w-4 h-4" />
            New Agent
          </button>
          <button
            onClick={onGoMyAgents}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-[#EFEAFF] hover:bg-[#E4DCFF] text-[#4A30B8] text-sm font-bold transition cursor-pointer"
          >
            <Bot className="w-4 h-4" />
            My Agents ({agents.length})
          </button>
        </div>
      </div>

      {/* Stat Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          onClick={onGoMyAgents}
          className="text-left bg-white border border-[#E5E0EE] hover:border-[#5B3FD9] rounded-2xl p-4 shadow-sm transition cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-[#5F5A75]">
            <span>Total Agents</span>
            <Bot className="w-4 h-4 text-[#5B3FD9]" />
          </div>
          <div className="text-2xl font-extrabold text-[#1C1635] mt-2">{agents.length}</div>
          <div className="text-[11px] text-[#7E769B] mt-0.5">Click to open directory</div>
        </button>

        <div className="bg-white border border-[#E5E0EE] rounded-2xl p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs font-semibold text-[#5F5A75]">
            <span>IT Approved & Live</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-extrabold text-[#1C1635] mt-2">{certifiedCount}</div>
          <div className="text-[11px] text-emerald-700 mt-0.5 font-medium">Cleared for daily work</div>
        </div>

        <button
          onClick={onGoMyAgents}
          className="text-left bg-white border border-[#E5E0EE] hover:border-[#FF6B3D] rounded-2xl p-4 shadow-sm transition cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-[#5F5A75]">
            <span>Waiting on IT Check</span>
            <Clock className="w-4 h-4 text-[#FF6B3D]" />
          </div>
          <div className="text-2xl font-extrabold text-[#1C1635] mt-2">{pendingItCount}</div>
          <div className="text-[11px] text-[#C8461E] mt-0.5 font-medium">
            {pendingItCount > 0 ? "Track in My Agents →" : "All caught up"}
          </div>
        </button>

        <div className="bg-white border border-[#E5E0EE] rounded-2xl p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs font-semibold text-[#5F5A75]">
            <span>Total Runs Completed</span>
            <Play className="w-4 h-4 text-[#5B3FD9]" />
          </div>
          <div className="text-2xl font-extrabold text-[#1C1635] mt-2">{totalRuns}</div>
          <div className="text-[11px] text-[#7E769B] mt-0.5">100% local execution</div>
        </div>
      </div>

      {/* Saved Drafts Banner */}
      {drafts.length > 0 && (
        <div className="bg-[#FFF0EA] border border-[#FFD1C2] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-xs text-[#7D2B12]">
            <RotateCcw className="w-4 h-4 text-[#FF6B3D] shrink-0" />
            <div>
              <div className="font-bold">Unfinished Agent Draft Ready</div>
              <div>
                Pick up <strong>{drafts[0].title}</strong> anytime — saved at{" "}
                {formatShortDate(drafts[0].updated_at)}.
              </div>
            </div>
          </div>
          <button
            onClick={() => onResumeDraft(drafts[0])}
            className="px-4 py-2 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-xs font-bold border-b-2 border-[#C8431A] shrink-0 cursor-pointer"
          >
            Resume Building →
          </button>
        </div>
      )}

      {/* Simple 4-step journey card */}
      <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#1C1635]">How an Agent Goes from Idea to Live Team Tool</h2>
            <p className="text-xs text-[#5F5A75] mt-0.5">
              Each agent stays self-contained with its own files, playground, and submits to the IT Portal (<code className="font-mono">/it</code>) for sign-off.
            </p>
          </div>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            {
              step: "1. Create & Add Files",
              desc: "Describe why you need the agent and upload its own private PDFs or Excel sheets.",
              icon: FileLock2,
            },
            {
              step: "2. Test in Playground",
              desc: "Ask real questions on its personal page and inspect cited pages & exact figures.",
              icon: Play,
            },
            {
              step: "3. Send to IT Verifier",
              desc: "Click 'Send to IT Verifier' inside the agent page so an IT officer reviews safety.",
              icon: ShieldCheck,
            },
            {
              step: "4. Team Goes Live",
              desc: "Once approved, track runs, control who can use it, or edit & redeploy anytime.",
              icon: Sparkles,
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.step}
                className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] space-y-1.5"
              >
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#5B3FD9]">
                  <Icon className="w-3.5 h-3.5 text-[#FF6B3D]" />
                  {item.step}
                </div>
                <p className="text-xs text-[#5F5A75] leading-relaxed">{item.desc}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Recent Agents OR Quick Templates */}
      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-[#E5E0EE] rounded-3xl p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#1C1635]">Recent Agents</h2>
            <button
              onClick={onGoMyAgents}
              className="text-xs font-bold text-[#5B3FD9] hover:text-[#FF6B3D] inline-flex items-center gap-1 cursor-pointer"
            >
              View All <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {agents.length === 0 ? (
            <div className="rounded-2xl border-2 border-dashed border-[#DDD3FF] bg-[#FAF8F5] p-6 text-center space-y-3">
              <div className="w-11 h-11 rounded-2xl bg-[#EFEAFF] text-[#5B3FD9] flex items-center justify-center mx-auto">
                <Bot className="w-5 h-5" />
              </div>
              <div className="text-sm font-bold text-[#1C1635]">No agents built yet</div>
              <p className="text-xs text-[#5F5A75] max-w-sm mx-auto">
                Start with a quick goal or pick one of the starter templates on the right.
              </p>
              <button
                onClick={() => onGoNewAgent()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-xs font-bold border-b-2 border-[#C8431A] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Create Your First Agent
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {agents.slice(0, 4).map((a) => {
                const badge = statusBadgeInfo(a.status, a.is_available ?? true);
                return (
                  <button
                    key={a.id}
                    onClick={() => onOpenAgent(a.id)}
                    className="w-full text-left p-4 rounded-2xl bg-[#FAF8F5] hover:bg-[#EFEAFF]/60 border border-[#E5E0EE] hover:border-[#5B3FD9] flex items-center justify-between gap-3 transition cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-sm text-[#1C1635] truncate">{a.name}</span>
                        <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${badge.classes}`}>
                          {badge.label}
                        </span>
                      </div>
                      <div className="text-xs text-[#5F5A75] mt-1 truncate">
                        {a.purpose || a.description || "Private workspace agent"}
                      </div>
                    </div>
                    <ArrowRight className="w-4 h-4 text-[#5B3FD9] shrink-0" />
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-white border border-[#E5E0EE] rounded-3xl p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#1C1635]">Quick-Start Templates</h2>
            <span className="text-[11px] font-semibold text-[#7E769B]">1-Click Remix</span>
          </div>
          <div className="space-y-2.5">
            {blueprints.slice(0, 4).map((bp) => (
              <div
                key={bp.template_id}
                className="p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#5B3FD9]">
                    {bp.category}
                  </div>
                  <div className="font-bold text-xs text-[#1C1635] truncate">{bp.name}</div>
                </div>
                <button
                  onClick={() => onGoNewAgent(bp)}
                  className="px-3 py-1.5 rounded-xl bg-[#5B3FD9] hover:bg-[#4A30B8] text-white text-[11px] font-bold shrink-0 cursor-pointer"
                >
                  Use +
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
