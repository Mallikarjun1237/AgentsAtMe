import { useEffect, useState } from "react";
import { Database, FileSpreadsheet, FileText, Search, Upload } from "lucide-react";
import { apiFetch } from "../api";
import type { Department, KnowledgeFile } from "../types";

interface Props {
  departments: Department[];
  onDataChanged?: () => Promise<void>;
}

export function KnowledgeVault({ departments, onDataChanged }: Props) {
  const [selectedDept, setSelectedDept] = useState(departments[0]?.id || "");
  const [files, setFiles] = useState<KnowledgeFile[]>([]);
  const [tables, setTables] = useState<any[]>([]);
  const [uploading, setUploading] = useState(false);
  const [useDistributed, setUseDistributed] = useState(true);
  const [jobStatuses, setJobStatuses] = useState<Record<string, any>>({});
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<any[]>([]);

  const [sqlInput, setSqlInput] = useState("SELECT * FROM ");
  const [sqlResult, setSqlResult] = useState<any>(null);

  async function refresh(deptId: string) {
    if (!deptId) return;
    try {
      const [f, t] = await Promise.all([
        apiFetch<KnowledgeFile[]>(`/api/knowledge/files?department_id=${deptId}`),
        apiFetch<any[]>(`/api/knowledge/tables?department_id=${deptId}`),
      ]);
      setFiles(f);
      setTables(t);
      if (t.length > 0 && sqlInput.trim() === "SELECT * FROM") {
        setSqlInput(`SELECT * FROM "${t[0].table_name}" LIMIT 15`);
      }
    } catch (err: any) {
      setError(err.message);
    }
  }

  useEffect(() => {
    if (selectedDept) refresh(selectedDept);
  }, [selectedDept]);

  useEffect(() => {
    const processing = files.filter((f) => f.status === "processing");
    if (processing.length === 0) return;
    const timer = setInterval(async () => {
      for (const f of processing) {
        try {
          const st = await apiFetch<any>(`/api/knowledge/files/${f.id}/job-status`);
          setJobStatuses((prev) => ({ ...prev, [f.id]: st }));
          if (st.status === "indexed") {
            await refresh(selectedDept);
          }
        } catch {
          // ignore transient poll error
        }
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [files, selectedDept]);

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0 || !selectedDept) return;
    setUploading(true);
    setError("");
    setMessage("");
    try {
      for (const file of Array.from(fileList)) {
        const fd = new FormData();
        fd.append("department_id", selectedDept);
        fd.append("file", file);
        const endpoint = useDistributed ? "/api/knowledge/upload-distributed" : "/api/knowledge/upload";
        const res = await apiFetch<{ deduplicated: boolean; distributed?: boolean; mode?: string; task_ids?: string[]; file: KnowledgeFile }>(
          endpoint,
          { method: "POST", body: fd }
        );
        setMessage(
          res.deduplicated
            ? `${res.file.filename} already indexed (SHA-256 deduplicated).`
            : res.distributed
              ? `Dispatched ${res.file.filename} across LAN workers (${res.task_ids?.length || 1} tasks).`
              : `Indexed ${res.file.filename} locally (${res.mode || "direct"}).`
        );
      }
      await refresh(selectedDept);
      if (onDataChanged) await onDataChanged();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  }

  async function runSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!searchQuery.trim() || !selectedDept) return;
    setError("");
    try {
      const res = await apiFetch<{ hits: any[] }>("/api/knowledge/search", {
        method: "POST",
        body: JSON.stringify({ department_id: selectedDept, query: searchQuery, top_k: 5 }),
      });
      setSearchHits(res.hits);
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function runSql(e: React.FormEvent) {
    e.preventDefault();
    if (!sqlInput.trim() || !selectedDept) return;
    setError("");
    try {
      const res = await apiFetch("/api/knowledge/sql", {
        method: "POST",
        body: JSON.stringify({ department_id: selectedDept, sql: sqlInput }),
      });
      setSqlResult(res);
    } catch (err: any) {
      setError(err.message);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#1C1635]">Local Knowledge Vault (Docs + Spreadsheets)</h1>
          <p className="text-sm text-[#5F5A75] mt-1">
            Department-isolated local storage. PDFs/DOCX/TXT index for citation search; CSV/Excel sheets load into exact DuckDB tables.
          </p>
        </div>
        <select
          value={selectedDept}
          onChange={(e) => setSelectedDept(e.target.value)}
          className="px-3.5 py-2.5 rounded-xl bg-white border border-[#DDD3FF] text-sm font-semibold text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
        >
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              Department: {d.name}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
          {error}
        </div>
      )}
      {message && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-medium">
          {message}
        </div>
      )}

      <div className="space-y-3">
        <label className="inline-flex items-center gap-2 text-xs font-medium text-[#463B70] cursor-pointer">
          <input
            type="checkbox"
            checked={useDistributed}
            onChange={(e) => setUseDistributed(e.target.checked)}
            className="accent-[#5B3FD9]"
          />
          Fan out multi-page PDF OCR/extraction across paired LAN workers when online (auto-falls back to Master if none connected)
        </label>
        <label className="block border-2 border-dashed border-[#B4A7EB] hover:border-[#FF6B3D] rounded-3xl p-7 text-center bg-white cursor-pointer transition shadow-sm">
          <input
            type="file"
            multiple
            accept=".pdf,.docx,.txt,.md,.csv,.xlsx"
            onChange={handleUpload}
            className="hidden"
          />
          <div className="w-11 h-11 rounded-2xl bg-[#FFF0EA] text-[#FF6B3D] flex items-center justify-center mx-auto mb-2.5">
            <Upload className="w-5 h-5" />
          </div>
          <div className="text-sm font-bold text-[#1C1635]">
            {uploading ? "Ingesting files locally..." : "Click to upload PDF, DOCX, TXT, CSV, or Excel (.xlsx)"}
          </div>
          <div className="text-xs text-[#5F5A75] mt-1">
            Files stay strictly on this machine/LAN • Duplicates automatically skipped via SHA-256
          </div>
        </label>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <div className="bg-white border border-[#E5E0EE] rounded-2xl p-5 space-y-4 shadow-sm">
          <div className="flex items-center gap-2 text-[#1C1635] font-bold text-sm">
            <FileText className="w-4 h-4 text-[#5B3FD9]" />
            Indexed Department Files ({files.length})
          </div>
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {files.map((f) => (
              <div
                key={f.id}
                className="p-3 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE] flex items-center justify-between text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-[#1C1635] truncate">{f.filename}</div>
                  <div className="text-[#5F5A75] mt-0.5">
                    {f.duckdb_table
                      ? `DuckDB table: ${f.duckdb_table} (${f.row_count} rows)`
                      : f.status === "processing"
                        ? `Processing on LAN workers (${jobStatuses[f.id]?.completed_tasks ?? 0}/${jobStatuses[f.id]?.total_tasks ?? "?"} tasks)...`
                        : `${f.chunk_count} searchable chunks`}
                  </div>
                </div>
                <span className="px-2.5 py-0.5 rounded-lg bg-[#EFEAFF] text-[#5B3FD9] font-semibold uppercase text-[10px]">
                  {f.file_type}
                </span>
              </div>
            ))}
            {files.length === 0 && (
              <div className="text-xs text-[#7E769B]">No files in this department yet.</div>
            )}
          </div>

          <form onSubmit={runSearch} className="pt-3 border-t border-[#F0ECF8] space-y-2">
            <label className="text-xs font-semibold text-[#463B70] flex items-center gap-1.5">
              <Search className="w-3.5 h-3.5 text-[#5B3FD9]" />
              Test Hybrid Document Search
            </label>
            <div className="flex gap-2">
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search policy or invoice terms..."
                className="flex-1 px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-xs text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#5B3FD9] hover:bg-[#4A30B8] text-white text-xs font-semibold cursor-pointer"
              >
                Search
              </button>
            </div>
          </form>
          {searchHits.length > 0 && (
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {searchHits.map((h) => (
                <div key={h.chunk_id} className="p-2.5 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE] text-xs">
                  <div className="text-[#5B3FD9] font-semibold">
                    {h.filename} (Page {h.page_number}) • Score {h.score}
                  </div>
                  <div className="text-[#2D2745] mt-1">{h.snippet}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-[#E5E0EE] rounded-2xl p-5 space-y-4 shadow-sm">
          <div className="flex items-center gap-2 text-[#1C1635] font-bold text-sm">
            <Database className="w-4 h-4 text-emerald-600" />
            DuckDB Structured Tables ({tables.length})
          </div>
          <div className="space-y-2 max-h-44 overflow-y-auto">
            {tables.map((t) => (
              <div key={t.table_name} className="p-3 rounded-xl bg-[#FAF8F5] border border-[#E5E0EE] text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-emerald-700 inline-flex items-center gap-1.5">
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    {t.table_name}
                  </span>
                  <span className="text-[#5F5A75] font-medium">{t.row_count} rows</span>
                </div>
                <div className="text-[#5F5A75] mt-1 font-mono text-[11px]">
                  {t.columns.map((c: any) => `${c.column}:${c.type}`).join(", ")}
                </div>
              </div>
            ))}
            {tables.length === 0 && (
              <div className="text-xs text-[#7E769B]">Upload a CSV or Excel sheet to query exact math via DuckDB.</div>
            )}
          </div>

          <form onSubmit={runSql} className="pt-3 border-t border-[#F0ECF8] space-y-2">
            <label className="text-xs font-semibold text-[#463B70]">
              Read-Only DuckDB SQL Sandbox (SELECT / WITH only)
            </label>
            <textarea
              rows={2}
              value={sqlInput}
              onChange={(e) => setSqlInput(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-xs font-mono text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
            >
              Execute Read-Only SQL
            </button>
          </form>

          {sqlResult && (
            <div className="overflow-x-auto max-h-48 border border-[#E5E0EE] rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#EFEAFF] text-[#4A30B8]">
                  <tr>
                    {sqlResult.columns.map((c: string) => (
                      <th key={c} className="px-2.5 py-1.5 border-b border-[#DDD3FF] font-semibold">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0ECF8]">
                  {sqlResult.rows.map((r: any, idx: number) => (
                    <tr key={idx}>
                      {sqlResult.columns.map((c: string) => (
                        <td key={c} className="px-2.5 py-1.5 text-[#1C1635]">
                          {String(r[c] ?? "")}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
