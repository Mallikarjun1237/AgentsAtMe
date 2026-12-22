import { useState } from "react";
import { ArrowLeft, CheckCircle2, FileCheck2, FileText, XCircle } from "lucide-react";
import { apiFetch } from "../api";
import type { LegalStatus, User } from "../types";

interface Props {
  legalStatus: LegalStatus;
  user: User;
  onAccepted: () => Promise<void>;
  onBackToSignIn: () => void;
  onRegistrationCancelled: () => void;
}

export function LegalGateModal({
  legalStatus,
  user,
  onAccepted,
  onBackToSignIn,
  onRegistrationCancelled,
}: Props) {
  const [activeIdx, setActiveIdx] = useState(0);
  const [viewedIds, setViewedIds] = useState<Record<string, boolean>>(() => {
    const first = legalStatus.documents[0]?.document_id;
    return first ? { [first]: true } : {};
  });
  const [signerName, setSignerName] = useState(user.full_name);
  const [ackLiability, setAckLiability] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState("");

  const activeDoc = legalStatus.documents[activeIdx];
  const allViewed = legalStatus.documents.every((d) => viewedIds[d.document_id]);

  function selectDoc(idx: number) {
    setActiveIdx(idx);
    const doc = legalStatus.documents[idx];
    if (doc) {
      setViewedIds((prev) => ({ ...prev, [doc.document_id]: true }));
    }
  }

  async function handleAccept() {
    setError("");
    setSubmitting(true);
    try {
      await apiFetch("/api/legal/accept", {
        method: "POST",
        body: JSON.stringify({
          accepted_document_ids: legalStatus.documents.map((d) => d.document_id),
          signer_confirmation_name: signerName,
          acknowledged_platform_only_liability: ackLiability,
        }),
      });
      await onAccepted();
    } catch (err: any) {
      setError(err?.message || "Failed to record legal acceptance");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmCancelRegistration() {
    setError("");
    setCancelling(true);
    try {
      await apiFetch("/api/auth/cancel-onboarding", { method: "POST" });
      onRegistrationCancelled();
    } catch (err: any) {
      setError(err?.message || "Could not cancel pending registration");
      setCancelling(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#FAF8F5] flex items-center justify-center p-4">
      <div className="w-full max-w-5xl bg-white border border-[#E5E0EE] rounded-3xl overflow-hidden shadow-lg shadow-[#5B3FD9]/5">
        <div className="px-6 py-4 bg-[#EFEAFF] border-b border-[#DDD3FF] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#5B3FD9] text-white flex items-center justify-center shrink-0">
              <FileCheck2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-bold text-[#1C1635]">
                Step 2 of 2: Review Workspace Agreements
              </h2>
              <p className="text-xs text-[#463B70]">
                Click through all {legalStatus.documents.length} agreements to unlock your local studio and generate a SHA-256 receipt.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold px-3 py-1.5 rounded-full bg-[#FFF0EA] text-[#C8461E] border border-[#FFD1C2]">
              {Object.keys(viewedIds).length}/{legalStatus.documents.length} Reviewed
            </span>
            <button
              type="button"
              disabled={submitting || cancelling}
              onClick={onBackToSignIn}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-[#FAF8F5] border border-[#DDD3FF] text-xs font-bold text-[#463B70] cursor-pointer disabled:opacity-50"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Sign In
            </button>
            {user.role === "Org_Admin" && (
              <button
                type="button"
                disabled={submitting || cancelling}
                onClick={() => setConfirmCancel((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-xs font-bold text-red-700 cursor-pointer disabled:opacity-50"
              >
                <XCircle className="w-3.5 h-3.5" /> Cancel Registration
              </button>
            )}
          </div>
        </div>

        {confirmCancel && (
          <div className="px-6 py-3 bg-red-50 border-b border-red-200 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-red-800 font-semibold">
              Cancel pending registration for <span className="font-bold">{user.email}</span>? This deletes the unactivated workspace so you can start over cleanly.
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={cancelling}
                onClick={() => setConfirmCancel(false)}
                className="px-3 py-1.5 rounded-lg bg-white border border-red-200 text-xs font-bold text-[#463B70] cursor-pointer"
              >
                Keep Reviewing
              </button>
              <button
                type="button"
                disabled={cancelling}
                onClick={handleConfirmCancelRegistration}
                className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {cancelling ? "Cancelling..." : "Yes, Cancel Registration"}
              </button>
            </div>
          </div>
        )}

        <div className="grid md:grid-cols-12">
          <div className="md:col-span-4 border-b md:border-b-0 md:border-r border-[#E5E0EE] p-4 space-y-2 bg-[#FAF8F5]">
            {legalStatus.documents.map((doc, idx) => (
              <button
                key={doc.document_id}
                onClick={() => selectDoc(idx)}
                className={`w-full text-left p-3 rounded-2xl border transition flex items-start gap-2.5 cursor-pointer ${
                  idx === activeIdx
                    ? "bg-[#5B3FD9] border-[#5B3FD9] text-white shadow-sm"
                    : "bg-white border-[#E5E0EE] text-[#1C1635] hover:border-[#B4A7EB]"
                }`}
              >
                {viewedIds[doc.document_id] ? (
                  <CheckCircle2
                    className={`w-4 h-4 mt-0.5 shrink-0 ${
                      idx === activeIdx ? "text-[#A7F3D0]" : "text-emerald-600"
                    }`}
                  />
                ) : (
                  <FileText
                    className={`w-4 h-4 mt-0.5 shrink-0 ${
                      idx === activeIdx ? "text-white/80" : "text-[#7E769B]"
                    }`}
                  />
                )}
                <div className="min-w-0">
                  <div className="text-xs font-bold leading-snug">{doc.title}</div>
                  <div
                    className={`text-[11px] mt-0.5 ${
                      idx === activeIdx ? "text-white/80" : "text-[#5F5A75]"
                    }`}
                  >
                    {doc.document_id} • {doc.sha256.slice(0, 10)}...
                  </div>
                </div>
              </button>
            ))}
          </div>

          <div className="md:col-span-8 p-6 flex flex-col justify-between bg-white">
            {activeDoc && (
              <div className="bg-[#FAF8F5] border border-[#E5E0EE] rounded-2xl p-5 h-80 overflow-y-auto text-xs text-[#2D2745] leading-relaxed whitespace-pre-wrap font-mono">
                {activeDoc.content_markdown}
              </div>
            )}

            <div className="mt-5 space-y-4 border-t border-[#E5E0EE] pt-4">
              {error && (
                <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">
                  {error}
                </div>
              )}

              <label className="flex items-start gap-2.5 text-xs text-[#463B70] cursor-pointer">
                <input
                  type="checkbox"
                  checked={ackLiability}
                  onChange={(e) => setAckLiability(e.target.checked)}
                  className="mt-0.5 rounded border-[#B4A7EB] accent-[#5B3FD9]"
                />
                <span>
                  I confirm that our organization creates, configures, and operates its own AI agents on SovereignForge, keeps full ownership of local data, and assumes operational accountability for agents deployed into daily workflows.
                </span>
              </label>

              <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
                <div className="flex-1">
                  <label className="block text-xs font-semibold text-[#463B70] mb-1">
                    Authorized Signer Name
                  </label>
                  <input
                    value={signerName}
                    onChange={(e) => setSignerName(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
                  />
                </div>
                <button
                  disabled={submitting || !allViewed || !ackLiability || !signerName.trim()}
                  onClick={handleAccept}
                  className="px-5 py-2.5 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-sm font-semibold border-b-2 border-[#C8431A] transition disabled:opacity-40 cursor-pointer"
                >
                  {submitting
                    ? "Signing Receipt..."
                    : allViewed
                      ? "Accept All & Unlock Studio →"
                      : "Click Each Agreement Left to Review"}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
