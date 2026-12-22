import { Bot, Play, Plus, ShieldCheck, Sparkles, Trophy, Wrench } from "lucide-react";
import type { AgentDefinition, Blueprint, Department } from "../types";

interface Props {
  agents: AgentDefinition[];
  blueprints: Blueprint[];
  departments: Department[];
  questsDone?: number;
  questsTotal?: number;
  onStartFromBlueprint: (bp: Blueprint) => void;
  onStartBlank: () => void;
  onEditAgent: (agent: AgentDefinition) => void;
  onRunAgent: (agent: AgentDefinition) => void;
}

export function AgentsDashboard({
  agents,
  blueprints,
  departments,
  questsDone = 0,
  questsTotal = 4,
  onStartFromBlueprint,
  onStartBlank,
  onEditAgent,
  onRunAgent,
}: Props) {
  const deptMap = Object.fromEntries(departments.map((d) => [d.id, d.name]));

  return (
    <div className="space-y-8">
      <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#EFEAFF] text-[#5B3FD9] text-xs font-semibold mb-2">
            <Trophy className="w-3.5 h-3.5 text-[#FF6B3D]" />
            Builder Progress: {questsDone}/{questsTotal} Milestones
          </div>
          <h1 className="text-2xl font-bold text-[#1C1635]">Your Organization's AI Team</h1>
          <p className="text-sm text-[#5F5A75] mt-1">
            Create, customize, and run your own local agents—start from scratch or remix an editable starter blueprint.
          </p>
        </div>
        <button
          onClick={onStartBlank}
          className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-sm font-semibold border-b-2 border-[#C8431A] transition shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Build Custom Agent
        </button>
      </div>

      <div>
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#5F5A75] mb-3">
          Active Workspace Agents ({agents.length})
        </h2>
        {agents.length === 0 ? (
          <div className="border-2 border-dashed border-[#DDD3FF] rounded-3xl p-8 text-center bg-white">
            <div className="w-12 h-12 rounded-2xl bg-[#EFEAFF] text-[#5B3FD9] flex items-center justify-center mx-auto mb-3">
              <Bot className="w-6 h-6" />
            </div>
            <div className="text-[#1C1635] font-bold">Ready to create your first agent!</div>
            <p className="text-xs text-[#5F5A75] mt-1 max-w-md mx-auto">
              Pick any Starter Blueprint below to customize it in 4 fun steps, or click "Build Custom Agent" above.
            </p>
          </div>
        ) : (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
            {agents.map((agent) => (
              <div
                key={agent.id}
                className="bg-white border border-[#E5E0EE] hover:border-[#B4A7EB] rounded-2xl p-5 flex flex-col justify-between shadow-sm transition"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-bold text-[#1C1635]">{agent.name}</div>
                    <span
                      className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border shrink-0 ${
                        agent.status === "certified"
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : agent.status === "pending_it_review"
                            ? "bg-[#FFF0EA] text-[#C8461E] border-[#FFD1C2]"
                            : "bg-[#EFEAFF] text-[#4A30B8] border-[#DDD3FF]"
                      }`}
                    >
                      {agent.status === "certified" ? "IT Certified" : agent.status}
                    </span>
                  </div>
                  <p className="text-xs text-[#5F5A75] mt-2 line-clamp-2">
                    {agent.description || "Custom local agent"}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] text-[#463B70] font-medium">
                    <span className="px-2.5 py-0.5 rounded-lg bg-[#FAF8F5] border border-[#E5E0EE]">
                      {deptMap[agent.department_id] || "Department"}
                    </span>
                    {agent.active_version && (
                      <span className="px-2.5 py-0.5 rounded-lg bg-[#EFEAFF] text-[#5B3FD9]">
                        v{agent.active_version.version_number}
                      </span>
                    )}
                    {agent.active_version?.it_certified && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200">
                        <ShieldCheck className="w-3 h-3" />
                        Cleared
                      </span>
                    )}
                  </div>
                </div>
                <div className="mt-4 pt-3 border-t border-[#F0ECF8] flex gap-2">
                  <button
                    onClick={() => onRunAgent(agent)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-xs font-semibold border-b-2 border-[#C8431A] transition cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Run / Test
                  </button>
                  <button
                    onClick={() => onEditAgent(agent)}
                    className="px-3.5 py-2 rounded-xl bg-[#EFEAFF] hover:bg-[#E4DCFF] text-[#4A30B8] text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    Studio
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <div className="flex items-center gap-2 mb-3">
          <Sparkles className="w-4 h-4 text-[#5B3FD9]" />
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#5F5A75]">
            Editable Starter Blueprints (Remix & Make Yours)
          </h2>
        </div>
        <div className="grid md:grid-cols-2 gap-4">
          {blueprints.map((bp) => (
            <div
              key={bp.template_id}
              className="bg-white border border-[#E5E0EE] hover:border-[#5B3FD9] rounded-2xl p-5 flex flex-col justify-between shadow-sm transition"
            >
              <div>
                <span className="inline-block text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-[#EFEAFF] text-[#5B3FD9]">
                  {bp.category}
                </span>
                <div className="text-base font-bold text-[#1C1635] mt-2">{bp.name}</div>
                <p className="text-xs text-[#5F5A75] mt-1.5 leading-relaxed">{bp.description}</p>
              </div>
              <div className="mt-4 pt-3 border-t border-[#F0ECF8] flex items-center justify-between gap-3">
                <span className="text-[11px] text-[#7E769B] font-medium">
                  {bp.default_spec.nodes.length} blocks • {bp.default_spec.allowed_tools.join(", ")}
                </span>
                <button
                  onClick={() => onStartFromBlueprint(bp)}
                  className="px-3.5 py-1.5 rounded-xl bg-[#5B3FD9] hover:bg-[#4A30B8] text-white text-xs font-semibold transition shrink-0 whitespace-nowrap cursor-pointer"
                >
                  Customize Blueprint →
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
