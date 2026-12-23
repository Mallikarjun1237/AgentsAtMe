import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Lock,
  Moon,
  ShieldCheck,
  Sun,
} from "lucide-react";
import { apiFetch, setToken } from "../api";
import { SunRayBurstOverlay, usePortalTheme } from "../hooks/usePortalTheme";
import type { User } from "../types";
import { DominoOtpInput } from "./auth/DominoOtpInput";
import { DotGlowField } from "./auth/DotGlowField";
import { PasswordStrengthFields } from "./auth/PasswordStrengthFields";

interface RequestConfig {
  portalLabel: string;
  requestedRole: "IT_Security_Officer" | "Infra_Admin";
}

interface Props {
  portalTitle: string;
  portalSubtitle: string;
  badgeLabel: string;
  allowedRoles: string[];
  deniedMessage: string;
  requestConfig?: RequestConfig;
  onAuthenticated: () => Promise<void>;
}

interface WorkspaceLookupResult {
  valid: boolean;
  kind: "workspace" | "invite";
  org_name: string;
  legal_name: string;
  departments: Array<{ id: string; name: string }>;
  locked_role: string | null;
  locked_email: string | null;
  require_owner_final_approval: boolean;
}

export function PortalAuthGate({
  portalTitle,
  portalSubtitle,
  badgeLabel,
  allowedRoles,
  deniedMessage,
  requestConfig,
  onAuthenticated,
}: Props) {
  const { isDark, sunBurst, themeBtnRef, toggleThemeWithSunRays } = usePortalTheme();
  const queryWs =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("workspace") || ""
      : "";

  const [tab, setTab] = useState<"login" | "request">(
    requestConfig && queryWs ? "request" : "login"
  );
  const [reqStep, setReqStep] = useState<"form" | "otp" | "done">("form");

  // Sign-In state
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [pendingNotice, setPendingNotice] = useState("");

  // Request Access state
  const [wsCode, setWsCode] = useState(queryWs);
  const [wsInfo, setWsInfo] = useState<WorkspaceLookupResult | null>(null);
  const [wsBusy, setWsBusy] = useState(false);
  const [reqForm, setReqForm] = useState({
    full_name: "",
    email: "",
    password: "",
    confirm_password: "",
    department_id: "",
    request_note: "",
  });
  const [otpSession, setOtpSession] = useState<any>(null);
  const [submittedMsg, setSubmittedMsg] = useState("");

  async function lookupCode(codeToCheck: string) {
    const trimmed = codeToCheck.trim();
    if (!trimmed) {
      setWsInfo(null);
      return null;
    }
    setWsBusy(true);
    setError("");
    try {
      const res = await apiFetch<WorkspaceLookupResult>("/api/auth/lookup-workspace", {
        method: "POST",
        body: JSON.stringify({ code: trimmed }),
      });
      setWsInfo(res);
      if (res.departments.length > 0 && !reqForm.department_id) {
        setReqForm((p) => ({ ...p, department_id: res.departments[0].id }));
      }
      if (res.locked_email) {
        setReqForm((p) => ({ ...p, email: res.locked_email || p.email }));
      }
      return res;
    } catch (err: any) {
      setWsInfo(null);
      setError(err?.message || "Workspace or Invite Code not recognized");
      return null;
    } finally {
      setWsBusy(false);
    }
  }

  useEffect(() => {
    if (requestConfig && queryWs) {
      lookupCode(queryWs);
    }
  }, []);

  async function handleLoginSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setPendingNotice("");
    setLoading(true);
    try {
      const data = await apiFetch<{ access_token: string; user: User }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      if (!allowedRoles.includes(data.user.role)) {
        setToken(null);
        setError(deniedMessage);
        setLoading(false);
        return;
      }
      setToken(data.access_token);
      await onAuthenticated();
    } catch (err: any) {
      if (err?.code === "PENDING_APPROVAL") {
        setPendingNotice(err.message);
      } else {
        setError(err?.message || "Invalid email or password");
      }
    } finally {
      setLoading(false);
    }
  }

  async function startOtpForRequest() {
    const resp = await apiFetch<any>("/api/auth/otp/request", {
      method: "POST",
      body: JSON.stringify({
        email: reqForm.email,
        full_name: reqForm.full_name,
        length: 6,
      }),
    });
    setOtpSession(resp);
    return resp;
  }

  async function handleRequestFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setPendingNotice("");
    if (reqForm.password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (reqForm.password !== reqForm.confirm_password) {
      setError("Passwords do not match.");
      return;
    }
    const verifiedWs = wsInfo || (await lookupCode(wsCode));
    if (!verifiedWs) return;

    setLoading(true);
    try {
      await startOtpForRequest();
      setReqStep("otp");
    } catch (err: any) {
      setError(err?.message || "Could not dispatch Email OTP");
    } finally {
      setLoading(false);
    }
  }

  async function verifyOtpCode(code: string): Promise<boolean> {
    if (!otpSession) return false;
    try {
      const res = await apiFetch<{ valid: boolean }>("/api/auth/otp/verify", {
        method: "POST",
        body: JSON.stringify({ challenge_id: otpSession.challenge_id, code }),
      });
      return Boolean(res.valid);
    } catch {
      return false;
    }
  }

  async function submitAccessAfterOtp() {
    if (!otpSession || !requestConfig) return;
    setLoading(true);
    setError("");
    try {
      const res = await apiFetch<{ message: string; approval_status: string }>(
        "/api/auth/request-access",
        {
          method: "POST",
          body: JSON.stringify({
            full_name: reqForm.full_name,
            email: reqForm.email,
            password: reqForm.password,
            workspace_or_invite_code: wsCode.trim(),
            requested_role: requestConfig.requestedRole,
            department_id: reqForm.department_id || null,
            request_note: reqForm.request_note,
            otp_challenge_id: otpSession.challenge_id,
          }),
        }
      );
      setSubmittedMsg(res.message);
      setReqStep("done");
    } catch (err: any) {
      setError(err?.message || "Failed to submit access request");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className={`relative min-h-screen overflow-hidden flex items-center justify-center p-4 sm:p-6 transition-colors duration-300 ${
        isDark ? "bg-[#09090b]" : "bg-[#f9f8fb]"
      }`}
    >
      <DotGlowField isDark={isDark} accentHex="#7C3AED" gap={22} radius={165} />
      <SunRayBurstOverlay sunBurst={sunBurst} />
      <button
        ref={themeBtnRef}
        type="button"
        onClick={toggleThemeWithSunRays}
        aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
        title={isDark ? "Switch to light mode" : "Switch to dark mode"}
        className={`absolute top-5 right-5 z-30 w-10 h-10 rounded-full border flex items-center justify-center transition-transform duration-300 hover:rotate-[28deg] cursor-pointer ${
          isDark
            ? "bg-[#141418] border-[#282832] text-[#f4f4f6] hover:border-[#3e3e4c]"
            : "bg-white border-[#e3dafb] text-[#5521b5] shadow-sm hover:shadow-md"
        }`}
      >
        {isDark ? <Sun className="w-4 h-4 text-[#FCD34D]" /> : <Moon className="w-4 h-4" />}
      </button>

      <div
        className={`relative z-10 w-full ${
          tab === "request" ? "max-w-lg" : "max-w-md"
        } bg-white border border-[#DDD3FF] rounded-3xl p-7 shadow-xl space-y-5 transition-all`}
      >
        <div className="space-y-2">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EFEAFF] border border-[#DDD3FF] text-[#5B3FD9] text-xs font-bold">
            <ShieldCheck className="w-3.5 h-3.5 text-[#FF6B3D]" />
            {badgeLabel}
          </div>
          <h1 className="text-2xl font-extrabold text-[#1C1635] tracking-tight">{portalTitle}</h1>
          <p className="text-xs text-[#5F5A75] leading-relaxed">{portalSubtitle}</p>
        </div>

        {requestConfig && (
          <div className="flex gap-1.5 bg-[#EFEAFF] p-1 rounded-xl border border-[#DDD3FF]">
            <button
              type="button"
              onClick={() => {
                setTab("login");
                setError("");
                setPendingNotice("");
              }}
              className={`flex-1 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition ${
                tab === "login"
                  ? "bg-[#5B3FD9] text-white shadow-sm"
                  : "text-[#463B70] hover:text-[#1C1635]"
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("request");
                setReqStep("form");
                setError("");
                setPendingNotice("");
              }}
              className={`flex-1 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition ${
                tab === "request"
                  ? "bg-[#5B3FD9] text-white shadow-sm"
                  : "text-[#463B70] hover:text-[#1C1635]"
              }`}
            >
              Request {requestConfig.portalLabel} Access
            </button>
          </div>
        )}

        {pendingNotice && (
          <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold flex items-start gap-2">
            <Clock className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{pendingNotice}</span>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {tab === "login" && (
          <form onSubmit={handleLoginSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-[#463B70] mb-1">
                Authorized Work Email
              </label>
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.local"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#463B70] mb-1">Password</label>
              <input
                required
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-2xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-sm font-bold border-b-2 border-[#C8431A] inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Lock className="w-4 h-4" />
              {loading ? "Signing In..." : "Sign In to Portal"}
            </button>
          </form>
        )}

        {tab === "request" && requestConfig && reqStep === "form" && (
          <form onSubmit={handleRequestFormSubmit} className="space-y-3 text-xs">
            <div>
              <label className="block font-bold text-[#463B70] mb-1">
                Workspace Join Code or Owner Invite Code *
              </label>
              <div className="flex gap-2">
                <input
                  required
                  value={wsCode}
                  onChange={(e) => {
                    setWsCode(e.target.value);
                    setWsInfo(null);
                  }}
                  placeholder="AM-XXXXXX or INV-XXXX-XXXX"
                  className="flex-1 px-3 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm font-mono text-[#1C1635]"
                />
                <button
                  type="button"
                  disabled={wsBusy}
                  onClick={() => lookupCode(wsCode)}
                  className="px-3.5 py-2 rounded-xl bg-[#EFEAFF] hover:bg-[#E4DCFF] text-[#4A30B8] font-bold cursor-pointer"
                >
                  {wsBusy ? "Checking..." : "Verify Code"}
                </button>
              </div>
              {wsInfo && (
                <div className="mt-1.5 text-[11px] font-semibold text-emerald-700">
                  Workspace: <strong>{wsInfo.org_name}</strong>{" "}
                  {wsInfo.locked_role ? `• Invite locked to ${wsInfo.locked_role}` : "• Requires Owner Approval"}
                </div>
              )}
            </div>

            <div className="grid sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block font-bold text-[#463B70] mb-1">Full Name *</label>
                <input
                  required
                  value={reqForm.full_name}
                  onChange={(e) => setReqForm({ ...reqForm, full_name: e.target.value })}
                  placeholder="Your full name"
                  className="w-full px-3 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635]"
                />
              </div>
              <div>
                <label className="block font-bold text-[#463B70] mb-1">Work Email *</label>
                <input
                  required
                  type="email"
                  value={reqForm.email}
                  disabled={Boolean(wsInfo?.locked_email)}
                  onChange={(e) => setReqForm({ ...reqForm, email: e.target.value })}
                  placeholder="you@company.com"
                  className="w-full px-3 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635]"
                />
              </div>
            </div>

            <PasswordStrengthFields
              password={reqForm.password}
              confirmPassword={reqForm.confirm_password}
              onPasswordChange={(v) => setReqForm({ ...reqForm, password: v })}
              onConfirmChange={(v) => setReqForm({ ...reqForm, confirm_password: v })}
            />

            <div>
              <label className="block font-bold text-[#463B70] mb-1">
                Justification for Owner Approval
              </label>
              <input
                value={reqForm.request_note}
                onChange={(e) => setReqForm({ ...reqForm, request_note: e.target.value })}
                placeholder={`Why you need ${requestConfig.portalLabel} access`}
                className="w-full px-3 py-2 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635]"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-2xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-sm font-bold border-b-2 border-[#C8431A] cursor-pointer disabled:opacity-50"
            >
              {loading ? "Sending OTP..." : "Verify Email with Domino OTP →"}
            </button>
          </form>
        )}

        {tab === "request" && reqStep === "otp" && otpSession && (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setReqStep("form")}
              className="inline-flex items-center gap-1 text-xs font-bold text-[#5B3FD9] hover:underline cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Edit Request Details
            </button>
            <DominoOtpInput
              recipientEmail={reqForm.email}
              senderEmail={otpSession.sender_email}
              deliveryMode={otpSession.delivery_mode}
              localHintCode={otpSession.local_dispatch_code}
              disabled={loading}
              onVerify={verifyOtpCode}
              onSuccess={submitAccessAfterOtp}
              onResend={async () => {
                await startOtpForRequest();
              }}
            />
          </div>
        )}

        {tab === "request" && reqStep === "done" && (
          <div className="p-5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 space-y-3 text-xs">
            <div className="font-extrabold text-sm flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4" />
              Email Verified!
            </div>
            <p className="leading-relaxed">{submittedMsg}</p>
            <button
              type="button"
              onClick={() => {
                setTab("login");
                setEmail(reqForm.email);
                setError("");
              }}
              className="px-4 py-2 rounded-xl bg-[#5B3FD9] text-white font-bold cursor-pointer"
            >
              Back to Sign In
            </button>
          </div>
        )}

        <div className="pt-3 border-t border-[#F0ECF8] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5F5A75]">
          <span>Role-isolated portals</span>
          <div className="flex gap-3 font-bold">
            <a href="/" className="text-[#5B3FD9] hover:text-[#FF6B3D]">
              Studio (/)
            </a>
            <a href="/owner" className="text-[#5B3FD9] hover:text-[#FF6B3D]">
              Owner (/owner) →
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
