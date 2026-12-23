import { useEffect, useState } from "react";
import {
  Briefcase,
  Building2,
  CheckCircle2,
  KeyRound,
  Lock,
  Mail,
  Phone,
  Save,
  ShieldCheck,
  User as UserIcon,
} from "lucide-react";
import { apiFetch } from "../api";
import { DominoOtpInput } from "./auth/DominoOtpInput";
import { PasswordStrengthFields } from "./auth/PasswordStrengthFields";
import type { Department, Organization, User } from "../types";

interface Props {
  user: User;
  org: Organization;
  departments: Department[];
  onUpdated: (data: {
    user: User;
    organization: Organization;
    departments: Department[];
  }) => void;
}

interface ProfileOtpSession {
  challenge_id: string;
  length: number;
  delivery_mode?: "smtp_email" | "local_office_dispatch";
  sender_email?: string;
  local_dispatch_code?: string;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "AM";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function ProfilePage({ user, org, departments, onUpdated }: Props) {
  const isAdmin = user.role === "Org_Admin";

  const [form, setForm] = useState({
    full_name: user.full_name,
    phone: user.phone || "",
    job_title: user.job_title || "",
    department_id: user.department_id || departments[0]?.id || "",
    org_name: org.name,
    org_legal_name: org.legal_name,
    industry: org.industry || "",
    size_band: org.size_band || "10-50",
    registration_number: org.registration_number || "",
    deployment_mode: org.deployment_mode || "on_premise_lan",
  });

  useEffect(() => {
    setForm({
      full_name: user.full_name,
      phone: user.phone || "",
      job_title: user.job_title || "",
      department_id: user.department_id || departments[0]?.id || "",
      org_name: org.name,
      org_legal_name: org.legal_name,
      industry: org.industry || "",
      size_band: org.size_band || "10-50",
      registration_number: org.registration_number || "",
      deployment_mode: org.deployment_mode || "on_premise_lan",
    });
  }, [user, org, departments]);

  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState("");
  const [profileErr, setProfileErr] = useState("");

  // Email-verified password change state
  const [pwStep, setPwStep] = useState<"idle" | "otp" | "new_password" | "done">("idle");
  const [otpSession, setOtpSession] = useState<ProfileOtpSession | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwLoading, setPwLoading] = useState(false);
  const [pwMsg, setPwMsg] = useState("");
  const [pwErr, setPwErr] = useState("");

  const activeDept = departments.find((d) => d.id === (user.department_id || form.department_id));

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setProfileMsg("");
    setProfileErr("");
    setSavingProfile(true);
    try {
      const payload: Record<string, unknown> = {
        full_name: form.full_name,
        phone: form.phone,
        job_title: form.job_title,
        department_id: form.department_id || null,
      };
      if (isAdmin) {
        payload.org_name = form.org_name;
        payload.org_legal_name = form.org_legal_name;
        payload.industry = form.industry;
        payload.size_band = form.size_band;
        payload.registration_number = form.registration_number;
        payload.deployment_mode = form.deployment_mode;
      }
      const res = await apiFetch<{
        user: User;
        organization: Organization;
        departments: Department[];
      }>("/api/auth/profile", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      onUpdated(res);
      setProfileMsg("Profile & workplace details updated.");
    } catch (err: any) {
      setProfileErr(err?.message || "Could not update profile details");
    } finally {
      setSavingProfile(false);
    }
  }

  async function requestPasswordOtp() {
    setPwErr("");
    setPwMsg("");
    setPwLoading(true);
    try {
      const resp = await apiFetch<ProfileOtpSession>("/api/auth/profile/password-otp/request", {
        method: "POST",
        body: JSON.stringify({ length: 6 }),
      });
      setOtpSession(resp);
      setPwStep("otp");
    } catch (err: any) {
      setPwErr(err?.message || "Could not send verification email");
    } finally {
      setPwLoading(false);
    }
  }

  async function verifyOtp(code: string): Promise<boolean> {
    if (!otpSession) return false;
    try {
      const res = await apiFetch<{ valid: boolean }>("/api/auth/otp/verify", {
        method: "POST",
        body: JSON.stringify({ challenge_id: otpSession.challenge_id, code }),
      });
      return Boolean(res.valid);
    } catch (err: any) {
      setPwErr(err?.message || "Verification failed");
      return false;
    }
  }

  async function handleSaveNewPassword(e: React.FormEvent) {
    e.preventDefault();
    setPwErr("");
    setPwMsg("");
    if (!otpSession) return;
    if (newPassword.length < 8) {
      setPwErr("New password must be at least 8 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwErr("New Password and Confirm Password must match.");
      return;
    }
    setPwLoading(true);
    try {
      await apiFetch("/api/auth/profile/password-change", {
        method: "POST",
        body: JSON.stringify({
          challenge_id: otpSession.challenge_id,
          new_password: newPassword,
        }),
      });
      setNewPassword("");
      setConfirmPassword("");
      setOtpSession(null);
      setPwStep("done");
      setPwMsg("Password updated cleanly after email verification.");
    } catch (err: any) {
      setPwErr(err?.message || "Failed to update password");
    } finally {
      setPwLoading(false);
    }
  }

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Header Profile Card */}
      <div className="bg-white border border-[#E5E0EE] rounded-3xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
        <div className="flex items-center gap-4">
          <div className="w-16 h-16 rounded-2xl bg-[#5B3FD9] text-white font-extrabold text-xl flex items-center justify-center shadow-md shadow-[#5B3FD9]/20 shrink-0">
            {getInitials(user.full_name)}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold text-[#1C1635]">{user.full_name}</h1>
              <span className="px-2.5 py-0.5 rounded-full bg-[#EFEAFF] border border-[#DDD3FF] text-[#5B3FD9] text-xs font-bold">
                {user.role}
              </span>
            </div>
            <p className="text-xs sm:text-sm text-[#5F5A75] mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1">
                <Mail className="w-3.5 h-3.5 text-[#5B3FD9]" />
                {user.email}
              </span>
              <span className="inline-flex items-center gap-1">
                <Building2 className="w-3.5 h-3.5 text-[#FF6B3D]" />
                {org.name}
                {activeDept ? ` • ${activeDept.name}` : ""}
              </span>
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold w-fit">
          <ShieldCheck className="w-3.5 h-3.5" /> Verified Account
        </span>
      </div>

      <div className="grid lg:grid-cols-12 gap-6 items-start">
        {/* LEFT: Editable Details (Email strictly locked) */}
        <form
          onSubmit={handleSaveProfile}
          className="lg:col-span-7 bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-5 shadow-sm"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-[#1C1635] flex items-center gap-2">
                <UserIcon className="w-4 h-4 text-[#5B3FD9]" />
                Personal & Working Place Details
              </h2>
              <p className="text-xs text-[#5F5A75] mt-0.5">
                Update your name, contact number, role title, and workplace details anytime.
              </p>
            </div>
          </div>

          {profileErr && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">
              {profileErr}
            </div>
          )}
          {profileMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-semibold flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {profileMsg}
            </div>
          )}

          {/* Permanently Locked Email */}
          <div className="p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#DDD3FF]">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="text-xs font-bold text-[#463B70] inline-flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-[#5B3FD9]" />
                Registered Email Address
              </label>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#EFEAFF] text-[#5B3FD9]">
                Set once at registration
              </span>
            </div>
            <input
              readOnly
              disabled
              value={user.email}
              className="w-full px-3.5 py-2 rounded-xl bg-[#EFEAFF]/55 border border-[#DDD3FF] text-sm font-medium text-[#5F5A75] cursor-not-allowed"
            />
          </div>

          <div className="grid sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-bold text-[#463B70] mb-1">Full Name *</label>
              <input
                required
                minLength={2}
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#463B70] mb-1 flex items-center gap-1">
                <Phone className="w-3 h-3 text-[#5B3FD9]" /> Phone / Contact Number
              </label>
              <input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="+91 98..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#463B70] mb-1 flex items-center gap-1">
                <Briefcase className="w-3 h-3 text-[#5B3FD9]" /> Job Title
              </label>
              <input
                value={form.job_title}
                onChange={(e) => setForm({ ...form, job_title: e.target.value })}
                placeholder="Managing Partner / Analyst"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#463B70] mb-1">
                Department (Working Unit)
              </label>
              <select
                value={form.department_id}
                onChange={(e) => setForm({ ...form, department_id: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Workplace / Organization Details */}
          <div className="pt-3 border-t border-[#E5E0EE] space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#5F5A75] flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-[#FF6B3D]" />
                Working Place / Organization Details
              </h3>
              {!isAdmin && (
                <span className="text-[11px] font-semibold text-[#7E769B]">
                  Read-only (Admin managed)
                </span>
              )}
            </div>

            <div className="grid sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-bold text-[#463B70] mb-1">Workspace Name</label>
                <input
                  disabled={!isAdmin}
                  required={isAdmin}
                  value={form.org_name}
                  onChange={(e) => setForm({ ...form, org_name: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9] disabled:opacity-65"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#463B70] mb-1">Legal Entity Name</label>
                <input
                  disabled={!isAdmin}
                  required={isAdmin}
                  value={form.org_legal_name}
                  onChange={(e) => setForm({ ...form, org_legal_name: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9] disabled:opacity-65"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#463B70] mb-1">Industry / Sector</label>
                <input
                  disabled={!isAdmin}
                  value={form.industry}
                  onChange={(e) => setForm({ ...form, industry: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9] disabled:opacity-65"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#463B70] mb-1">Team Size</label>
                <select
                  disabled={!isAdmin}
                  value={form.size_band}
                  onChange={(e) => setForm({ ...form, size_band: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9] disabled:opacity-65"
                >
                  <option value="1-10">1-10 Staff</option>
                  <option value="10-50">10-50 Staff</option>
                  <option value="50-200">50-200 Staff</option>
                  <option value="200+">200+ Staff</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#463B70] mb-1">
                  CIN / GSTIN / Reg No.
                </label>
                <input
                  disabled={!isAdmin}
                  value={form.registration_number}
                  onChange={(e) => setForm({ ...form, registration_number: e.target.value })}
                  placeholder="Optional"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9] disabled:opacity-65"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#463B70] mb-1">Deployment Mode</label>
                <select
                  disabled={!isAdmin}
                  value={form.deployment_mode}
                  onChange={(e) => setForm({ ...form, deployment_mode: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9] disabled:opacity-65"
                >
                  <option value="on_premise_lan">On-Premise Office LAN</option>
                  <option value="air_gapped_sovereign">Air-Gapped Sovereign</option>
                  <option value="single_node_pilot">Single-Machine Pilot</option>
                </select>
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={savingProfile}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-sm font-bold border-b-2 border-[#C8431A] transition disabled:opacity-50 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            {savingProfile ? "Saving Changes..." : "Save Profile Changes"}
          </button>
        </form>

        {/* RIGHT: Email-Verified Password Change */}
        <div className="lg:col-span-5 bg-white border border-[#E5E0EE] rounded-3xl p-6 space-y-4 shadow-sm">
          <div>
            <h2 className="text-lg font-bold text-[#1C1635] flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#FF6B3D]" />
              Change Password
            </h2>
            <p className="text-xs text-[#5F5A75] mt-0.5">
              For security, we send a Domino OTP email to{" "}
              <span className="font-bold text-[#1C1635]">{user.email}</span> before updating your password.
            </p>
          </div>

          {pwErr && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">
              {pwErr}
            </div>
          )}
          {pwMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-semibold flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {pwMsg}
            </div>
          )}

          {(pwStep === "idle" || pwStep === "done") && (
            <div className="space-y-4 pt-1">
              <div className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#DDD3FF] space-y-3">
                <p className="text-xs text-[#463B70] leading-relaxed">
                  We will send a 6-digit verification code to your email before allowing a password update.
                </p>
                <button
                  type="button"
                  disabled={pwLoading}
                  onClick={requestPasswordOtp}
                  className="w-full py-3 rounded-xl bg-[#5B3FD9] hover:bg-[#4930BA] text-white text-xs sm:text-sm font-bold transition disabled:opacity-50 cursor-pointer"
                >
                  {pwLoading ? "Sending Verification Email..." : "Send 6-Digit Verification Code →"}
                </button>
              </div>
            </div>
          )}

          {pwStep === "otp" && otpSession && (
            <div className="space-y-3">
              <DominoOtpInput
                recipientEmail={user.email}
                senderEmail={otpSession.sender_email}
                deliveryMode={otpSession.delivery_mode}
                disabled={pwLoading}
                localHintCode={otpSession.local_dispatch_code}
                onVerify={verifyOtp}
                onSuccess={() => {
                  setPwErr("");
                  setPwStep("new_password");
                }}
                onResend={requestPasswordOtp}
              />
              <button
                type="button"
                onClick={() => {
                  setPwStep("idle");
                  setOtpSession(null);
                  setPwErr("");
                }}
                className="text-xs font-bold text-[#5F5A75] hover:text-[#1C1635] cursor-pointer"
              >
                Cancel password change
              </button>
            </div>
          )}

          {pwStep === "new_password" && (
            <form onSubmit={handleSaveNewPassword} className="space-y-4">
              <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                Email verified! Set your new password below.
              </div>

              <PasswordStrengthFields
                password={newPassword}
                confirmPassword={confirmPassword}
                passwordLabel="New Password (min 8) *"
                confirmLabel="Confirm New Password *"
                onPasswordChange={(val) => {
                  setPwErr("");
                  setNewPassword(val);
                }}
                onConfirmChange={(val) => {
                  setPwErr("");
                  setConfirmPassword(val);
                }}
              />

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPwStep("idle");
                    setNewPassword("");
                    setConfirmPassword("");
                    setOtpSession(null);
                  }}
                  className="px-4 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-xs font-bold text-[#463B70] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={pwLoading}
                  className="flex-1 py-2.5 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white text-xs sm:text-sm font-bold border-b-2 border-[#C8431A] transition disabled:opacity-50 cursor-pointer"
                >
                  {pwLoading ? "Updating Password..." : "Update Password →"}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
