import { useEffect, useState } from "react";
import { CalendarClock, FolderSync, Play, Plus, Trash2 } from "lucide-react";
import { apiFetch } from "../api";
import type { AgentDefinition, Department } from "../types";

interface Props {
  departments: Department[];
  agents: AgentDefinition[];
}

export function AutomationsHub({ departments, agents }: Props) {
  const [folders, setFolders] = useState<any[]>([]);
  const [schedules, setSchedules] = useState<any[]>([]);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const [folderForm, setFolderForm] = useState({
    name: "",
    department_id: departments[0]?.id || "",
    local_path: "",
    agent_id: "",
  });

  const [schedForm, setSchedForm] = useState({
    name: "",
    agent_id: agents[0]?.id || "",
    interval_minutes: 60,
    default_query: "Scan latest departmental documents and highlight exceptions.",
  });

  async function refresh() {
    try {
      const [f, s] = await Promise.all([
        apiFetch<any[]>("/api/connectors/watch-folders"),
        apiFetch<any[]>("/api/connectors/schedules"),
      ]);
      setFolders(f);
      setSchedules(s);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  useEffect(() => {
    if (!schedForm.agent_id && agents.length > 0) {
      setSchedForm((p) => ({ ...p, agent_id: agents[0].id }));
    }
  }, [agents]);

  async function createFolder(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setMsg("");
    try {
      await apiFetch("/api/connectors/watch-folders", {
        method: "POST",
        body: JSON.stringify({
          ...folderForm,
          agent_id: folderForm.agent_id || null,
        }),
      });
      setFolderForm({ ...folderForm, name: "", local_path: "" });
      setMsg("Local Watch Folder connector registered.");
      await refresh();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function scanFolder(id: string) {
    setErr("");
    setMsg("");
    try {
      const res = await apiFetch<any>(`/api/connectors/watch-folders/${id}/scan`, { method: "POST" });
      setMsg(
        `Scanned ${res.scanned_files} file(s): ${res.newly_ingested.length} new, ` +
          `${res.deduplicated_skipped} unchanged, ${res.triggered_runs.length} agent run(s) triggered.`
      );
      await refresh();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function deleteFolder(id: string) {
    await apiFetch(`/api/connectors/watch-folders/${id}`, { method: "DELETE" });
    await refresh();
  }

  async function createSchedule(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setMsg("");
    try {
      await apiFetch("/api/connectors/schedules", {
        method: "POST",
        body: JSON.stringify(schedForm),
      });
      setSchedForm({ ...schedForm, name: "" });
      setMsg("Scheduled workflow created.");
      await refresh();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function triggerSchedule(id: string) {
    setErr("");
    setMsg("");
    try {
      const res = await apiFetch<any>(`/api/connectors/schedules/${id}/trigger`, { method: "POST" });
      setMsg(`Triggered run ${res.run_id.slice(0, 8)} (status: ${res.run_status}).`);
      await refresh();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function deleteSchedule(id: string) {
    await apiFetch(`/api/connectors/schedules/${id}`, { method: "DELETE" });
    await refresh();
  }

  const deptMap = Object.fromEntries(departments.map((d) => [d.id, d.name]));
  const agentMap = Object.fromEntries(agents.map((a) => [a.id, a.name]));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[#1C1635]">Local Connectors & Workflow Automations</h1>
        <p className="text-sm text-[#5F5A75] mt-1">
          Watch shared office folders for incoming PDFs/Excel exports or schedule recurring automated agent runs—all offline inside your LAN.
        </p>
      </div>

      {err && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium">{err}</div>}
      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-medium">{msg}</div>}

      <div className="grid lg:grid-cols-2 gap-6">
        <div className="bg-white border border-[#E5E0EE] rounded-2xl p-5 space-y-4 shadow-sm">
          <div className="flex items-center gap-2 font-bold text-[#1C1635] text-sm">
            <FolderSync className="w-4 h-4 text-[#5B3FD9]" />
            Local / SMB Watch Folders ({folders.length})
          </div>

          <form onSubmit={createFolder} className="space-y-2.5 p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE]">
            <div className="grid sm:grid-cols-2 gap-2">
              <input
                required
                value={folderForm.name}
                onChange={(e) => setFolderForm({ ...folderForm, name: e.target.value })}
                placeholder="Connector Name (e.g. Tally Exports)"
                className="px-3 py-2 rounded-xl bg-white border border-[#DDD3FF] text-xs text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
              />
              <select
                value={folderForm.department_id}
                onChange={(e) => setFolderForm({ ...folderForm, department_id: e.target.value })}
                className="px-3 py-2 rounded-xl bg-white border border-[#DDD3FF] text-xs text-[#1C1635]"
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <input
              required
              value={folderForm.local_path}
              onChange={(e) => setFolderForm({ ...folderForm, local_path: e.target.value })}
              placeholder="Local or mounted LAN folder path (e.g. C:\OfficeDocs\Invoices)"
              className="w-full px-3 py-2 rounded-xl bg-white border border-[#DDD3FF] text-xs text-[#1C1635] font-mono focus:outline-none focus:border-[#5B3FD9]"
            />
            <div className="flex gap-2">
              <select
                value={folderForm.agent_id}
                onChange={(e) => setFolderForm({ ...folderForm, agent_id: e.target.value })}
                className="flex-1 px-3 py-2 rounded-xl bg-white border border-[#DDD3FF] text-xs text-[#1C1635]"
              >
                <option value="">Ingest Only (No auto-run agent)</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    Auto-Run Agent: {a.name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#5B3FD9] hover:bg-[#4A30B8] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </div>
          </form>

          <div className="space-y-2 max-h-72 overflow-y-auto">
            {folders.map((f) => (
              <div key={f.id} className="p-3 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE] text-xs space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-[#1C1635]">{f.name}</div>
                    <div className="text-[#5F5A75] font-mono truncate">{f.local_path}</div>
                    <div className="text-[#7E769B] mt-0.5">
                      {deptMap[f.department_id]} • {f.files_ingested} file(s) ingested
                      {f.agent_id ? ` • Auto-runs ${agentMap[f.agent_id] || "Agent"}` : ""}
                    </div>
                  </div>
                  <div className="flex gap-1.5 shrink-0">
                    <button
                      onClick={() => scanFolder(f.id)}
                      className="px-3 py-1.5 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white font-semibold cursor-pointer"
                    >
                      Scan Now
                    </button>
                    <button
                      onClick={() => deleteFolder(f.id)}
                      className="p-1.5 rounded-xl bg-white hover:bg-red-50 border border-[#E5E0EE] text-[#5F5A75] hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
            {folders.length === 0 && (
              <div className="text-xs text-[#7E769B]">No watch folders configured yet.</div>
            )}
          </div>
        </div>

        <div className="bg-white border border-[#E5E0EE] rounded-2xl p-5 space-y-4 shadow-sm">
          <div className="flex items-center gap-2 font-bold text-[#1C1635] text-sm">
            <CalendarClock className="w-4 h-4 text-[#FF6B3D]" />
            Scheduled Agent Runs ({schedules.length})
          </div>

          <form onSubmit={createSchedule} className="space-y-2.5 p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE]">
            <div className="grid sm:grid-cols-2 gap-2">
              <input
                required
                value={schedForm.name}
                onChange={(e) => setSchedForm({ ...schedForm, name: e.target.value })}
                placeholder="Schedule Name (e.g. Nightly Audit)"
                className="px-3 py-2 rounded-xl bg-white border border-[#DDD3FF] text-xs text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
              />
              <select
                value={schedForm.interval_minutes}
                onChange={(e) => setSchedForm({ ...schedForm, interval_minutes: Number(e.target.value) })}
                className="px-3 py-2 rounded-xl bg-white border border-[#DDD3FF] text-xs text-[#1C1635]"
              >
                <option value={15}>Every 15 minutes</option>
                <option value={60}>Every 1 hour</option>
                <option value={1440}>Daily (24 hours)</option>
              </select>
            </div>
            <select
              required
              value={schedForm.agent_id}
              onChange={(e) => setSchedForm({ ...schedForm, agent_id: e.target.value })}
              className="w-full px-3 py-2 rounded-xl bg-white border border-[#DDD3FF] text-xs text-[#1C1635]"
            >
              {agents.length === 0 && <option value="">Create an agent in Studio first</option>}
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  Agent: {a.name}
                </option>
              ))}
            </select>
            <div className="flex gap-2">
              <input
                required
                value={schedForm.default_query}
                onChange={(e) => setSchedForm({ ...schedForm, default_query: e.target.value })}
                className="flex-1 px-3 py-2 rounded-xl bg-white border border-[#DDD3FF] text-xs text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
              />
              <button
                disabled={!schedForm.agent_id}
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#5B3FD9] hover:bg-[#4A30B8] text-white text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Save
              </button>
            </div>
          </form>

          <div className="space-y-2 max-h-72 overflow-y-auto">
            {schedules.map((s) => (
              <div key={s.id} className="p-3 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE] text-xs flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-bold text-[#1C1635]">{s.name}</div>
                  <div className="text-[#5F5A75]">
                    {agentMap[s.agent_id] || "Agent"} • Every {s.interval_minutes} min • {s.run_count} run(s)
                  </div>
                </div>
                <div className="flex gap-1.5 shrink-0">
                  <button
                    onClick={() => triggerSchedule(s.id)}
                    className="px-3 py-1.5 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Play className="w-3 h-3" />
                    Run Now
                  </button>
                  <button
                    onClick={() => deleteSchedule(s.id)}
                    className="p-1.5 rounded-xl bg-white hover:bg-red-50 border border-[#E5E0EE] text-[#5F5A75] hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
            {schedules.length === 0 && (
              <div className="text-xs text-[#7E769B]">No scheduled workflows created yet.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
