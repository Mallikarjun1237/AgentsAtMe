# SovereignForge — Acceptable Use & Agent Guardrails Policy

**Document ID:** `AUP-2026.1`  
**Effective Date:** `[Effective Date]`

---

## 1. Purpose
Because SovereignForge empowers organizations to build and run their own AI agents and automated workflows without writing code, every organization must adhere to mandatory safety, security, and operational guardrails. These rules operate as both **binding policy obligations** and **configurable technical checks** inside the Platform's Guardrail Engine.

## 2. Prohibited Agent Configurations & Uses
Customer and its authorized Agent Builders shall **not** configure, deploy, or execute any Customer Agent designed to:
1. **Exfiltrate Data Outside Authorized Boundaries:** Send customer PII, banking/financial records, medical files, or proprietary documents to unapproved external URLs, webhooks, or third-party cloud LLM endpoints when Air-Gap / Local-Only policies are active.
2. **Bypass Departmental Access Controls:** Deliberately aggregate or expose restricted cross-department records (e.g., payroll, medical charts, confidential KYC folders) to unauthorized user roles.
3. **Execute Unsupervised High-Risk Decisions:** Trigger irreversible financial disbursements, loan approvals/rejections, regulatory filings, account suspensions, or clinical actions **without a Human-in-the-Loop Approval Gate** configured in the workflow.
4. **Circumvent Verification & Audit Trails:** Disable, delete, falsify, or tamper with immutable audit logs, source citation enforcement, or IT deployment approval records.
5. **Conduct Malicious or Unlawful Activity:** Perform unauthorized network scanning, credential harvesting, malware generation, unlawful surveillance, discriminatory profiling prohibited by law, or processing of data without legal authorization.

## 3. Platform-Enforced Guardrail Controls
To help organizations enforce this policy, SovereignForge supports policy rules applied at **build-time, pre-deployment certification, and runtime**:
* `ENFORCE_ZERO_EGRESS`: Blocks any workflow node attempting external DNS/HTTP calls outside approved local subnets.
* `REQUIRE_SOURCE_CITATIONS`: Rejects or flags agent answers that lack verifiable citations (`filename + page` or `DuckDB SQL query`) when grounded answers are required.
* `REQUIRE_HUMAN_APPROVAL_GATE`: Pauses workflow execution before high-impact outputs or external/ERP exports until an authorized reviewer approves.
* `DEPARTMENT_RBAC_BOUNDARY`: Validates at runtime that the invoking user's role permits reading every connected folder and DuckDB table.
* `PROMPT_INJECTION_PRECHECK`: Runs pre-deployment adversarial probe checks against draft agents before IT approves them for production.

## 4. Violations & Enforcement
If an internal audit or security check detects a policy violation in a draft or running agent, the Organization Admin or IT Security Officer may immediately suspend the agent version, roll back to a previously certified snapshot, and inspect the audit trail.
