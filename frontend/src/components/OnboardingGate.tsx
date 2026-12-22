import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  Building2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { apiFetch, setToken } from "../api";
import { DominoOtpInput } from "./auth/DominoOtpInput";
import { LoginJellyCharacter } from "./auth/LoginJellyCharacter";
import { PasswordStrengthFields } from "./auth/PasswordStrengthFields";
import { evaluatePasswordStrength, MOOD_THEMES, type JellyMood } from "./auth/authMood";

interface Props {
  onAuthenticated: () => Promise<void>;
  defaultMode?: "login" | "register";
  notice?: string;
}

type FocusedField =
  | "none"
  | "loginEmail"
  | "loginPassword"
  | "forgotEmail"
  | "fullName"
  | "email"
  | "password"
  | "confirmPassword"
  | "orgDetails";

interface OtpSession {
  challenge_id: string;
  length: number;
  delivery_mode?: "smtp_email" | "local_office_dispatch";
  sender_email?: string;
  local_dispatch_code?: string;
}

export function OnboardingGate({ onAuthenticated, defaultMode, notice }: Props) {
  const queryMode =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("mode") === "register"
      ? "register"
      : undefined;
  const pathMode =
    typeof window !== "undefined"
      ? window.location.pathname === "/register"
        ? "register"
        : window.location.pathname === "/forgot-password"
          ? "forgot"
          : undefined
      : undefined;
  const initialMode = defaultMode || queryMode || pathMode || "login";

  const [mode, setMode] = useState<"login" | "register" | "forgot">(initialMode);
  const [bannerNotice, setBannerNotice] = useState(notice || "");
  const [registerStep, setRegisterStep] = useState<"form" | "otp">("form");
  const [forgotStep, setForgotStep] = useState<"email" | "otp" | "reset">("email");
  const [focusedField, setFocusedField] = useState<FocusedField>("none");

  function authPathFor(
    m: "login" | "register" | "forgot",
    rStep: "form" | "otp",
    fStep: "email" | "otp" | "reset"
  ): string {
    if (m === "register") return rStep === "otp" ? "/register/verify" : "/register";
    if (m === "forgot") {
      if (fStep === "otp") return "/forgot-password/verify";
      if (fStep === "reset") return "/forgot-password/reset";
      return "/forgot-password";
    }
    return "/login";
  }

  function pushAuthState(
    nextMode: "login" | "register" | "forgot",
    nextRegStep: "form" | "otp",
    nextForgotStep: "email" | "otp" | "reset"
  ) {
    if (typeof window === "undefined") return;
    window.history.pushState(
      { authView: { mode: nextMode, registerStep: nextRegStep, forgotStep: nextForgotStep } },
      "",
      authPathFor(nextMode, nextRegStep, nextForgotStep)
    );
  }

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!window.history.state?.authView) {
      window.history.replaceState(
        { authView: { mode: initialMode, registerStep: "form", forgotStep: "email" } },
        "",
        authPathFor(initialMode, "form", "email")
      );
    }
    function handlePopState(e: PopStateEvent) {
      const av = e.state?.authView as
        | { mode: "login" | "register" | "forgot"; registerStep: "form" | "otp"; forgotStep: "email" | "otp" | "reset" }
        | undefined;
      if (av) {
        setMode(av.mode);
        setRegisterStep(av.registerStep);
        setForgotStep(av.forgotStep);
        setError("");
        setOverrideMood(null);
        setOverrideSpeech(null);
      }
    }
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [reactionKey, setReactionKey] = useState(0);

  // Explicit reaction overrides for submit events (wrong login, success login, wrong/valid OTP)
  const [overrideMood, setOverrideMood] = useState<JellyMood | null>(null);
  const [overrideSpeech, setOverrideSpeech] = useState<string | null>(null);

  // Login fields (clean Gmail/work email + password)
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showLoginPw, setShowLoginPw] = useState(false);

  // Forgot Password fields
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotPw, setForgotPw] = useState("");
  const [forgotConfirmPw, setForgotConfirmPw] = useState("");
  const [forgotOtpSession, setForgotOtpSession] = useState<OtpSession | null>(null);

  // Register fields + Confirm Password + Domino OTP state
  const [form, setForm] = useState({
    full_name: "",
    email: "",
    password: "",
    confirm_password: "",
    phone: "",
    job_title: "Founder / Admin",
    org_name: "",
    org_legal_name: "",
    registration_number: "",
    industry: "Finance / CA / Advisory",
    size_band: "10-50",
    deployment_mode: "on_premise_lan",
  });

  const [otpSession, setOtpSession] = useState<OtpSession | null>(null);

  const activePwInput = mode === "forgot" ? forgotPw : form.password;
  const activeConfirmInput = mode === "forgot" ? forgotConfirmPw : form.confirm_password;
  const pwStrength = useMemo(() => evaluatePasswordStrength(activePwInput), [activePwInput]);
  const passwordsMismatch =
    activeConfirmInput.length > 0 && activeConfirmInput !== activePwInput;
  const passwordsMatch =
    activeConfirmInput.length > 0 && activeConfirmInput === activePwInput;

  // Derive live jelly mood & speech across Login, Register Form, Forgot Password, and Domino OTP
  const { activeMood, activeSpeech } = useMemo((): { activeMood: JellyMood; activeSpeech: string } => {
    if (overrideMood) {
      return {
        activeMood: overrideMood,
        activeSpeech: overrideSpeech || MOOD_THEMES[overrideMood].speech,
      };
    }

    if (mode === "login") {
      if (focusedField === "loginEmail") {
        return {
          activeMood: "smiling",
          activeSpeech: loginEmail ? `Hey ${loginEmail.split("@")[0]}! Welcome back!` : "Type your Gmail or work email!",
        };
      }
      if (focusedField === "loginPassword") {
        return {
          activeMood: "neutral",
          activeSpeech: "Go ahead, enter your secret password.",
        };
      }
      if (loginEmail && !loginPassword) {
        return { activeMood: "smiling", activeSpeech: "Now enter your password to sign in!" };
      }
      return { activeMood: "neutral", activeSpeech: MOOD_THEMES.neutral.speech };
    }

    if (mode === "forgot") {
      if (forgotStep === "otp") {
        return {
          activeMood: "fair",
          activeSpeech: "Waiting for your 6-digit reset domino code!",
        };
      }
      if (forgotStep === "reset") {
        if (passwordsMismatch) {
          return { activeMood: "angry", activeSpeech: "Oops! New passwords don’t match yet!" };
        }
        if (passwordsMatch && pwStrength.score >= 3) {
          return { activeMood: "happy", activeSpeech: "Strong new password & match! Ready to save!" };
        }
        if (focusedField === "password" || focusedField === "confirmPassword" || forgotPw.length > 0) {
          return {
            activeMood: pwStrength.mood,
            activeSpeech: pwStrength.hint || MOOD_THEMES[pwStrength.mood].speech,
          };
        }
        return { activeMood: "neutral", activeSpeech: "Pick a strong new password for your workspace!" };
      }
      if (focusedField === "forgotEmail" || forgotEmail.length > 0) {
        return { activeMood: "smiling", activeSpeech: "We’ll email you a quick Domino reset code!" };
      }
      return { activeMood: "neutral", activeSpeech: "No worries—enter your registered email to reset." };
    }

    // Register Step 2: Domino OTP screen
    if (registerStep === "otp") {
      return {
        activeMood: "fair",
        activeSpeech: "Waiting for your 6-digit domino code!",
      };
    }

    // Register Step 1: Confirm mismatch ALWAYS triggers Angry mood immediately
    if (passwordsMismatch) {
      return {
        activeMood: "angry",
        activeSpeech: "Grr!! Confirm password doesn’t match!",
      };
    }

    if (focusedField === "fullName" || focusedField === "email" || focusedField === "orgDetails") {
      const firstName = form.full_name.trim().split(" ")[0];
      return {
        activeMood: "smiling",
        activeSpeech: firstName ? `Nice to meet you, ${firstName}!` : "Hi! Let’s set up your private AI space!",
      };
    }

    if (
      focusedField === "password" ||
      focusedField === "confirmPassword" ||
      form.password.length > 0
    ) {
      if (passwordsMatch && pwStrength.score >= 3) {
        return {
          activeMood: "happy",
          activeSpeech: "Strong password & perfect match! Ready for OTP!",
        };
      }
      return {
        activeMood: pwStrength.mood,
        activeSpeech: pwStrength.hint || MOOD_THEMES[pwStrength.mood].speech,
      };
    }

    if (form.full_name || form.email) {
      return { activeMood: "smiling", activeSpeech: "Looking good! Next, pick a strong password!" };
    }

    return { activeMood: "neutral", activeSpeech: "Welcome! Start with your name & email." };
  }, [
    overrideMood,
    overrideSpeech,
    mode,
    registerStep,
    forgotStep,
    focusedField,
    loginEmail,
    loginPassword,
    forgotEmail,
    forgotPw,
    passwordsMismatch,
    passwordsMatch,
    form.full_name,
    form.email,
    form.password,
    pwStrength,
  ]);

  const theme = MOOD_THEMES[activeMood];

  function clearOverride() {
    if (overrideMood) {
      setOverrideMood(null);
      setOverrideSpeech(null);
    }
  }

  function switchMode(nextMode: "login" | "register" | "forgot") {
    setMode(nextMode);
    setRegisterStep("form");
    setForgotStep("email");
    setError("");
    clearOverride();
    setReactionKey((k) => k + 1);
    pushAuthState(nextMode, "form", "email");
  }

  async function handleLoginSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    clearOverride();
    setLoading(true);
    try {
      const data = await apiFetch<{ access_token: string }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });
      setOverrideMood("happy");
      setOverrideSpeech("Awesome! Opening your private AI workspace!");
      setReactionKey((k) => k + 1);
      setToken(data.access_token);
      setTimeout(async () => {
        await onAuthenticated();
      }, 650);
    } catch (err: any) {
      setOverrideMood("angry");
      setOverrideSpeech("Nope! Wrong email or password!");
      setReactionKey((k) => k + 1);
      setError(err?.message || "Invalid email or password");
      setLoading(false);
    }
  }

  async function requestOtpChallenge() {
    const resp = await apiFetch<OtpSession>("/api/auth/otp/request", {
      method: "POST",
      body: JSON.stringify({
        email: form.email,
        full_name: form.full_name,
        length: 6,
      }),
    });
    setOtpSession(resp);
    return resp;
  }

  async function handleRegisterStepSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    clearOverride();

    if (form.password.length < 8) {
      setOverrideMood("sad");
      setOverrideSpeech("Password needs at least 8 characters!");
      setReactionKey((k) => k + 1);
      setError("Password must be at least 8 characters long.");
      return;
    }

    if (form.password !== form.confirm_password) {
      setOverrideMood("angry");
      setOverrideSpeech("Passwords don’t match yet!");
      setReactionKey((k) => k + 1);
      setError("Password and Confirm Password must match.");
      return;
    }

    setLoading(true);
    try {
      await requestOtpChallenge();
      setRegisterStep("otp");
      pushAuthState("register", "otp", forgotStep);
      setReactionKey((k) => k + 1);
    } catch (err: any) {
      setOverrideMood("angry");
      setOverrideSpeech(err?.message || "Could not start verification!");
      setReactionKey((k) => k + 1);
      setError(err?.message || "Could not request OTP verification");
    } finally {
      setLoading(false);
    }
  }

  async function requestResetOtpChallenge() {
    const resp = await apiFetch<OtpSession>("/api/auth/password-reset/request", {
      method: "POST",
      body: JSON.stringify({ email: forgotEmail, length: 6 }),
    });
    setForgotOtpSession(resp);
    return resp;
  }

  async function handleForgotEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    clearOverride();
    setLoading(true);
    try {
      await requestResetOtpChallenge();
      setForgotStep("otp");
      pushAuthState("forgot", registerStep, "otp");
      setReactionKey((k) => k + 1);
    } catch (err: any) {
      setOverrideMood("angry");
      setOverrideSpeech(err?.message || "Couldn’t find that account!");
      setReactionKey((k) => k + 1);
      setError(err?.message || "Failed to send password reset code");
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotResetSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    clearOverride();
    if (!forgotOtpSession) return;
    if (forgotPw.length < 8) {
      setOverrideMood("sad");
      setOverrideSpeech("New password needs at least 8 characters!");
      setReactionKey((k) => k + 1);
      setError("Password must be at least 8 characters long.");
      return;
    }
    if (forgotPw !== forgotConfirmPw) {
      setOverrideMood("angry");
      setOverrideSpeech("New passwords don’t match yet!");
      setReactionKey((k) => k + 1);
      setError("New Password and Confirm Password must match.");
      return;
    }
    setLoading(true);
    try {
      await apiFetch("/api/auth/password-reset/confirm", {
        method: "POST",
        body: JSON.stringify({
          challenge_id: forgotOtpSession.challenge_id,
          email: forgotEmail,
          new_password: forgotPw,
        }),
      });
      setLoginEmail(forgotEmail.trim().toLowerCase());
      setLoginPassword("");
      setForgotPw("");
      setForgotConfirmPw("");
      setForgotOtpSession(null);
      setBannerNotice("Password reset cleanly! Sign in with your new password.");
      switchMode("login");
      setOverrideMood("happy");
      setOverrideSpeech("Password updated! Go ahead and sign in!");
    } catch (err: any) {
      setOverrideMood("angry");
      setOverrideSpeech(err?.message || "Could not reset password!");
      setError(err?.message || "Password reset failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleDominoVerify(code: string, targetSession?: OtpSession | null): Promise<boolean> {
    const active = targetSession || otpSession;
    if (!active) return false;
    try {
      const res = await apiFetch<{ valid: boolean; message?: string }>("/api/auth/otp/verify", {
        method: "POST",
        body: JSON.stringify({
          challenge_id: active.challenge_id,
          code,
        }),
      });
      return Boolean(res.valid);
    } catch (err: any) {
      setError(err?.message || "Verification failed");
      return false;
    }
  }

  async function completeRegistrationAfterOtp() {
    if (!otpSession) return;
    setLoading(true);
    setError("");
    try {
      const { confirm_password: _ignored, ...registerPayload } = form;
      const data = await apiFetch<{ access_token: string }>("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({
          ...registerPayload,
          otp_challenge_id: otpSession.challenge_id,
        }),
      });
      setToken(data.access_token);
      await onAuthenticated();
    } catch (err: any) {
      setOverrideMood("angry");
      setOverrideSpeech("Hold on—registration hit an issue!");
      setError(err?.message || "Registration failed");
      setLoading(false);
    }
  }

  return (
    <div
      className="min-h-screen flex items-center justify-center p-4 sm:p-6 transition-colors duration-500 ease-out"
      style={{ backgroundColor: theme.bgHex }}
    >
      <div className="w-full max-w-5xl grid lg:grid-cols-12 gap-6 items-center">
        {/* LEFT STAGE: 3D Emoji-Faced Jelly Character + Dynamic Mood Backdrop */}
        <div className="lg:col-span-5 flex flex-col items-center text-center space-y-3">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/80 backdrop-blur border border-white text-xs font-bold text-[#1C1635] shadow-sm">
            <Sparkles className="w-3.5 h-3.5 text-[#FF6B3D]" />
            SovereignForge Private AI Studio
          </div>

          <div
            className="relative w-full max-w-[340px] rounded-[36px] transition-colors duration-500 flex flex-col items-center justify-center p-3"
            style={{
              background: `radial-gradient(circle at 50% 52%, ${theme.bgGlowHex} 0%, transparent 72%)`,
            }}
          >
            <LoginJellyCharacter
              mood={activeMood}
              moodColor={theme.jellyHex}
              reactionKey={reactionKey}
              onPoke={() => {
                setReactionKey((k) => k + 1);
              }}
            />

            {/* Character Live Speech Bubble */}
            <motion.div
              key={activeSpeech}
              initial={{ opacity: 0, y: 6, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.22 }}
              style={{
                backgroundColor: theme.badgeBgHex,
                color: theme.badgeTextHex,
                borderColor: theme.cardBorderHex,
              }}
              className="px-4 py-2 rounded-2xl border text-xs font-bold shadow-sm max-w-[300px]"
            >
              {activeSpeech}
            </motion.div>
          </div>

          <div className="hidden lg:grid grid-cols-1 gap-2 w-full max-w-[320px] pt-1">
            <div className="px-3.5 py-2 rounded-2xl bg-white/70 border border-white text-xs font-medium text-[#342A57] flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 text-[#5B3FD9] shrink-0" />
              <span>100% On-Premise Office Hardware & LAN Pool</span>
            </div>
            <div className="px-3.5 py-2 rounded-2xl bg-white/70 border border-white text-xs font-medium text-[#342A57] flex items-center gap-2">
              <Building2 className="w-3.5 h-3.5 text-[#FF6B3D] shrink-0" />
              <span>Your business creates, verifies & owns every agent</span>
            </div>
          </div>
        </div>

        {/* RIGHT CARD: Clean Sign In / Register + Strength / Domino OTP */}
        <div
          className="lg:col-span-7 bg-white/95 backdrop-blur rounded-[30px] p-6 sm:p-8 shadow-xl border-2 transition-colors duration-500"
          style={{ borderColor: theme.cardBorderHex }}
        >
          {/* Mode Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
            <div className="flex gap-1.5 bg-[#EFEAFF] p-1 rounded-xl border border-[#DDD3FF]">
              <button
                type="button"
                onClick={() => switchMode("login")}
                className={`px-4 py-1.5 rounded-lg text-sm font-bold transition cursor-pointer ${
                  mode === "login"
                    ? "bg-[#5B3FD9] text-white shadow-sm"
                    : "text-[#463B70] hover:text-[#1C1635]"
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => switchMode("register")}
                className={`px-4 py-1.5 rounded-lg text-sm font-bold transition cursor-pointer ${
                  mode === "register"
                    ? "bg-[#5B3FD9] text-white shadow-sm"
                    : "text-[#463B70] hover:text-[#1C1635]"
                }`}
              >
                Create Account
              </button>
            </div>

            {mode === "register" && (
              <span className="text-[11px] font-bold px-3 py-1 rounded-full bg-[#FFF0EA] text-[#C8461E] border border-[#FFD1C2]">
                {registerStep === "form" ? "Step 1 of 2 • Workspace" : "Step 2 of 2 • Domino OTP"}
              </span>
            )}
            {mode === "forgot" && (
              <span className="text-[11px] font-bold px-3 py-1 rounded-full bg-[#FFF0EA] text-[#C8461E] border border-[#FFD1C2]">
                {forgotStep === "email"
                  ? "Step 1 of 3 • Email"
                  : forgotStep === "otp"
                    ? "Step 2 of 3 • Domino OTP"
                    : "Step 3 of 3 • New Password"}
              </span>
            )}
          </div>

          {bannerNotice && !error && (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              className="mb-4 p-3 rounded-xl bg-[#EFEAFF] border border-[#DDD3FF] text-[#463B70] text-xs sm:text-sm font-semibold flex items-center justify-between gap-2"
            >
              <span>{bannerNotice}</span>
              <button
                type="button"
                onClick={() => setBannerNotice("")}
                className="text-xs font-bold text-[#5B3FD9] hover:underline cursor-pointer shrink-0"
              >
                Dismiss
              </button>
            </motion.div>
          )}

          {error && (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs sm:text-sm font-semibold"
            >
              {error}
            </motion.div>
          )}

          {/* MODE 1: SIGN IN (Just Email/Gmail + Password) */}
          {mode === "login" && (
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div>
                <h2 className="text-xl font-extrabold text-[#1C1635]">Sign in to your workspace</h2>
                <p className="text-xs text-[#5B4F82] mt-0.5">
                  Enter your Gmail or corporate email and password to continue.
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#463B70] mb-1.5">
                  Email / Gmail Address
                </label>
                <input
                  required
                  type="email"
                  value={loginEmail}
                  onFocus={() => setFocusedField("loginEmail")}
                  onBlur={() => setFocusedField("none")}
                  onChange={(e) => {
                    clearOverride();
                    setError("");
                    setLoginEmail(e.target.value);
                  }}
                  placeholder="you@gmail.com or you@company.com"
                  className="w-full px-4 py-3 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9] focus:bg-white transition"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#463B70] mb-1.5">Password</label>
                <div className="relative">
                  <input
                    required
                    type={showLoginPw ? "text" : "password"}
                    value={loginPassword}
                    onFocus={() => setFocusedField("loginPassword")}
                    onBlur={() => setFocusedField("none")}
                    onChange={(e) => {
                      clearOverride();
                      setError("");
                      setLoginPassword(e.target.value);
                    }}
                    placeholder="••••••••"
                    className="w-full px-4 py-3 pr-11 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9] focus:bg-white transition"
                  />
                  <button
                    type="button"
                    onClick={() => setShowLoginPw((v) => !v)}
                    aria-label={showLoginPw ? "Hide password" : "Show password"}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B618F] hover:text-[#1C1635] cursor-pointer"
                  >
                    {showLoginPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                disabled={loading}
                type="submit"
                className="w-full py-3.5 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white font-bold text-sm border-b-2 border-[#C8431A] transition disabled:opacity-50 cursor-pointer"
              >
                {loading ? "Checking credentials..." : "Sign In to Workspace →"}
              </button>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                <span className="text-[#5B4F82]">
                  New here?{" "}
                  <button
                    type="button"
                    onClick={() => switchMode("register")}
                    className="font-bold text-[#5B3FD9] hover:underline cursor-pointer"
                  >
                    Create an account
                  </button>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setForgotEmail(loginEmail);
                    switchMode("forgot");
                  }}
                  className="font-bold text-[#FF6B3D] hover:underline cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>
            </form>
          )}

          {/* MODE 2A: REGISTER DETAILS + STRENGTH + CONFIRM MATCH */}
          {mode === "register" && registerStep === "form" && (
            <form onSubmit={handleRegisterStepSubmit} className="space-y-3.5">
              <div>
                <h2 className="text-lg sm:text-xl font-extrabold text-[#1C1635]">
                  Create your private workspace
                </h2>
                <p className="text-xs text-[#5B4F82]">
                  Next, you’ll verify your email with our interactive Domino OTP challenge.
                </p>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#463B70] mb-1">Full Name *</label>
                  <input
                    required
                    value={form.full_name}
                    onFocus={() => setFocusedField("fullName")}
                    onBlur={() => setFocusedField("none")}
                    onChange={(e) => {
                      clearOverride();
                      setForm({ ...form, full_name: e.target.value });
                    }}
                    placeholder="Priya Sharma"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#463B70] mb-1">
                    Email / Gmail Address *
                  </label>
                  <input
                    required
                    type="email"
                    value={form.email}
                    onFocus={() => setFocusedField("email")}
                    onBlur={() => setFocusedField("none")}
                    onChange={(e) => {
                      clearOverride();
                      setForm({ ...form, email: e.target.value });
                    }}
                    placeholder="priya@gmail.com"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
                  />
                </div>

                {/* Password Strength & Confirm Password Match */}
                <PasswordStrengthFields
                  password={form.password}
                  confirmPassword={form.confirm_password}
                  onPasswordChange={(val) => {
                    clearOverride();
                    setError("");
                    setForm({ ...form, password: val });
                  }}
                  onConfirmChange={(val) => {
                    clearOverride();
                    setError("");
                    setForm({ ...form, confirm_password: val });
                  }}
                  onFocusPassword={() => setFocusedField("password")}
                  onFocusConfirm={() => setFocusedField("confirmPassword")}
                  onBlurField={() => setFocusedField("none")}
                />

                <div>
                  <label className="block text-xs font-bold text-[#463B70] mb-1">Workspace Name *</label>
                  <input
                    required
                    value={form.org_name}
                    onFocus={() => setFocusedField("orgDetails")}
                    onBlur={() => setFocusedField("none")}
                    onChange={(e) => {
                      clearOverride();
                      setForm({ ...form, org_name: e.target.value });
                    }}
                    placeholder="Apex Associates"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#463B70] mb-1">
                    Registered Legal Entity *
                  </label>
                  <input
                    required
                    value={form.org_legal_name}
                    onFocus={() => setFocusedField("orgDetails")}
                    onBlur={() => setFocusedField("none")}
                    onChange={(e) => {
                      clearOverride();
                      setForm({ ...form, org_legal_name: e.target.value });
                    }}
                    placeholder="Apex Associates LLP"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#463B70] mb-1">Phone / Contact</label>
                  <input
                    value={form.phone}
                    onFocus={() => setFocusedField("orgDetails")}
                    onBlur={() => setFocusedField("none")}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    placeholder="+91 98..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#463B70] mb-1">Setup Mode</label>
                  <select
                    value={form.deployment_mode}
                    onFocus={() => setFocusedField("orgDetails")}
                    onBlur={() => setFocusedField("none")}
                    onChange={(e) => setForm({ ...form, deployment_mode: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
                  >
                    <option value="on_premise_lan">On-Premise Office LAN</option>
                    <option value="air_gapped_sovereign">Air-Gapped Sovereign</option>
                    <option value="single_node_pilot">Single-Machine Pilot</option>
                  </select>
                </div>
              </div>

              <button
                disabled={loading}
                type="submit"
                className="w-full py-3.5 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white font-bold text-sm border-b-2 border-[#C8431A] transition disabled:opacity-50 cursor-pointer"
              >
                {loading ? "Dispatching OTP..." : "Continue to Domino OTP Verification →"}
              </button>
            </form>
          )}

          {/* MODE 2B: DOMINO CODE OTP VERIFICATION */}
          {mode === "register" && registerStep === "otp" && otpSession && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => {
                    setRegisterStep("form");
                    setError("");
                    clearOverride();
                  }}
                  className="inline-flex items-center gap-1 text-xs font-bold text-[#5B3FD9] hover:underline cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Edit Registration Details
                </button>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#047857] bg-[#ECFDF5] px-2.5 py-0.5 rounded-full border border-[#A7F3D0]">
                  <ShieldCheck className="w-3.5 h-3.5" />{" "}
                  {otpSession.delivery_mode === "smtp_email" ? "Email OTP Sent" : "Local Dispatch"}
                </span>
              </div>

              <DominoOtpInput
                recipientEmail={form.email}
                senderEmail={otpSession.sender_email}
                deliveryMode={otpSession.delivery_mode}
                disabled={loading}
                localHintCode={otpSession.local_dispatch_code}
                onVerify={handleDominoVerify}
                onWrongCode={() => {
                  setOverrideMood("angry");
                  setOverrideSpeech("Crash!! Wrong OTP toppled the dominoes!");
                  setReactionKey((k) => k + 1);
                }}
                onValidCode={() => {
                  setOverrideMood("happy");
                  setOverrideSpeech("Green stamp locked! Creating your workspace!");
                  setReactionKey((k) => k + 1);
                }}
                onSuccess={completeRegistrationAfterOtp}
                onResend={async () => {
                  clearOverride();
                  setError("");
                  await requestOtpChallenge();
                }}
              />
            </div>
          )}

          {/* MODE 3: FORGOT PASSWORD + DOMINO OTP + INTERACTIVE PASSWORD RESET */}
          {mode === "forgot" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => switchMode("login")}
                  className="inline-flex items-center gap-1 text-xs font-bold text-[#5B3FD9] hover:underline cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Back to Sign In
                </button>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#463B70] bg-[#EFEAFF] px-2.5 py-0.5 rounded-full border border-[#DDD3FF]">
                  <KeyRound className="w-3 h-3" /> Password Recovery
                </span>
              </div>

              {forgotStep === "email" && (
                <form onSubmit={handleForgotEmailSubmit} className="space-y-4">
                  <div>
                    <h2 className="text-xl font-extrabold text-[#1C1635]">Forgot your password?</h2>
                    <p className="text-xs text-[#5B4F82] mt-0.5">
                      Enter your registered email address and we’ll send a verification code.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[#463B70] mb-1.5">
                      Registered Email / Gmail Address
                    </label>
                    <input
                      required
                      type="email"
                      value={forgotEmail}
                      onFocus={() => setFocusedField("forgotEmail")}
                      onBlur={() => setFocusedField("none")}
                      onChange={(e) => {
                        clearOverride();
                        setError("");
                        setForgotEmail(e.target.value);
                      }}
                      placeholder="you@gmail.com"
                      className="w-full px-4 py-3 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9] focus:bg-white transition"
                    />
                  </div>

                  <button
                    disabled={loading}
                    type="submit"
                    className="w-full py-3.5 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white font-bold text-sm border-b-2 border-[#C8431A] transition disabled:opacity-50 cursor-pointer"
                  >
                    {loading ? "Sending Reset Code..." : "Send Domino Verification Code →"}
                  </button>
                </form>
              )}

              {forgotStep === "otp" && forgotOtpSession && (
                <DominoOtpInput
                  recipientEmail={forgotEmail}
                  senderEmail={forgotOtpSession.sender_email}
                  deliveryMode={forgotOtpSession.delivery_mode}
                  disabled={loading}
                  localHintCode={forgotOtpSession.local_dispatch_code}
                  onVerify={(code) => handleDominoVerify(code, forgotOtpSession)}
                  onWrongCode={() => {
                    setOverrideMood("angry");
                    setOverrideSpeech("Crash!! Wrong reset OTP toppled the dominoes!");
                    setReactionKey((k) => k + 1);
                  }}
                  onValidCode={() => {
                    setOverrideMood("happy");
                    setOverrideSpeech("Verified! Now choose a strong new password!");
                    setReactionKey((k) => k + 1);
                  }}
                  onSuccess={() => {
                    clearOverride();
                    setForgotStep("reset");
                  }}
                  onResend={async () => {
                    clearOverride();
                    setError("");
                    await requestResetOtpChallenge();
                  }}
                />
              )}

              {forgotStep === "reset" && (
                <form onSubmit={handleForgotResetSubmit} className="space-y-4">
                  <div>
                    <h2 className="text-xl font-extrabold text-[#1C1635]">Set a new password</h2>
                    <p className="text-xs text-[#5B4F82] mt-0.5">
                      Verified for <span className="font-bold text-[#1C1635]">{forgotEmail}</span>. Choose your new workspace password.
                    </p>
                  </div>

                  <PasswordStrengthFields
                    password={forgotPw}
                    confirmPassword={forgotConfirmPw}
                    passwordLabel="New Password (min 8) *"
                    confirmLabel="Confirm New Password *"
                    onPasswordChange={(val) => {
                      clearOverride();
                      setError("");
                      setForgotPw(val);
                    }}
                    onConfirmChange={(val) => {
                      clearOverride();
                      setError("");
                      setForgotConfirmPw(val);
                    }}
                    onFocusPassword={() => setFocusedField("password")}
                    onFocusConfirm={() => setFocusedField("confirmPassword")}
                    onBlurField={() => setFocusedField("none")}
                  />

                  <button
                    disabled={loading}
                    type="submit"
                    className="w-full py-3.5 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white font-bold text-sm border-b-2 border-[#C8431A] transition disabled:opacity-50 cursor-pointer"
                  >
                    {loading ? "Saving New Password..." : "Reset Password & Back to Login →"}
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
