export const ROLE_OPTIONS: Array<{ value: string; label: string; hint: string }> = [
  { value: "Org_Admin", label: "Workspace Admins", hint: "Owners & managers" },
  { value: "Agent_Builder", label: "Agent Creators", hint: "Staff who build workflows" },
  { value: "Department_Operator", label: "Team Members", hint: "Everyday staff using agents" },
  { value: "IT_Security_Officer", label: "IT Verifiers", hint: "Security & IT reviewers" },
  { value: "Auditor", label: "Compliance Auditors", hint: "Read-only governance reviewers" },
];

export function formatRoleList(roles?: string[]): string {
  if (!roles || roles.length === 0) return "Everyone in department";
  if (roles.length >= ROLE_OPTIONS.length) return "All team roles";
  const map = Object.fromEntries(ROLE_OPTIONS.map((r) => [r.value, r.label]));
  return roles.map((r) => map[r] || r.replace(/_/g, " ")).join(", ");
}

export function formatShortDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function statusBadgeInfo(status: string, isAvailable = true): {
  label: string;
  classes: string;
} {
  if (!isAvailable) {
    return {
      label: "Paused",
      classes: "bg-amber-50 text-amber-800 border-amber-200",
    };
  }
  if (status === "certified") {
    return {
      label: "IT Approved & Live",
      classes: "bg-emerald-50 text-emerald-700 border-emerald-200",
    };
  }
  if (status === "pending_it_review") {
    return {
      label: "Waiting on IT",
      classes: "bg-[#FFF0EA] text-[#C8461E] border-[#FFD1C2]",
    };
  }
  if (status === "suspended") {
    return {
      label: "Suspended",
      classes: "bg-red-50 text-red-700 border-red-200",
    };
  }
  return {
    label: "Draft / Testing",
    classes: "bg-[#EFEAFF] text-[#4A30B8] border-[#DDD3FF]",
  };
}

export function explainWorkflowStep(nodeType: string, label: string): {
  stepTitle: string;
  plainSummary: string;
  accent: string;
} {
  switch (nodeType) {
    case "trigger_manual":
      return {
        stepTitle: label || "Ask a Question",
        plainSummary: "Runs whenever an authorized teammate types a question in the Playground.",
        accent: "bg-[#FFF0EA] border-[#FFD1C2] text-[#C8461E]",
      };
    case "trigger_folder_watch":
      return {
        stepTitle: label || "Watch Local Folder",
        plainSummary: "Automatically triggers when new files arrive in the watched office folder.",
        accent: "bg-[#FFF0EA] border-[#FFD1C2] text-[#C8461E]",
      };
    case "trigger_cron":
      return {
        stepTitle: label || "Scheduled Run",
        plainSummary: "Runs automatically on a repeating schedule.",
        accent: "bg-[#FFF0EA] border-[#FFD1C2] text-[#C8461E]",
      };
    case "rag_retriever":
      return {
        stepTitle: label || "Read Private Documents",
        plainSummary: "Searches ONLY this agent's uploaded PDFs, Word docs, and text notes with page numbers.",
        accent: "bg-[#EFEAFF] border-[#DDD3FF] text-[#4A30B8]",
      };
    case "duckdb_analyst":
      return {
        stepTitle: label || "Check Private Spreadsheets",
        plainSummary: "Runs exact, zero-guesswork totals and lookups on this agent's CSV / Excel tables.",
        accent: "bg-emerald-50 border-emerald-200 text-emerald-700",
      };
    case "ml_anomaly_predictor":
      return {
        stepTitle: label || "Spot Unusual Numbers",
        plainSummary: "Scans uploaded numbers locally to flag outliers or spikes.",
        accent: "bg-emerald-50 border-emerald-200 text-emerald-700",
      };
    case "llm_reasoner":
      return {
        stepTitle: label || "Write Grounded Answer",
        plainSummary: "Summarizes the evidence using your local AI model—never leaves your office LAN.",
        accent: "bg-[#EFEAFF] border-[#DDD3FF] text-[#4A30B8]",
      };
    case "policy_guardrail":
      return {
        stepTitle: label || "Privacy & Safety Filter",
        plainSummary: "Blocks unsafe prompts, external URLs, or cross-department leaks automatically.",
        accent: "bg-emerald-50 border-emerald-200 text-emerald-700",
      };
    case "approval_gate":
      return {
        stepTitle: label || "Human Sign-Off Check",
        plainSummary: "Pauses and asks a manager to approve before locking in the final result.",
        accent: "bg-[#FFF0EA] border-[#FFD1C2] text-[#C8461E]",
      };
    case "report_output":
    default:
      return {
        stepTitle: label || "Final Answer & Proof",
        plainSummary: "Delivers the answer together with source file citations and exact spreadsheet figures.",
        accent: "bg-[#FAF8F5] border-[#E5E0EE] text-[#1C1635]",
      };
  }
}
