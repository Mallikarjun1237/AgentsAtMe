import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, FileText, MailCheck, Trash2, X } from "lucide-react";
import { apiFetch, getToken } from "../api";
import type { AgentDefinition } from "../types";
import { DominoOtpInput } from "./auth/DominoOtpInput";

interface OtpSession {
  challenge_id: string;
  email: string;
  length: number;
  delivery_mode?: "smtp_email" | "local_office_dispatch";
  sender_email?: string;
  local_dispatch_code?: string;
}

interface DeleteArchiveResult {
  deleted: boolean;
  agent_id: string;
  agent_name: string;
  archive_id: string;
  pdf_filename: string;
  download_url: string;
  summary: {
    files_count: number;
    nodes_count: number;
    edges_count: number;
    versions_count: number;
    runs_count: number;
  };
}

interface Props {
  agent: AgentDefinition;
  userEmail: string;
  onClose: () => void;
  onDeleted: (agentId: string) => Promise<void>;
}

export function DeleteAgentModal({ agent, userEmail, onClose, onDeleted }: Props) {
  const [stage, setStage] = useState<"sending" | "otp" | "deleting" | "archive">("sending");
  const [otpSession, setOtpSession] = useState<OtpSession | null>(null);
  const [archive, setArchive] = useState<DeleteArchiveResult | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState("");

  async function sendOtp() {
    setError("");
    setStage("sending");
    try {
      const res = await apiFetch<OtpSession>(`/api/studio/agents/${agent.id}/delete-otp/request`, {
        method: "POST",
      });
      setOtpSession(res);
      setStage("otp");
    } catch (err: any) {
      setError(err?.message || "Failed to send verification code");
      setStage("otp");
    }
  }

  useEffect(() => {
    sendOtp();
  }, [agent.id]);

  async function handleVerifyOtp(code: string): Promise<boolean> {
    if (!otpSession) return false;
    try {
      const res = await apiFetch<{ valid: boolean }>("/api/auth/otp/verify", {
        method: "POST",
        body: JSON.stringify({ challenge_id: otpSession.challenge_id, code }),
      });
      return res.valid;
    } catch {
      return false;
    }
  }

  async function handleOtpConfirmed() {
    if (!otpSession) return;
    setStage("deleting");
    setError("");
    try {
      const res = await apiFetch<DeleteArchiveResult>(`/api/studio/agents/${agent.id}/delete`, {
        method: "POST",
        body: JSON.stringify({ challenge_id: otpSession.challenge_id }),
      });
      setArchive(res);
      setStage("archive");
      await onDeleted(agent.id);
    } catch (err: any) {
      setError(err?.message || "Could not delete agent");
      setStage("otp");
    }
  }

  async function downloadPdfReport() {
    if (!archive) return;
    setDownloading(true);
    setError("");
    try {
      const token = getToken();
      const resp = await fetch(archive.download_url, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) {
        throw new Error(`Download failed (${resp.status})`);
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = archive.pdf_filename || `${agent.slug}_complete_report.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setError(err?.message || "Failed to download PDF report");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-[#0E0C1A]/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-agent-modal-title"
    >
      <div className="w-full max-w-lg bg-white border border-[#DDD3FF] rounded-3xl p-6 shadow-2xl space-y-5 relative">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="absolute top-4 right-4 p-2 rounded-xl hover:bg-[#EFEAFF] text-[#5F5A75] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        {stage !== "archive" ? (
          <>
            <div className="flex items-start gap-3 pr-8">
              <div className="w-11 h-11 rounded-2xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h2 id="delete-agent-modal-title" className="text-lg font-extrabold text-[#1C1635]">
                  Delete "{agent.name}"?
                </h2>
                <p className="text-xs text-[#5F5A75] mt-1 leading-relaxed">
                  We emailed a 6-digit verification code to <strong>{userEmail}</strong>. Once verified, this agent and its private folder will be removed—and we will give you a <strong>complete downloadable PDF report</strong> with its workflow, connections, files, and description for future reference.
                </p>
              </div>
            </div>

            {error && (
              <div className="p-3 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {stage === "sending" && (
              <div className="p-6 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] text-center text-xs font-semibold text-[#5F5A75]">
                <MailCheck className="w-5 h-5 text-[#5B3FD9] mx-auto mb-2 animate-pulse" />
                Sending 6-digit confirmation code to {userEmail}...
              </div>
            )}

            {stage === "deleting" && (
              <div className="p-6 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] text-center text-xs font-semibold text-[#1C1635]">
                Deleting agent and generating your complete PDF backup report...
              </div>
            )}

            {stage === "otp" && otpSession && (
              <div className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE]">
                <DominoOtpInput
                  recipientEmail={otpSession.email || userEmail}
                  senderEmail={otpSession.sender_email}
                  deliveryMode={otpSession.delivery_mode}
                  localHintCode={otpSession.local_dispatch_code}
                  onVerify={handleVerifyOtp}
                  onSuccess={handleOtpConfirmed}
                  onResend={sendOtp}
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-[#FAF8F5] hover:bg-[#EFEAFF] border border-[#E5E0EE] text-xs font-bold text-[#463B70] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </>
        ) : (
          archive && (
            <div className="space-y-5">
              <div className="flex items-start gap-3 pr-8">
                <div className="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <div>
                  <h2 id="delete-agent-modal-title" className="text-lg font-extrabold text-[#1C1635]">
                    Agent Deleted — Download Backup PDF
                  </h2>
                  <p className="text-xs text-[#5F5A75] mt-1 leading-relaxed">
                    <strong>{archive.agent_name}</strong> has been permanently removed. Download its complete reference PDF below to keep its full design, workflow connections, knowledge filenames, and instructions for later use.
                  </p>
                </div>
              </div>

              {error && (
                <div className="p-3 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">
                  {error}
                </div>
              )}

              <div className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#E5E0EE] space-y-3 text-xs">
                <div className="font-bold text-[#1C1635] flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[#5B3FD9]" />
                  {archive.pdf_filename}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px] text-[#463B70]">
                  <div className="p-2 rounded-xl bg-white border border-[#E5E0EE]">
                    Workflow steps: <strong>{archive.summary.nodes_count}</strong>
                  </div>
                  <div className="p-2 rounded-xl bg-white border border-[#E5E0EE]">
                    Connections: <strong>{archive.summary.edges_count}</strong>
                  </div>
                  <div className="p-2 rounded-xl bg-white border border-[#E5E0EE]">
                    Knowledge files: <strong>{archive.summary.files_count}</strong>
                  </div>
                  <div className="p-2 rounded-xl bg-white border border-[#E5E0EE]">
                    Versions saved: <strong>{archive.summary.versions_count}</strong>
                  </div>
                  <div className="p-2 rounded-xl bg-white border border-[#E5E0EE]">
                    Run history: <strong>{archive.summary.runs_count}</strong>
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  disabled={downloading}
                  onClick={downloadPdfReport}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-xs font-bold border-b-2 border-[#C8431A] cursor-pointer shadow-sm disabled:opacity-50"
                >
                  <Download className="w-4 h-4" />
                  {downloading ? "Downloading PDF..." : "Download Complete Agent Report (PDF)"}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-5 py-3 rounded-2xl bg-[#EFEAFF] hover:bg-[#E4DCFF] text-[#4A30B8] text-xs font-bold cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );
}
