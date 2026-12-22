import { useState } from "react";
import { CheckCircle2, Eye, EyeOff } from "lucide-react";
import { evaluatePasswordStrength } from "./authMood";

interface Props {
  password: string;
  confirmPassword: string;
  onPasswordChange: (val: string) => void;
  onConfirmChange: (val: string) => void;
  onFocusPassword?: () => void;
  onFocusConfirm?: () => void;
  onBlurField?: () => void;
  passwordLabel?: string;
  confirmLabel?: string;
}

export function PasswordStrengthFields({
  password,
  confirmPassword,
  onPasswordChange,
  onConfirmChange,
  onFocusPassword,
  onFocusConfirm,
  onBlurField,
  passwordLabel = "Password (min 8) *",
  confirmLabel = "Confirm Password *",
}: Props) {
  const [showPw, setShowPw] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const strength = evaluatePasswordStrength(password);
  const mismatch = confirmPassword.length > 0 && confirmPassword !== password;
  const match = confirmPassword.length > 0 && confirmPassword === password;

  return (
    <>
      <div>
        <div className="flex items-center justify-between mb-1">
          <label className="text-xs font-bold text-[#463B70]">{passwordLabel}</label>
          {password && (
            <span className="text-[11px] font-extrabold" style={{ color: strength.barColor }}>
              {strength.label}
            </span>
          )}
        </div>
        <div className="relative">
          <input
            required
            minLength={8}
            type={showPw ? "text" : "password"}
            value={password}
            onFocus={onFocusPassword}
            onBlur={onBlurField}
            onChange={(e) => onPasswordChange(e.target.value)}
            placeholder="Create a strong password"
            className="w-full px-3.5 py-2.5 pr-10 rounded-xl bg-[#FAF8F5] border border-[#DDD3FF] text-sm text-[#1C1635] focus:outline-none focus:border-[#5B3FD9]"
          />
          <button
            type="button"
            onClick={() => setShowPw((v) => !v)}
            aria-label={showPw ? "Hide password" : "Show password"}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B618F] hover:text-[#1C1635] cursor-pointer"
          >
            {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>
        <div className="grid grid-cols-4 gap-1 mt-1.5">
          {[1, 2, 3, 4].map((seg) => (
            <div
              key={seg}
              className="h-1.5 rounded-full transition-colors duration-300"
              style={{
                backgroundColor:
                  password && strength.score >= seg ? strength.barColor : "#E9E3F8",
              }}
            />
          ))}
        </div>
        {password && (
          <p className="text-[11px] text-[#5F5A75] mt-1">{strength.hint}</p>
        )}
      </div>

      <div>
        <div className="flex items-center justify-between mb-1">
          <label className="text-xs font-bold text-[#463B70]">{confirmLabel}</label>
          {mismatch && (
            <span className="text-[11px] font-extrabold text-red-600">Doesn’t match!</span>
          )}
          {match && (
            <span className="text-[11px] font-extrabold text-emerald-600 inline-flex items-center gap-0.5">
              <CheckCircle2 className="w-3 h-3" /> Matches
            </span>
          )}
        </div>
        <div className="relative">
          <input
            required
            type={showConfirm ? "text" : "password"}
            value={confirmPassword}
            onFocus={onFocusConfirm}
            onBlur={onBlurField}
            onChange={(e) => onConfirmChange(e.target.value)}
            placeholder="Re-enter password"
            className={`w-full px-3.5 py-2.5 pr-10 rounded-xl bg-[#FAF8F5] border text-sm text-[#1C1635] focus:outline-none transition ${
              mismatch
                ? "border-red-400 focus:border-red-500 bg-red-50/40"
                : match
                  ? "border-emerald-400 focus:border-emerald-500"
                  : "border-[#DDD3FF] focus:border-[#5B3FD9]"
            }`}
          />
          <button
            type="button"
            onClick={() => setShowConfirm((v) => !v)}
            aria-label={showConfirm ? "Hide confirm password" : "Show confirm password"}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B618F] hover:text-[#1C1635] cursor-pointer"
          >
            {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </>
  );
}
