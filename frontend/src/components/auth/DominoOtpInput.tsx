import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Eye, EyeOff, KeyRound, MailCheck, RotateCcw } from "lucide-react";

type Phase = "idle" | "checking" | "wrong" | "merging" | "stamping" | "stamped";

const OTP_LENGTH = 6;

interface Props {
  recipientEmail: string;
  senderEmail?: string;
  deliveryMode?: "smtp_email" | "local_office_dispatch";
  disabled?: boolean;
  localHintCode?: string;
  onVerify: (code: string) => Promise<boolean>;
  onWrongCode?: () => void;
  onValidCode?: () => void;
  onSuccess: () => void;
  onResend?: () => Promise<void> | void;
}

export function DominoOtpInput({
  recipientEmail,
  senderEmail,
  deliveryMode,
  disabled = false,
  localHintCode,
  onVerify,
  onWrongCode,
  onValidCode,
  onSuccess,
  onResend,
}: Props) {
  const [code, setCode] = useState("");
  const [brokenDigits, setBrokenDigits] = useState<string[]>([]);
  const [phase, setPhase] = useState<Phase>("idle");
  const [focused, setFocused] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [showHint, setShowHint] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const verifyingRef = useRef(false);

  // Reset input neatly whenever a fresh OTP session arrives
  useEffect(() => {
    setCode("");
    setBrokenDigits([]);
    setPhase("idle");
    setErrorMsg("");
    verifyingRef.current = false;
    setTimeout(() => inputRef.current?.focus(), 60);
  }, [localHintCode, recipientEmail]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [cooldown]);

  const isMerged = phase === "merging" || phase === "stamping" || phase === "stamped";
  const isWrong = phase === "wrong";
  const isGreen = phase === "merging" || phase === "stamping" || phase === "stamped";

  async function triggerVerify(submittedCode: string) {
    if (verifyingRef.current || disabled || phase === "stamped" || phase === "stamping") return;
    if (submittedCode.length !== OTP_LENGTH) {
      setErrorMsg(`Please enter all ${OTP_LENGTH} digits.`);
      inputRef.current?.focus();
      return;
    }

    verifyingRef.current = true;
    setErrorMsg("");
    setPhase("checking");

    let valid = false;
    try {
      valid = await onVerify(submittedCode);
    } catch {
      valid = false;
    }

    if (valid) {
      onValidCode?.();
      setPhase("merging");
      setTimeout(() => setPhase("stamping"), 250);
      setTimeout(() => setPhase("stamped"), 560);
      setTimeout(() => {
        onSuccess();
      }, 1150);
    } else {
      onWrongCode?.();
      setBrokenDigits(submittedCode.split(""));
      setPhase("wrong");
      setTimeout(() => {
        setCode("");
        setBrokenDigits([]);
        setPhase("idle");
        setErrorMsg("Wrong code. The dominoes broke—try again.");
        verifyingRef.current = false;
        inputRef.current?.focus();
      }, 1100);
    }
  }

  function handleChange(raw: string) {
    if (phase === "checking" || isGreen) return;
    // Allow typing immediately even if recovering from a domino topple
    if (phase === "wrong") {
      setPhase("idle");
      setBrokenDigits([]);
      verifyingRef.current = false;
    }
    const digitsOnly = raw.replace(/\D/g, "").slice(0, OTP_LENGTH);
    setCode(digitsOnly);
    setErrorMsg("");
    if (digitsOnly.length === OTP_LENGTH) {
      triggerVerify(digitsOnly);
    }
  }

  async function handleResend() {
    if (!onResend || cooldown > 0 || phase === "checking" || isGreen) return;
    setCooldown(15);
    setErrorMsg("");
    setCode("");
    await onResend();
    inputRef.current?.focus();
  }

  const activeIdx = Math.min(code.length, OTP_LENGTH - 1);
  const displayedDigits = isWrong ? brokenDigits : code.split("");

  return (
    <motion.div
      animate={{
        rotate: isWrong ? [0, 1.8, 0.8, 0] : 0,
      }}
      transition={{ duration: 0.45, ease: "easeOut" }}
      className="space-y-4"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-bold text-[#1C1635] flex items-center gap-1.5">
            <KeyRound className="w-3.5 h-3.5 text-[#5B3FD9]" />
            Verification Code sent to{" "}
            <span className="text-[#5B3FD9] truncate max-w-[200px] inline-block align-bottom">
              {recipientEmail}
            </span>
          </div>
          <p className="text-[11px] text-[#5B4F82] mt-0.5">
            Enter the 6-digit code. Wrong digits topple the dominoes!
          </p>
        </div>
      </div>

      {/* Domino Tiles Stage + Real Accessible Numeric Input Overlay */}
      <motion.div
        onClick={() => inputRef.current?.focus()}
        animate={{
          y: phase === "stamping" ? [-6, 46, 0] : 0,
          rotate: phase === "stamping" ? [-2.5, -3.5, 0] : 0,
          scale: phase === "stamping" ? [1.02, 0.96, 1] : 1,
        }}
        transition={{
          duration: phase === "stamping" ? 0.34 : 0.25,
          times: phase === "stamping" ? [0, 0.58, 1] : undefined,
          ease: "easeOut",
        }}
        className="relative flex justify-center py-2 cursor-text select-none"
      >
        {/* Accessible overlay input captures typing, paste, backspace, and autofill cleanly */}
        <input
          ref={inputRef}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          aria-label="6-digit verification code"
          value={code}
          onChange={(e) => handleChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          disabled={disabled || isGreen}
          className="absolute inset-0 w-full h-full opacity-0 z-20 cursor-text"
        />

        <motion.div
          animate={{
            gap: isMerged ? "0px" : "10px",
          }}
          transition={{ type: "spring", stiffness: 420, damping: 28 }}
          className={`relative z-10 flex items-center justify-center ${
            isGreen ? "shadow-lg shadow-emerald-500/20 rounded-2xl" : ""
          }`}
        >
          {Array.from({ length: OTP_LENGTH }).map((_, idx) => {
            const char = displayedDigits[idx] || "";
            const isActive = focused && !isWrong && !isGreen && activeIdx === idx;
            const isFirst = idx === 0;
            const isLast = idx === OTP_LENGTH - 1;
            const dominoDelay = idx * 0.055;

            const borderRadius = isMerged
              ? `${isFirst ? "14px" : "0px"} ${isLast ? "14px" : "0px"} ${isLast ? "14px" : "0px"} ${isFirst ? "14px" : "0px"}`
              : "14px";

            return (
              <motion.div
                key={idx}
                initial={false}
                animate={
                  isWrong
                    ? {
                        rotate: isLast ? 56 : 42 + (idx % 2) * 5,
                        x: idx * 4 + (isLast ? 8 : 0),
                        y: 6,
                      }
                    : {
                        rotate: 0,
                        x: 0,
                        y: 0,
                      }
                }
                transition={
                  isWrong
                    ? {
                        type: "spring",
                        stiffness: 340,
                        damping: 16,
                        delay: dominoDelay,
                      }
                    : {
                        type: "spring",
                        stiffness: 280,
                        damping: 22,
                        delay: (OTP_LENGTH - idx) * 0.02,
                      }
                }
                style={{
                  transformOrigin: "80% 92%",
                  borderRadius,
                }}
                className={`relative flex items-center justify-center font-extrabold transition-colors duration-200 w-11 h-16 text-xl sm:w-12 sm:h-[68px] ${
                  isWrong
                    ? "bg-red-50 border-2 border-red-500 text-red-600 shadow-sm"
                    : isGreen
                      ? "bg-emerald-50 border-2 border-emerald-500 text-emerald-700"
                      : isActive
                        ? "bg-white border-2 border-[#5B3FD9] ring-4 ring-[#5B3FD9]/20 text-[#1C1635] shadow-md"
                        : char
                          ? "bg-[#FAF8FF] border-2 border-[#9B85F5] border-b-4 text-[#1C1635] shadow-sm"
                          : "bg-[#FAF8F5] border border-[#DDD3FF] border-b-4 text-[#1C1635]"
                }`}
              >
                {/* Impact sparks when domino strikes */}
                <AnimatePresence>
                  {isWrong && (
                    <motion.span
                      key={`spark-${idx}`}
                      initial={{ opacity: 0, y: 0, scale: 0.4 }}
                      animate={{ opacity: [0, 1, 0], y: -16, scale: [0.5, 1.25, 0.3] }}
                      transition={{ duration: 0.36, delay: dominoDelay }}
                      className="pointer-events-none absolute -top-2 flex gap-1"
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
                      <span className="w-1 h-1 rounded-full bg-amber-400" />
                    </motion.span>
                  )}
                </AnimatePresence>

                {/* Digit or breaking tumbling digit */}
                {char ? (
                  <motion.span
                    key={isWrong ? `broke-${idx}` : `char-${idx}-${char}`}
                    initial={isWrong ? { y: 0, rotate: 0, opacity: 1 } : { scale: 0.7, opacity: 0 }}
                    animate={
                      isWrong
                        ? {
                            y: [-8, 34],
                            rotate: [0, idx % 2 === 0 ? -42 : 48],
                            x: [0, idx % 2 === 0 ? -6 : 8],
                            opacity: [1, 1, 0],
                            scale: [1.08, 0.72],
                          }
                        : { scale: 1, opacity: 1 }
                    }
                    transition={
                      isWrong
                        ? { duration: 0.55, delay: dominoDelay + 0.04, ease: "easeIn" }
                        : { duration: 0.14 }
                    }
                  >
                    {char}
                  </motion.span>
                ) : isActive ? (
                  <motion.span
                    animate={{ opacity: [1, 0, 1] }}
                    transition={{ repeat: Infinity, duration: 1 }}
                    className="w-0.5 h-7 rounded-full bg-[#5B3FD9]"
                  />
                ) : (
                  <span className="w-1.5 h-1.5 rounded-full bg-[#D5CBEF]" />
                )}
              </motion.div>
            );
          })}
        </motion.div>
      </motion.div>

      {/* Error Message */}
      {errorMsg && (
        <motion.div
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-center text-xs font-bold text-red-600"
        >
          {errorMsg}
        </motion.div>
      )}

      {/* Verify Button + Stamp Target */}
      <div className="relative">
        <motion.button
          type="button"
          disabled={disabled || phase === "checking" || isGreen}
          onClick={() => triggerVerify(code)}
          animate={
            phase === "stamped"
              ? { scale: [1, 1.04, 1] }
              : phase === "checking"
                ? { scale: 0.99 }
                : { scale: 1 }
          }
          className={`relative w-full py-3 rounded-xl font-bold text-sm transition flex items-center justify-center gap-2 cursor-pointer overflow-visible ${
            phase === "stamped"
              ? "bg-emerald-500 text-white shadow-lg shadow-emerald-500/30 border-b-2 border-emerald-700"
              : isGreen
                ? "bg-emerald-400 text-white"
                : phase === "checking"
                  ? "bg-amber-400 text-[#1C1635] border-b-2 border-amber-600"
                  : "bg-[#FF6B3D] hover:bg-[#EA582B] text-white border-b-2 border-[#C8431A]"
          }`}
        >
          {phase === "stamped" ? (
            <motion.span
              initial={{ scale: 1.5, rotate: -10, opacity: 0 }}
              animate={{ scale: 1, rotate: -2.5, opacity: 1 }}
              transition={{ type: "spring", stiffness: 500, damping: 18 }}
              className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-md border-2 border-[#064E3B] bg-[#065F46]/25 text-white tracking-wider uppercase text-xs font-black"
            >
              <Check className="w-4 h-4 stroke-[3]" /> VERIFIED
            </motion.span>
          ) : phase === "checking" ? (
            "Checking Domino Code..."
          ) : isGreen ? (
            "Locking In..."
          ) : (
            "Verify 6-Digit Code →"
          )}
        </motion.button>

        {/* Emerald celebratory spark dots on stamp */}
        <AnimatePresence>
          {phase === "stamped" && (
            <motion.div
              initial={{ opacity: 1 }}
              animate={{ opacity: 0 }}
              transition={{ duration: 0.7 }}
              className="pointer-events-none absolute inset-0 flex items-center justify-between px-4"
            >
              <motion.span
                initial={{ x: 0, y: 0, scale: 1 }}
                animate={{ x: -16, y: -14, scale: 0 }}
                className="w-2.5 h-2.5 rounded-full bg-emerald-400"
              />
              <motion.span
                initial={{ x: 0, y: 0, scale: 1 }}
                animate={{ x: 16, y: -14, scale: 0 }}
                className="w-2.5 h-2.5 rounded-full bg-emerald-300"
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Footer: Offline Air-Gap Local Hint & Resend */}
      {!isGreen && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
          {deliveryMode === "smtp_email" ? (
            <span className="inline-flex items-center gap-1.5 text-[#047857] font-semibold">
              <MailCheck className="w-3.5 h-3.5 shrink-0" />
              Sent{senderEmail ? ` from ${senderEmail}` : ""} — check Inbox or Spam
            </span>
          ) : localHintCode ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowHint((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FFF6EB] border border-[#FED7AA] text-[#9A3412] font-semibold cursor-pointer hover:bg-[#FFEDD5]"
              >
                {showHint ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                {showHint ? `Local Code: ${localHintCode}` : "Local Air-Gap Code Hint"}
              </button>
              {showHint && (
                <button
                  type="button"
                  onClick={() => handleChange(localHintCode)}
                  className="px-2 py-1 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] text-[#047857] font-bold cursor-pointer hover:bg-[#D1FAE5]"
                >
                  Auto-fill
                </button>
              )}
            </div>
          ) : (
            <span className="text-[#6B618F]">Check your email inbox (and Spam folder)</span>
          )}

          {onResend && (
            <button
              type="button"
              onClick={handleResend}
              disabled={cooldown > 0}
              className="inline-flex items-center gap-1 font-semibold text-[#5B3FD9] hover:underline disabled:opacity-50 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              {cooldown > 0 ? `Resend in ${cooldown}s` : "New Code"}
            </button>
          )}
        </div>
      )}
    </motion.div>
  );
}
