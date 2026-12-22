# SovereignForge — Local Data Sovereignty & Privacy Policy

**Document ID:** `PRIVACY-2026.1`  
**Effective Date:** `[Effective Date]`  
**Provider:** `[Your Company Legal Name]`

> **Note:** Draft commercial policy aligned with local-first / air-gapped architecture principles. Review with privacy counsel for applicable regional regulations (e.g., India DPDP Act, RBI data localization norms, GDPR, HIPAA).

---

## 1. Core Local-First Commitment
SovereignForge is engineered on a **Zero-Cloud Data Exposure** model:
1. **On-Premise Processing Only:** All uploaded PDFs, scanned images, Word documents, Excel/CSV files, vector embeddings, DuckDB analytical tables, prompts, and LLM inference responses remain strictly within Customer's local storage and private Local Area Network (LAN).
2. **No External Cloud LLM Calls:** Unless Customer explicitly overrides air-gap settings to configure an external endpoint, the Platform routes all inference exclusively to local model runtimes (such as Ollama or `llama.cpp`) running on Customer's designated hardware.
3. **Zero Training on Customer Data:** Provider never collects, accesses, copies, or uses Customer documents, database rows, prompts, or outputs to train AI models.

## 2. How Data Moves Across the Customer LAN
1. **Master Control Plane Storage:** Canonical documents, relational metadata, DuckDB schemas, vector indices, and immutable audit logs reside on Customer's designated Master node.
2. **Ephemeral LAN Worker Execution:** When Customer pairs LAN Worker nodes (office desktops/laptops) to accelerate OCR, embedding generation, analytics, or inference:
   * Task payloads are transmitted strictly over Customer's internal LAN via authenticated encrypted channels.
   * Ephemeral Worker Daemons are designed to process assigned chunks in memory/temporary task buffers and clear task payloads once acknowledged by the Master.
   * If a Worker disconnects or goes to sleep mid-job, the unfinished chunk is re-queued by the Master after lease expiry without exposing data outside the LAN.

## 3. Data Isolation, Access Controls & Auditability
1. **Department & Role Isolation:** Customer administrators can restrict datasets, DuckDB tables, and published agents by department and user role (RBAC), preventing unauthorized cross-department retrieval (e.g., separating HR records from Lending/Finance records).
2. **Tamper-Evident Local Audit Logs:** The Platform maintains hash-chained local audit records capturing user sign-ins, legal policy acceptances, agent edits/rollbacks, IT approvals, queried datasets, and participating LAN worker IDs. These logs remain solely under Customer's custody for internal or regulatory audits.

## 4. Telemetry & Offline Licensing
1. **Zero-Egress / Air-Gapped Mode:** When Air-Gap Enforcement is active, the Platform makes **zero** outbound internet requests—no crash analytics, no usage telemetry, and no online license check-ins.
2. **Signed Offline License Files:** License entitlements are verified locally using cryptographic signatures (Ed25519) without calling Provider's servers.
3. **Optional Support Diagnostics:** If Customer manually exports a diagnostic bundle for technical support, Customer is responsible for redacting or omitting confidential business records before sharing it with Provider.

## 5. Customer Responsibilities as Data Controller / Fiduciary
Because Provider has no physical or network access to Customer's local deployment, **Customer acts as the sole Data Fiduciary / Data Controller** under applicable privacy laws (including obtaining any required consents from end-customers, patients, borrowers, or employees, configuring RBAC, securing physical hardware/backups, and fulfilling data deletion/retention requests).
