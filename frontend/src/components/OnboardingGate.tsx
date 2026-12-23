import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
} from "lucide-react";
import { apiFetch, setToken } from "../api";
import { usePortalTheme, SunRayBurstOverlay } from "../hooks/usePortalTheme";
import { DominoOtpInput } from "./auth/DominoOtpInput";
import { DotGlowField } from "./auth/DotGlowField";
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
  const queryWorkspace =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("workspace") || ""
      : "";
  const queryMode =
    typeof window !== "undefined" &&
    (new URLSearchParams(window.location.search).get("mode") === "register" || Boolean(queryWorkspace))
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
  const { isDark, sunBurst, themeBtnRef, toggleThemeWithSunRays } = usePortalTheme();

  // Deterministic subtle LAN cluster tile weights behind our Jelly showcase
  const lanNodeTiles = useMemo(
    () =>
      Array.from({ length: 84 }, (_, idx) => {
        const hash = ((idx * 37 + 13) * 17) % 100;
        if (hash > 84) return 3;
        if (hash > 66) return 2;
        if (hash > 46) return 1;
        return 0;
      }),
    []
  );

  const [mode, setMode] = useState<"login" | "register" | "forgot">(initialMode);
  const [registerKind, setRegisterKind] = useState<"founder" | "join">(
    queryWorkspace ? "join" : "founder"
  );
  const [bannerNotice, setBannerNotice] = useState(notice || "");
  const [registerStep, setRegisterStep] = useState<"form" | "otp" | "pending_done">("form");
  const [forgotStep, setForgotStep] = useState<"email" | "otp" | "reset">("email");
  const [focusedField, setFocusedField] = useState<FocusedField>("none");

  function authPathFor(
    m: "login" | "register" | "forgot",
    rStep: "form" | "otp" | "pending_done",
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
    nextRegStep: "form" | "otp" | "pending_done",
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
        | { mode: "login" | "register" | "forgot"; registerStep: "form" | "otp" | "pending_done"; forgotStep: "email" | "otp" | "reset" }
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

  // Join existing workspace state (Employee request -> OTP -> Owner Approval)
  const [joinWsCode, setJoinWsCode] = useState(queryWorkspace);
  const [joinWsInfo, setJoinWsInfo] = useState<{
    org_name: string;
    departments: Array<{ id: string; name: string }>;
    locked_role: string | null;
    locked_email: string | null;
  } | null>(null);
  const [joinRole, setJoinRole] = useState<"Department_Operator" | "Agent_Builder">("Department_Operator");
  const [joinDeptId, setJoinDeptId] = useState("");
  const [joinNote, setJoinNote] = useState("");
  const [joinDoneMessage, setJoinDoneMessage] = useState("");

  async function lookupJoinWorkspace(raw: string) {
    const code = raw.trim();
    if (!code) {
      setJoinWsInfo(null);
      return null;
    }
    try {
      const res = await apiFetch<any>("/api/auth/lookup-workspace", {
        method: "POST",
        body: JSON.stringify({ code }),
      });
      setJoinWsInfo(res);
      if (res.departments?.length > 0 && !joinDeptId) {
        setJoinDeptId(res.departments[0].id);
      }
      if (res.locked_email) {
        setForm((p) => ({ ...p, email: res.locked_email }));
      }
      return res;
    } catch (err: any) {
      setJoinWsInfo(null);
      setError(err?.message || "Workspace or Invite Code not recognized");
      return null;
    }
  }

  useEffect(() => {
    if (queryWorkspace) {
      lookupJoinWorkspace(queryWorkspace);
    }
  }, []);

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
      if (err?.code === "PENDING_APPROVAL") {
        setOverrideMood("fair");
        setOverrideSpeech("Email verified! Waiting for your Owner on /owner.");
        setBannerNotice(err.message);
      } else {
        setOverrideMood("angry");
        setOverrideSpeech(
          err?.code === "REQUEST_REJECTED" ? "Your access request was declined." : "Nope! Wrong email or password!"
        );
        setError(err?.message || "Invalid email or password");
      }
      setReactionKey((k) => k + 1);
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

    if (registerKind === "join") {
      const ws = joinWsInfo || (await lookupJoinWorkspace(joinWsCode));
      if (!ws) return;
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
      if (registerKind === "join") {
        const res = await apiFetch<{ message: string; approval_status: string }>(
          "/api/auth/request-access",
          {
            method: "POST",
            body: JSON.stringify({
              full_name: form.full_name,
              email: form.email,
              password: form.password,
              phone: form.phone,
              job_title: form.job_title,
              workspace_or_invite_code: joinWsCode.trim(),
              requested_role: joinRole,
              department_id: joinDeptId || null,
              request_note: joinNote,
              otp_challenge_id: otpSession.challenge_id,
            }),
          }
        );
        setJoinDoneMessage(res.message);
        setOverrideMood("happy");
        setOverrideSpeech(
          res.approval_status === "approved"
            ? "Invite accepted! Sign in to open your workspace!"
            : "Verified! Your Owner will approve you on /owner."
        );
        setRegisterStep("pending_done");
        setLoading(false);
        return;
      }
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

  const editorialHeading =
    mode === "register"
      ? { title: "Create your space.", muted: "Own every agent.", sub: "Set up your private office workspace, then complete the 6-digit Domino OTP." }
      : mode === "forgot"
        ? { title: "Reset access.", muted: "Back in seconds.", sub: "Verify your registered email via Domino OTP to set a fresh password." }
        : { title: "Welcome back.", muted: "Run it locally.", sub: "Sign in with your Gmail or work email to open your private AI studio." };

  return (
    <div
      className={`relative h-[100dvh] overflow-hidden transition-colors duration-300 flex flex-col lg:grid lg:grid-cols-[1.06fr_1fr] ${
        isDark ? "bg-[#09090b] text-[#f4f4f6]" : "bg-[#f9f8fb] text-[#18141f]"
      }`}
    >
      {/* Interactive Cursor-Reactive Dot Matrix across full backdrop */}
      <DotGlowField isDark={isDark} accentHex={theme.jellyHex} gap={22} radius={175} />
      <SunRayBurstOverlay sunBurst={sunBurst} />

      {/* Top-Right Corner Light/Dark Mode Toggle */}
      <button
        ref={themeBtnRef}
        type="button"
        onClick={toggleThemeWithSunRays}
        aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
        title={isDark ? "Switch to light mode" : "Switch to dark mode"}
        className={`absolute top-5 right-5 sm:top-6 sm:right-6 lg:top-5 lg:right-5 z-40 w-9 h-9 sm:w-10 sm:h-10 rounded-full border flex items-center justify-center transition-all duration-300 hover:rotate-[28deg] cursor-pointer ${
          isDark
            ? "bg-[#141418] border-[#282832] text-[#f4f4f6] hover:border-[#3e3e4c]"
            : "bg-white border-[#e3dafb] text-[#5521b5] shadow-sm hover:shadow-md"
        }`}
      >
        {isDark ? <Sun className="w-4 h-4 text-[#FCD34D]" /> : <Moon className="w-4 h-4" />}
      </button>

      {/* LEFT PANEL: Unified Inset Framed Showcase Featuring Playful 3D Jelly */}
      <aside
        className={`relative z-10 m-2 sm:m-3 lg:m-3.5 rounded-[22px] sm:rounded-[24px] border overflow-hidden flex flex-col justify-between shrink-0 min-h-0 p-3 sm:p-5 lg:p-6 xl:p-8 transition-colors duration-300 ${
          isDark
            ? "bg-[#0e0e12]/95 border-[#22222b] shadow-2xl"
            : "bg-white/85 backdrop-blur-md border-[#e3dafb] shadow-lg"
        }`}
      >
        {/* Subtle localized mood ambient spotlight inside framed showcase */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 transition-opacity duration-500"
          style={{
            background: isDark
              ? `radial-gradient(640px 440px at 20% 0%, ${theme.jellyHex}1c, transparent 62%)`
              : `radial-gradient(640px 440px at 20% 0%, ${theme.bgGlowHex}48, transparent 65%)`,
          }}
        />

        {/* Tilted Subtle LAN Worker Mesh Grid Pattern */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-[-8%] top-[28%] bottom-[16%] -rotate-[7deg] grid grid-cols-12 gap-1.5 opacity-45"
        >
          {lanNodeTiles.map((level, idx) => {
            const bg =
              level === 0
                ? isDark
                  ? "rgba(255,255,255,0.03)"
                  : "rgba(24,20,31,0.035)"
                : level === 1
                  ? `${theme.jellyHex}${isDark ? "22" : "1c"}`
                  : level === 2
                    ? `${theme.jellyHex}${isDark ? "3a" : "2c"}`
                    : `${theme.jellyHex}${isDark ? "56" : "42"}`;
            return (
              <div
                key={idx}
                className="aspect-square rounded-[5px] transition-colors duration-500"
                style={{ backgroundColor: bg }}
              />
            );
          })}
        </div>

        {/* Top Brand + Headline */}
        <div className="relative z-10 space-y-2 lg:space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pr-12 lg:pr-0">
            <div className="inline-flex items-center gap-2">
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-[#7C3AED] text-white flex items-center justify-center shadow-sm font-black text-xs relative">
                <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#FF6B3D] ring-2 ring-white/80" />
              </div>
              <span className="text-sm sm:text-base font-extrabold tracking-tight">AgentsAtMe</span>
            </div>
            <span
              className={`text-[11px] font-bold px-2.5 py-0.5 sm:py-1 rounded-full border ${
                isDark
                  ? "bg-[#17171d] border-[#282834] text-[#c4b5fd]"
                  : "bg-[#f3eeff] border-[#e3dafb] text-[#5521b5]"
              }`}
            >
              Private LAN Studio
            </span>
          </div>

          <div className="lg:pt-1">
            <h2 className="text-xl sm:text-2xl lg:text-[30px] xl:text-[36px] font-extrabold tracking-tight leading-[1.12]">
              <span className="block sm:whitespace-nowrap">Every agent you build,</span>
              <span className={`block ${isDark ? "text-[#9d9da8]" : "text-[#5b556b]"}`}>
                <span className="relative inline-block">
                  stays inside.
                  <span
                    className="block h-[3px] w-full rounded-full mt-1 transition-colors duration-500"
                    style={{ backgroundColor: theme.jellyHex }}
                  />
                </span>
              </span>
            </h2>
          </div>
        </div>

        {/* Centerpiece Interactive 3D Jelly Character */}
        <div className="relative z-10 my-1 lg:my-2 flex flex-col items-center justify-center">
          <div
            className="relative w-full max-w-[260px] sm:max-w-[300px] rounded-[28px] flex flex-col items-center justify-center p-1 sm:p-2 transition-all duration-500"
            style={{
              background: isDark
                ? `radial-gradient(circle at 50% 50%, ${theme.jellyHex}28 0%, transparent 68%)`
                : `radial-gradient(circle at 50% 50%, ${theme.bgGlowHex}78 0%, transparent 70%)`,
            }}
          >
            <LoginJellyCharacter
              compact
              mood={activeMood}
              moodColor={theme.jellyHex}
              reactionKey={reactionKey}
              onPoke={() => {
                setReactionKey((k) => k + 1);
              }}
            />

            <motion.div
              key={activeSpeech}
              initial={{ opacity: 0, y: 5, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.2 }}
              style={
                isDark
                  ? { borderColor: `${theme.jellyHex}55` }
                  : {
                      backgroundColor: theme.badgeBgHex,
                      color: theme.badgeTextHex,
                      borderColor: theme.cardBorderHex,
                    }
              }
              className={`px-3 py-1 sm:px-3.5 sm:py-1.5 rounded-2xl border text-[11px] sm:text-xs font-bold shadow-sm max-w-[290px] text-center inline-flex items-center gap-2 ${
                isDark ? "bg-[#16161d]/95 text-[#f4f4f6]" : ""
              }`}
            >
              <span
                className="w-2 h-2 rounded-full shrink-0 transition-colors duration-300"
                style={{ backgroundColor: theme.jellyHex }}
              />
              <span>{activeSpeech}</span>
            </motion.div>
          </div>
        </div>

        {/* Bottom Feature Stack & Sovereign Footer */}
        <div className="relative z-10 hidden lg:block space-y-2.5">
          <div className="space-y-1.5">
            {[
              "Private PDFs, DOCX & verified DuckDB spreadsheets per agent",
              "Idle office laptops pool compute cleanly over your local LAN",
              "Dedicated IT review portal & approval gates before rollout",
            ].map((item, idx) => (
              <div
                key={item}
                style={{ animationDelay: `${idx * 3}s` }}
                className={`login-feature-item flex items-center gap-2.5 text-[13px] font-medium ${
                  isDark ? "text-[#d4d4dc]" : "text-[#463B70]"
                }`}
              >
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border ${
                    isDark
                      ? "bg-white/5 border-white/15 text-[#c4b5fd]"
                      : "bg-[#f3eeff] border-[#e3dafb] text-[#7c3aed]"
                  }`}
                >
                  <Check className="w-3 h-3" />
                </span>
                <span>{item}</span>
              </div>
            ))}
          </div>

          <div
            className={`pt-3 border-t flex items-center gap-2 text-xs font-medium ${
              isDark ? "border-white/10 text-[#9494a0]" : "border-[#e7e3ef] text-[#5b556b]"
            }`}
          >
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span>Zero cloud token leakage • Customers own every agent</span>
          </div>
        </div>
      </aside>

      {/* RIGHT PANEL: Centered Editorial Heading + Interactive Auth Card */}
      <main className="relative z-10 flex-1 min-h-0 flex flex-col items-center px-4 py-2 sm:px-6 lg:px-10 lg:py-4 overflow-y-auto">
        <div
          className={`w-full my-auto mx-auto transition-all duration-300 space-y-3 sm:space-y-4 ${
            mode === "register" ? "max-w-[500px]" : "max-w-[420px]"
          }`}
        >
          {/* Editorial Heading */}
          <div className="space-y-1">
            <h1 className="text-2xl sm:text-[32px] xl:text-[36px] font-extrabold tracking-tight leading-[1.06]">
              {editorialHeading.title}{" "}
              <span className={isDark ? "text-[#8e8e9b]" : "text-[#6b618f]"}>
                {editorialHeading.muted}
              </span>
            </h1>
            <p className={`text-xs ${isDark ? "text-[#a1a1ad]" : "text-[#5b556b]"}`}>
              {editorialHeading.sub}
            </p>
          </div>

          {/* Sleek Auth Card */}
          <div
            className={`rounded-[22px] p-4 sm:p-6 border shadow-xl transition-colors duration-300 ${
              isDark
                ? "bg-[#121216]/95 border-[#252530] backdrop-blur-md"
                : "bg-white/95 border-[#e3dafb] backdrop-blur-md"
            }`}
          >
          {/* Mode Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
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
                {registerStep === "form"
                  ? registerKind === "join"
                    ? "Step 1 of 2 • Request Access"
                    : "Step 1 of 2 • Workspace"
                  : registerStep === "otp"
                    ? "Step 2 of 2 • Domino OTP"
                    : "Verified & Queued"}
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
            <form onSubmit={handleLoginSubmit} className="space-y-3 sm:space-y-4">
              <div>
                <label className="block text-xs font-bold text-[#463B70] mb-1">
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
                  className="w-full px-3.5 py-2.5 sm:px-4 sm:py-3 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9] focus:bg-white transition"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#463B70] mb-1">Password</label>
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
                    className="w-full px-3.5 py-2.5 pr-11 sm:px-4 sm:py-3 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9] focus:bg-white transition"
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
                className="w-full py-3 sm:py-3.5 rounded-xl bg-[#FF6B3D] hover:bg-[#EA582B] text-white font-bold text-sm border-b-2 border-[#C8431A] transition disabled:opacity-50 cursor-pointer"
              >
                {loading ? "Checking credentials..." : "Sign In to Workspace →"}
              </button>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs">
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

              <div className="pt-2.5 border-t border-[#E5E0EE] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#7E769B]">
                <span>Role portals:</span>
                <div className="flex flex-wrap items-center gap-3 font-semibold">
                  <a href="/owner" className="text-[#5B3FD9] hover:underline">
                    Owner Console →
                  </a>
                  <a href="/it" className="text-[#5B3FD9] hover:underline">
                    IT Portal →
                  </a>
                  <a href="/admin" className="text-[#FF6B3D] hover:underline">
                    Admin Portal →
                  </a>
                </div>
              </div>
            </form>
          )}

          {/* MODE 2A: REGISTER DETAILS + STRENGTH + CONFIRM MATCH */}
          {mode === "register" && registerStep === "form" && (
            <form onSubmit={handleRegisterStepSubmit} className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg sm:text-xl font-extrabold text-[#1C1635]">
                    {registerKind === "join" ? "Request workspace access" : "Create your private workspace"}
                  </h2>
                  <p className="text-xs text-[#5B4F82]">
                    {registerKind === "join"
                      ? "Verify Email OTP first, then your Owner approves you on /owner."
                      : "Next, you’ll verify your email with our interactive Domino OTP challenge."}
                  </p>
                </div>
                <div className="flex gap-1 bg-[#EFEAFF] p-1 rounded-xl border border-[#DDD3FF] text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => {
                      setRegisterKind("founder");
                      setError("");
                    }}
                    className={`px-2.5 py-1 rounded-lg cursor-pointer transition ${
                      registerKind === "founder" ? "bg-[#5B3FD9] text-white" : "text-[#463B70]"
                    }`}
                  >
                    New Company
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRegisterKind("join");
                      setError("");
                    }}
                    className={`px-2.5 py-1 rounded-lg cursor-pointer transition ${
                      registerKind === "join" ? "bg-[#5B3FD9] text-white" : "text-[#463B70]"
                    }`}
                  >
                    Join Workspace
                  </button>
                </div>
              </div>

              {registerKind === "join" && (
                <div className="p-3 rounded-2xl bg-[#FAF8F5] border border-[#DDD3FF] space-y-2 text-xs">
                  <label className="block font-bold text-[#463B70]">
                    Workspace Join Code or Owner Invite Code *
                  </label>
                  <div className="flex gap-2">
                    <input
                      required
                      value={joinWsCode}
                      onChange={(e) => {
                        setJoinWsCode(e.target.value);
                        setJoinWsInfo(null);
                      }}
                      placeholder="AM-XXXXXX or INV-XXXX-XXXX"
                      className="flex-1 px-3 py-2 rounded-xl bg-white border border-[#DDD3FF] font-mono text-sm text-[#1C1635]"
                    />
                    <button
                      type="button"
                      onClick={() => lookupJoinWorkspace(joinWsCode)}
                      className="px-3 py-2 rounded-xl bg-[#EFEAFF] hover:bg-[#E4DCFF] text-[#4A30B8] font-bold cursor-pointer"
                    >
                      Verify
                    </button>
                  </div>
                  {joinWsInfo && (
                    <div className="text-[11px] font-semibold text-emerald-700">
                      Workspace: <strong>{joinWsInfo.org_name}</strong>{" "}
                      {joinWsInfo.locked_role ? `• Role locked: ${joinWsInfo.locked_role}` : ""}
                    </div>
                  )}
                </div>
              )}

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
                    disabled={registerKind === "join" && Boolean(joinWsInfo?.locked_email)}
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

                {registerKind === "founder" ? (
                  <>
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
                  </>
                ) : (
                  <>
                    <div>
                      <label className="block text-xs font-bold text-[#463B70] mb-1">Requested Role</label>
                      <select
                        value={joinRole}
                        onChange={(e) => setJoinRole(e.target.value as any)}
                        className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635]"
                      >
                        <option value="Department_Operator">Staff Operator (/)</option>
                        <option value="Agent_Builder">Agent Creator (/)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-[#463B70] mb-1">Department</label>
                      <select
                        value={joinDeptId}
                        onChange={(e) => setJoinDeptId(e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635]"
                      >
                        {(joinWsInfo?.departments || []).map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                        {!joinWsInfo && <option value="">Default Department</option>}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-bold text-[#463B70] mb-1">
                        Note for Organization Owner (optional)
                      </label>
                      <input
                        value={joinNote}
                        onChange={(e) => setJoinNote(e.target.value)}
                        placeholder="e.g. Finance operations analyst"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635]"
                      />
                    </div>
                  </>
                )}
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

          {mode === "register" && registerStep === "pending_done" && (
            <div className="p-5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 space-y-3 text-xs">
              <div className="font-extrabold text-sm">Email Verified & Submitted</div>
              <p className="leading-relaxed">{joinDoneMessage}</p>
              <button
                type="button"
                onClick={() => {
                  setLoginEmail(form.email);
                  switchMode("login");
                }}
                className="px-4 py-2 rounded-xl bg-[#5B3FD9] text-white font-bold cursor-pointer"
              >
                Go to Sign In
              </button>
            </div>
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

          <p className={`hidden sm:block text-center text-[11px] leading-relaxed ${isDark ? "text-[#7c7c88]" : "text-[#767089]"}`}>
            Your uploaded PDFs and Excel sheets stay strictly on your private office LAN.
          </p>
        </div>
      </main>
    </div>
  );
}
