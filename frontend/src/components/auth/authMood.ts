export type JellyMood = "neutral" | "smiling" | "sad" | "fair" | "happy" | "angry";

export interface MoodTheme {
  mood: JellyMood;
  bgHex: string;
  bgGlowHex: string;
  jellyHex: string;
  cardBorderHex: string;
  badgeBgHex: string;
  badgeTextHex: string;
  speech: string;
}

export const MOOD_THEMES: Record<JellyMood, MoodTheme> = {
  neutral: {
    mood: "neutral",
    bgHex: "#EFEAFF",
    bgGlowHex: "#DCD1FF",
    jellyHex: "#7C3AED",
    cardBorderHex: "#D6C9FF",
    badgeBgHex: "#EDE7FF",
    badgeTextHex: "#4C2BB5",
    speech: "Hey! Move your mouse—I’m keeping an eye out.",
  },
  smiling: {
    mood: "smiling",
    bgHex: "#FFE8D6",
    bgGlowHex: "#FFCEA8",
    jellyHex: "#FF6B3D",
    cardBorderHex: "#FFC39B",
    badgeBgHex: "#FFF1E6",
    badgeTextHex: "#B83B12",
    speech: "Ooh, nice to meet you! Keep typing!",
  },
  sad: {
    mood: "sad",
    bgHex: "#DCEBFF",
    bgGlowHex: "#BAD6FF",
    jellyHex: "#3B82F6",
    cardBorderHex: "#B0CDFB",
    badgeBgHex: "#EAF2FF",
    badgeTextHex: "#1D4ED8",
    speech: "Aw… that password looks a little weak.",
  },
  fair: {
    mood: "fair",
    bgHex: "#FEF3C7",
    bgGlowHex: "#FDE076",
    jellyHex: "#F59E0B",
    cardBorderHex: "#FCD34D",
    badgeBgHex: "#FFF9DB",
    badgeTextHex: "#B45309",
    speech: "Getting better! Mix CAPS, digits & a symbol.",
  },
  happy: {
    mood: "happy",
    bgHex: "#D1FAE5",
    bgGlowHex: "#9BF0C8",
    jellyHex: "#10B981",
    cardBorderHex: "#6EE7B7",
    badgeBgHex: "#E8FDF3",
    badgeTextHex: "#047857",
    speech: "Woohoo! Super clean, safe, and verified!",
  },
  angry: {
    mood: "angry",
    bgHex: "#FFE0E4",
    bgGlowHex: "#FFB3BE",
    jellyHex: "#EF4444",
    cardBorderHex: "#FCA5A5",
    badgeBgHex: "#FFEBEF",
    badgeTextHex: "#B91C1C",
    speech: "Hey!! Something doesn’t look right here!",
  },
};

export interface PasswordStrengthInfo {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  hint: string;
  mood: JellyMood;
  barColor: string;
}

const TRIVIAL_PATTERNS = [
  "1234",
  "12345",
  "123456",
  "1234567",
  "12345678",
  "password",
  "pass1234",
  "qwerty",
  "abcdef",
  "admin",
  "letmein",
];

export function evaluatePasswordStrength(pw: string): PasswordStrengthInfo {
  if (!pw) {
    return {
      score: 0,
      label: "Empty",
      hint: "Use 8+ chars with upper/lower, number & symbol",
      mood: "neutral",
      barColor: "#CBD5E1",
    };
  }

  const lower = pw.toLowerCase();
  const isRepeated = /^(.)\1{2,}$/.test(pw);
  const isTrivial = TRIVIAL_PATTERNS.some((pat) => lower === pat || (pw.length <= 10 && lower.includes(pat)));
  const isDigitsOnlyShort = /^\d+$/.test(pw) && pw.length < 8;

  if (isRepeated || isTrivial || isDigitsOnlyShort) {
    return {
      score: 1,
      label: "Dangerous",
      hint: "Too easy to guess! Mix real words, symbols & digits.",
      mood: "angry",
      barColor: "#EF4444",
    };
  }

  const hasLower = /[a-z]/.test(pw);
  const hasUpper = /[A-Z]/.test(pw);
  const hasDigit = /\d/.test(pw);
  const hasSymbol = /[^A-Za-z0-9]/.test(pw);
  const variety = [hasLower, hasUpper, hasDigit, hasSymbol].filter(Boolean).length;

  if (pw.length < 8 || variety === 1) {
    return {
      score: 1,
      label: "Weak",
      hint: pw.length < 8 ? `${8 - pw.length} more character(s) needed` : "Add numbers, uppercase & symbols",
      mood: "sad",
      barColor: "#3B82F6",
    };
  }

  if (variety === 2 || (variety === 3 && pw.length < 10)) {
    return {
      score: 2,
      label: "Fair",
      hint: !hasSymbol ? "Add a special symbol (!@#$) to boost strength" : "Add uppercase or extra length",
      mood: "fair",
      barColor: "#F59E0B",
    };
  }

  if (variety >= 3 && pw.length >= 10 && (variety === 4 || pw.length >= 12)) {
    return {
      score: 4,
      label: "Unbreakable",
      hint: "Awesome—strong private workspace password!",
      mood: "happy",
      barColor: "#10B981",
    };
  }

  return {
    score: 3,
    label: "Strong",
    hint: "Great password! Add a symbol or extra chars for max strength.",
    mood: "happy",
    barColor: "#10B981",
  };
}
