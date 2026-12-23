import { useMemo, useState } from "react";
import {
  ArrowRight,
  Bot,
  FileLock2,
  Play,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import type { AgentDefinition, Department, User } from "../types";
import { formatRoleList, formatShortDate, statusBadgeInfo } from "../utils/agentHelpers";
import { DeleteAgentModal } from "./DeleteAgentModal";

interface Props {
  agents: AgentDefinition[];
  departments: Department[];
  currentUser: User;
  onOpenAgent: (agentId: string) => void;
  onGoNewAgent: () => void;
  onAgentDeleted: (agentId: string) => Promise<void>;
}

export function MyAgentsPage({
  agents,
  departments,
  currentUser,
  onOpenAgent,
  onGoNewAgent,
  onAgentDeleted,
}: Props) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "certified" | "pending_it_review" | "draft">("all");
  const [deletingAgent, setDeletingAgent] = useState<AgentDefinition | null>(null);

  const deptMap = useMemo(() => Object.fromEntries(departments.map((d) => [d.id, d.name])), [departments]);
  const canDelete = currentUser.role === "Org_Admin" || currentUser.role === "Agent_Builder" || currentUser.role === "IT_Security_Officer";

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return agents.filter((a) => {
      if (filter !== "all" && a.status !== filter) return false;
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        (a.purpose || "").toLowerCase().includes(q) ||
        (a.description || "").toLowerCase().includes(q)
      );
    });
  }, [agents, search, filter]);

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {deletingAgent && (
        <DeleteAgentModal
          agent={deletingAgent}
          userEmail={currentUser.email}
          onClose={() => setDeletingAgent(null)}
          onDeleted={onAgentDeleted}
        />
      )}

      {/* Header */}
      <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
        <div>
          <h1 className="text-2xl font-extrabold text-[#1C1635] tracking-tight">My Agents</h1>
          <p className="text-sm text-[#5F5A75] mt-1">
            Click any agent to open its personal workspace—manage its own private knowledge, test in the Playground, edit workflows, or send to IT for approval.
          </p>
        </div>
        <button
          onClick={onGoNewAgent}
          className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-sm font-bold border-b-2 border-[#C8431A] transition shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          New Agent
        </button>
      </div>

      {/* Empty State */}
      {agents.length === 0 ? (
        <div className="bg-white border-2 border-dashed border-[#DDD3FF] rounded-3xl p-10 text-center space-y-4 shadow-sm">
          <div className="w-16 h-16 rounded-3xl bg-[#EFEAFF] text-[#5B3FD9] flex items-center justify-center mx-auto">
            <Bot className="w-8 h-8" />
          </div>
          <div className="space-y-1.5 max-w-md mx-auto">
            <h2 className="text-xl font-bold text-[#1C1635]">You haven't created any agents yet</h2>
            <p className="text-sm text-[#5F5A75] leading-relaxed">
              Ready to launch your first private helper? Build one in minutes—give it its own documents or spreadsheets, play with it live, and send it to IT when ready for your team.
            </p>
          </div>
          <button
            onClick={onGoNewAgent}
            className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-sm font-bold border-b-2 border-[#C8431A] transition cursor-pointer shadow-sm"
          >
            <Plus className="w-4 h-4" />
            Go to + New Agent Builder
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <>
          {/* Filter + Search Bar */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["all", `All (${agents.length})`],
                  ["certified", "IT Approved & Live"],
                  ["pending_it_review", "Waiting on IT"],
                  ["draft", "Draft / Testing"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setFilter(key)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                    filter === key
                      ? "bg-[#5B3FD9] text-white shadow-sm"
                      : "bg-white border border-[#E5E0EE] text-[#463B70] hover:bg-[#EFEAFF]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="relative w-full md:w-72">
              <Search className="w-4 h-4 text-[#7E769B] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search agents by name or purpose..."
                className="w-full pl-9 pr-3.5 py-2 rounded-xl bg-white border border-[#DDD3FF] text-xs font-medium text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
              />
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="bg-white border border-[#E5E0EE] rounded-2xl p-8 text-center text-sm text-[#5F5A75]">
              No agents match your current filter.
            </div>
          ) : (
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filtered.map((agent) => {
                const badge = statusBadgeInfo(agent.status, agent.is_available ?? true);
                return (
                  <div
                    key={agent.id}
                    onClick={() => onOpenAgent(agent.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onOpenAgent(agent.id);
                      }
                    }}
                    className="text-left bg-white border border-[#E5E0EE] hover:border-[#5B3FD9] hover:shadow-md rounded-3xl p-5 flex flex-col justify-between gap-4 transition cursor-pointer group"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-[#EFEAFF] text-[#5B3FD9] flex items-center justify-center shrink-0 group-hover:bg-[#5B3FD9] group-hover:text-white transition">
                            <Bot className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="font-bold text-base text-[#1C1635] truncate">{agent.name}</div>
                            <div className="text-[11px] font-medium text-[#7E769B]">
                              {agent.department_name || deptMap[agent.department_id] || "Workspace"} • v
                              {agent.active_version?.version_number || 1}
                            </div>
                          </div>
                        </div>

                        <span
                          className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border shrink-0 ${badge.classes}`}
                        >
                          {badge.label}
                        </span>
                      </div>

                      <p className="text-xs text-[#5F5A75] leading-relaxed line-clamp-2">
                        {agent.purpose || agent.description || "Custom agent waiting for description."}
                      </p>

                      <div className="grid grid-cols-2 gap-2 text-[11px] text-[#463B70]">
                        <div className="p-2 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE] flex items-center gap-1.5">
                          <FileLock2 className="w-3.5 h-3.5 text-[#5B3FD9] shrink-0" />
                          <span className="truncate font-semibold">
                            {agent.knowledge_count ?? 0} private file{(agent.knowledge_count ?? 0) === 1 ? "" : "s"}
                          </span>
                        </div>
                        <div className="p-2 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE] flex items-center gap-1.5">
                          <Play className="w-3.5 h-3.5 text-[#FF6B3D] shrink-0" />
                          <span className="truncate font-semibold">{agent.runs_count ?? 0} runs</span>
                        </div>
                      </div>

                      <div className="space-y-1 text-[11px] text-[#5F5A75]">
                        <div className="flex items-center gap-1.5 truncate">
                          <Users className="w-3.5 h-3.5 text-[#7E769B] shrink-0" />
                          <span className="truncate">Who can use: {formatRoleList(agent.allowed_roles)}</span>
                        </div>
                        <div className="flex items-center gap-1.5 truncate">
                          <ShieldCheck className="w-3.5 h-3.5 text-[#7E769B] shrink-0" />
                          <span className="truncate">
                            Made {formatShortDate(agent.created_at)}
                            {agent.creator_name ? ` by ${agent.creator_name}` : ""}
                            {agent.approver_name ? ` • Approved by ${agent.approver_name}` : ""}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="pt-3 border-t border-[#F0ECF8] flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#5B3FD9] group-hover:text-[#FF6B3D] inline-flex items-center gap-1.5 transition">
                        Open Playground & Settings
                        <ArrowRight className="w-4 h-4" />
                      </span>

                      {canDelete && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeletingAgent(agent);
                          }}
                          aria-label={`Delete ${agent.name}`}
                          title={`Delete ${agent.name}`}
                          className="p-2 rounded-xl bg-red-50 hover:bg-red-600 border border-red-200 hover:border-red-600 text-red-600 hover:text-white transition cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
