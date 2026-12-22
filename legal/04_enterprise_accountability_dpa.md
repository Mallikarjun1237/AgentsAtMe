# SovereignForge — On-Premise Accountability & Data Processing Addendum (DPA)

**Document ID:** `DPA-2026.1`  
**Effective Date:** `[Effective Date]`

---

## 1. Roles & Infrastructure Control
1. **Customer Infrastructure:** SovereignForge executes solely within hardware, virtual machines, and local networks owned or controlled by Customer. Provider does not host Customer workloads or store Customer production data on Provider servers.
2. **Data Fiduciary / Controller Status:** Customer is the sole **Data Fiduciary / Data Controller** for all personal data, financial records, healthcare records, and business documents processed through the Platform. Provider is a software licensor and does not act as a cloud sub-processor of Customer production records.

## 2. Internal IT Governance & Dual Accountability
To establish clear operational accountability inside regulated businesses (banks, NBFCs, CA firms, clinics, enterprises):
1. **Agent Builder Responsibility:** The internal user creating or modifying an agent/workflow is recorded by immutable user ID and timestamp on each version snapshot.
2. **IT / Security Sign-Off Gate:** Before any custom agent transitions from `Draft / Sandbox` into `Production Daily Workflow`, Customer's designated `IT_Security_Officer` (or `Org_Admin`) may require and approve automated compatibility, zero-egress, hardware footprint, and guardrail checks.
3. **Dual Attribution Record:** Production certification logs both the **Builder** and the **Approving Officer** alongside the exact agent version hash (`SHA-256`) so the deploying organization maintains clear internal accountability.

## 3. Security Controls Maintained by Customer
Customer is responsible for maintaining foundational infrastructure security on its premises, including:
* Operating system security patches, endpoint protection, and physical security of the Master node and paired LAN Worker workstations;
* Local database backups and disaster recovery for PostgreSQL/SQLite, DuckDB files, vector indices, and audit archives;
* Promptly revoking access or de-pairing lost, stolen, or decommissioned LAN Worker PCs from the Cluster Console;
* Encrypting disk volumes at rest on servers and office PCs handling sensitive records.

## 4. Compliance Acceptance Receipt
Upon onboarding acceptance of this Addendum together with `TOS-2026.1`, `PRIVACY-2026.1`, and `AUP-2026.1`, the Platform generates a timestamped, SHA-256 hashed **Enterprise Governance & Acceptance Record** stored locally in Customer's immutable audit log and downloadable as a verifiable receipt.
