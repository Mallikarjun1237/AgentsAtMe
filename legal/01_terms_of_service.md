# SovereignForge — Master Terms of Service & Software License Agreement

**Document ID:** `TOS-2026.1`  
**Effective Date:** `[Effective Date]`  
**Provider:** `[Your Company Legal Name]` ("Provider", "we", "us")  
**Customer:** The registering business entity or organization ("Customer", "you")

> **Note:** This is a commercial agreement template tailored to a self-hosted, platform-only AI software product. Have qualified legal counsel in your operating jurisdiction review and finalize bracketed placeholders prior to paid commercial distribution.

---

## 1. Nature of the Platform (Platform-Only Relationship)
1. **Self-Service Software Platform:** Provider licenses the **SovereignForge** software platform ("Platform"), comprising the local Master Control Plane, LAN Worker Daemon, No-Code Agent & Workflow Studio, local knowledge indexing engines, and governance tools.
2. **Customer-Built Agents:** Provider **does not** design, train, configure, operate, or verify the specific AI agents, prompts, workflows, or automations created by Customer ("Customer Agents"). Customer retains complete discretion and responsibility for what Customer Agents it builds, which internal files or databases it connects, and how outputs are used.
3. **No Custom Agency or Fiduciary Duty:** Unless expressly contracted under a separate written Statement of Work, Provider acts strictly as a software vendor and assumes no fiduciary, advisory, financial, medical, legal, or compliance-audit responsibility for Customer's business decisions.

## 2. License Grant, Tiers & Deployment Scope
1. **Grant of License:** Subject to timely payment of applicable fees and compliance with this Agreement, Provider grants Customer a non-exclusive, non-transferable, revocable license to install and operate the Platform strictly on Customer-controlled infrastructure (on-premise servers, private LAN workstations, or Customer-controlled private VPCs) within the active license entitlements.
2. **Subscription & Tier Entitlements:** Platform usage is governed by Customer's active Tier (`Starter / Pilot`, `Business Cluster`, or `Enterprise Sovereign`), which defines limits including maximum paired LAN Worker nodes, active published workflows, storage/index quotas, and enterprise compliance modules.
3. **Offline Cryptographic Licensing:** In air-gapped or local-first deployments, entitlements are enforced via signed offline license keys (Ed25519). Customer agrees not to bypass, tamper with, reverse-engineer, or circumvent license verification or node-limit controls.
4. **Restrictions:** Customer shall not resell, sublicense, rent, or host the Platform as a third-party multi-tenant SaaS bureau without an executed Partner/Reseller Agreement.

## 3. Ownership & Intellectual Property
1. **Platform IP:** Provider retains all title, copyright, and intellectual property rights in the Platform source code, compiled binaries, UI, workflow DSL engine, and documentation.
2. **Customer Data & Customer Agents:** As between Provider and Customer, **Customer owns 100%** of all ingested documents, spreadsheets, databases, prompts, custom agent specifications, workflows, and generated outputs ("Customer Content"). Provider acquires zero ownership or model-training rights over Customer Content.

## 4. Customer Operational Accountability & Human Oversight
1. **Output Verification:** Generative AI models, local OCR engines, and automated Text-to-SQL tools are probabilistic and can misread scanned pages or produce inaccurate conclusions. Customer is solely responsible for verifying outputs before acting on them.
2. **Mandatory Human-in-the-Loop for High-Impact Decisions:** Customer agrees not to rely solely on unreviewed Customer Agents for binding credit underwriting, financial transfers, tax/statutory filings, medical diagnoses, employment termination, or legal determinations.
3. **IT & Security Readiness:** Customer's internal IT administrator (or designated technical officer) is responsible for reviewing network segmentation, workstation resource limits, RBAC permissions, and internal security sign-off before promoting any Customer Agent into daily production workflows.

## 5. Warranty Disclaimer & Limitation of Liability
1. **As-Is Local Models & Third-Party Weights:** The Platform orchestrates open-weight and third-party local models (e.g., via Ollama / `llama.cpp`). Provider does not warrant the accuracy, completeness, or regulatory fitness of third-party model weights or Customer-configured prompts.
2. **Disclaimer of Liability for Customer Agents:** Provider shall not be liable for any direct, indirect, incidental, consequential, financial, or regulatory damages arising from: (a) Customer Agents designed or modified by Customer; (b) inaccurate, corrupted, or mislabeled input files provided by Customer; (c) failure by Customer to enforce internal department permissions or human approval gates; or (d) hardware instability on Customer LAN workstations.
3. **Liability Cap:** To the maximum extent permitted by applicable law, Provider's aggregate liability under this Agreement shall not exceed the total license fees paid by Customer to Provider in the twelve (12) months preceding the claim.

## 6. Term, Termination & Governing Law
1. Upon termination or license expiration, Customer must cease operating commercial modules beyond any permitted free/grace state; Customer retains full access to export its own raw files, DuckDB databases, and audit logs stored on its local disks.
2. This Agreement is governed by the laws of `[Jurisdiction / State & Country]`, with exclusive venue in `[City, Jurisdiction]`.
