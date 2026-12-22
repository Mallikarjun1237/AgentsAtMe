import { useEffect, useState } from "react";
import { Cpu, HardDrive, KeyRound, PauseCircle, PlayCircle, RefreshCw, Server, Zap } from "lucide-react";
import { apiFetch } from "../api";
import type { DistributedTask, WorkerNode } from "../types";

export function ClusterMonitor() {
  const [overview, setOverview] = useState<{
    summary: any;
    workers: WorkerNode[];
    tasks: DistributedTask[];
  } | null>(null);
  const [pairingToken, setPairingToken] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function refresh() {
    try {
      const data = await apiFetch<any>("/api/cluster/overview");
      setOverview(data);
    } catch (err: any) {
      setError(err.message);
    }
  }

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, []);

  async function generateToken() {
    setError("");
    try {
      const res = await apiFetch<{ pairing_token: string }>("/api/cluster/pairing-tokens", {
        method: "POST",
      });
      setPairingToken(res.pairing_token);
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function toggleDrain(workerId: string) {
    try {
      await apiFetch(`/api/cluster/workers/${workerId}/drain`, { method: "POST" });
      await refresh();
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function dispatchTestBatch() {
    setError("");
    try {
      await apiFetch("/api/cluster/simulate-test-batch", { method: "POST" });
      await refresh();
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function retryTask(taskId: string) {
    try {
      await apiFetch(`/api/cluster/tasks/${taskId}/retry`, { method: "POST" });
      await refresh();
    } catch (err: any) {
      setError(err.message);
    }
  }

  const hostOrigin =
    window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
      ? `http://<YOUR_LAN_IP>:8000`
      : `${window.location.protocol}//${window.location.hostname}:8000`;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#1C1635]">LAN Compute Mesh</h1>
          <p className="text-sm text-[#5F5A75] mt-1">
            Pool spare office laptops/desktops over internal LAN with 15-second failover and instant Drain/Pause controls.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={generateToken}
            className="px-4 py-2 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-xs font-semibold border-b-2 border-[#C8431A] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5" />
            Pair Friend's Laptop / PC
          </button>
          <button
            onClick={dispatchTestBatch}
            className="px-4 py-2 rounded-xl bg-[#5B3FD9] hover:bg-[#4A30B8] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5" />
            Dispatch Test Batch
          </button>
          <button
            onClick={refresh}
            className="px-3.5 py-2 rounded-xl bg-white hover:bg-[#EFEAFF] border border-[#DDD3FF] text-[#463B70] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
          {error}
        </div>
      )}

      {pairingToken && (
        <div className="p-5 rounded-2xl bg-[#EFEAFF] border border-[#C9B9FF] space-y-2.5">
          <div className="text-xs font-bold text-[#3F2B96]">
            Pairing Token Generated (Valid 24h):{" "}
            <span className="font-mono px-2 py-0.5 rounded bg-white border border-[#DDD3FF] text-[#FF6B3D]">
              {pairingToken}
            </span>
          </div>
          <div className="text-xs text-[#463B70]">
            <strong>Real Laptop (Windows/Mac/Linux):</strong> run inside <code className="text-[#5B3FD9] font-semibold">worker/</code>:
          </div>
          <pre className="p-3 rounded-xl bg-white border border-[#DDD3FF] text-[#1C1635] text-xs overflow-x-auto font-mono">
            {`uv run python worker_daemon.py --master ${hostOrigin} --token ${pairingToken} --name Friends-Laptop-1`}
          </pre>
          <div className="text-xs text-[#463B70]">
            <strong>No extra laptops handy? Simulate 3 office PCs locally:</strong>
          </div>
          <pre className="p-3 rounded-xl bg-white border border-[#DDD3FF] text-[#4A30B8] text-xs overflow-x-auto font-mono">
            {`uv run python simulate_cluster.py --master http://127.0.0.1:8000 --token ${pairingToken}`}
          </pre>
        </div>
      )}

      {overview && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              ["Online Nodes", `${overview.summary.online_workers} / ${overview.summary.total_workers}`],
              ["Cluster Free RAM", `${overview.summary.free_ram_gb} / ${overview.summary.total_ram_gb} GB`],
              ["Active / Queued", `${overview.summary.leased_tasks} leased / ${overview.summary.queued_tasks} queued`],
              ["Completed Jobs", String(overview.summary.completed_tasks)],
            ].map(([k, v]) => (
              <div key={k} className="bg-white border border-[#E5E0EE] rounded-2xl p-4 shadow-sm">
                <div className="text-xs font-medium text-[#5F5A75]">{k}</div>
                <div className="text-xl font-bold text-[#1C1635] mt-1">{v}</div>
              </div>
            ))}
          </div>

          <div>
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#5F5A75] mb-3">
              Connected LAN Nodes ({overview.workers.length})
            </h2>
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
              {overview.workers.map((w) => (
                <div
                  key={w.id}
                  className="bg-white border border-[#E5E0EE] rounded-2xl p-4 space-y-3 shadow-sm"
                >
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-xl bg-[#EFEAFF] text-[#5B3FD9] flex items-center justify-center">
                        <Server className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-sm font-bold text-[#1C1635]">{w.node_name}</div>
                        <div className="text-[11px] text-[#5F5A75]">
                          {w.ip_address} • {w.os_platform}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                        w.status === "online"
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : w.status === "draining"
                            ? "bg-[#FFF0EA] text-[#C8461E] border-[#FFD1C2]"
                            : "bg-[#FAF8F5] text-[#7E769B] border-[#E5E0EE]"
                      }`}
                    >
                      {w.status}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="p-2 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE] flex items-center gap-1.5 text-[#1C1635] font-medium">
                      <Cpu className="w-3.5 h-3.5 text-[#5B3FD9]" />
                      <span>{w.cpu_cores} cores ({w.cpu_load_pct}%)</span>
                    </div>
                    <div className="p-2 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE] flex items-center gap-1.5 text-[#1C1635] font-medium">
                      <HardDrive className="w-3.5 h-3.5 text-emerald-600" />
                      <span>{w.ram_free_gb}/{w.ram_total_gb} GB</span>
                    </div>
                  </div>

                  <div className="text-[11px] text-[#5F5A75] space-y-0.5">
                    <div>
                      GPU: {w.gpu_name}{w.vram_gb > 0 ? ` (${w.vram_gb} GB VRAM)` : ""} • Done: {w.tasks_completed} tasks
                    </div>
                    <div>
                      Models: {w.loaded_models.length > 0 ? w.loaded_models.join(", ") : "CPU/Worker Tasks"}
                      {w.benchmark_tok_s > 0 ? ` • ${w.benchmark_tok_s} tok/s` : ""}
                    </div>
                  </div>

                  <button
                    onClick={() => toggleDrain(w.id)}
                    className="w-full py-2 rounded-xl bg-[#EFEAFF] hover:bg-[#E4DCFF] text-xs font-semibold text-[#4A30B8] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {w.status === "draining" ? (
                      <>
                        <PlayCircle className="w-3.5 h-3.5 text-emerald-600" />
                        Resume Worker
                      </>
                    ) : (
                      <>
                        <PauseCircle className="w-3.5 h-3.5 text-[#FF6B3D]" />
                        Drain / Pause Node
                      </>
                    )}
                  </button>
                </div>
              ))}
              {overview.workers.length === 0 && (
                <div className="col-span-full p-6 rounded-2xl border-2 border-dashed border-[#DDD3FF] bg-white text-center text-xs text-[#5F5A75]">
                  No external LAN workers paired yet. Click "Pair Friend's Laptop / PC" above to connect your cluster or run the 3-node simulator.
                </div>
              )}
            </div>
          </div>

          <div className="bg-white border border-[#E5E0EE] rounded-2xl p-5 shadow-sm">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#5F5A75] mb-3">
              Distributed Task Queue ({overview.tasks.length})
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-[#4A30B8] bg-[#FAF8F5] border-b border-[#E5E0EE]">
                  <tr>
                    <th className="py-2 px-3">Task ID</th>
                    <th className="py-2 px-3">Type</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3">Attempts</th>
                    <th className="py-2 px-3">Worker</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0ECF8]">
                  {overview.tasks.map((t) => (
                    <tr key={t.id}>
                      <td className="py-2 px-3 font-mono text-[#5F5A75]">{t.id.slice(0, 8)}</td>
                      <td className="py-2 px-3 font-semibold text-[#1C1635]">{t.task_type}</td>
                      <td className="py-2 px-3 text-[#463B70]">{t.status}</td>
                      <td className="py-2 px-3 text-[#463B70]">{t.attempt_count}/{t.max_attempts}</td>
                      <td className="py-2 px-3 text-[#5F5A75] flex items-center gap-2">
                        <span>{t.assigned_worker_id ? t.assigned_worker_id.slice(0, 8) : "unassigned"}</span>
                        {t.status === "failed" && (
                          <button
                            onClick={() => retryTask(t.id)}
                            className="px-2.5 py-0.5 rounded-lg bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-[10px] font-semibold cursor-pointer"
                          >
                            Retry
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
