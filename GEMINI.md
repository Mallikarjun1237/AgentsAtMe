# SovereignForge — Workspace Engineering & Product Rules

## 1. Core Product Identity (Commercial SaaS / On-Premise Platform)
- **What we sell:** A local-first, LAN-distributed **No-Code AI Agent & Workflow Platform** sold to SMEs and privacy-sensitive organizations (CA/accounting firms, regional lenders, clinics, law offices, operations teams).
- **Platform-Only Rule:** We **never** build bespoke consulting bots as our business model. Our customers build, customize, own, and operate their own AI agents and workflows on our platform—and assume operational accountability for the agents they deploy.
- **Commercial Positioning:** *"Private AI Department on Your Existing Office Hardware"* — zero cloud data leakage, zero per-token cloud API bills, predictable organization licensing.

## 2. Architectural Principles (Non-Negotiable)
1. **Hub + LAN Helper Mesh (No Brittle Pure-Laptop Swarm):**
   - **Master Control Plane ("Brain Box"):** Always-on node running FastAPI control plane, SQLite/PostgreSQL metadata, vector/BM25 index, DuckDB analytics store, and primary LLM inference.
   - **LAN Worker Daemons:** Lightweight Python agents installed on paired office laptops/desktops (`Windows` / `macOS` / `Linux`). Workers auto-discover via mDNS **or** explicit Master IP + pairing token (critical for corporate LANs that block mDNS), honor idle/pause controls, and use **15-second lease heartbeats** so sleeping/disconnected laptops never fail a batch job.
2. **Task-Level Distribution (Never Tensor-Splitting):**
   - Distribute whole isolated jobs (`OCR_PAGE`, `EMBED_BATCH`, `DUCKDB_QUERY`, `ML_RUN`, `LLM_INFERENCE`) over LAN based on live worker telemetry (CPU, free RAM, GPU VRAM, idle status).
3. **Zero-Hallucination Knowledge Engine:**
   - **Unstructured files** (`.pdf`, `.docx`, scanned images, `.txt`) → layout/table-preserving extraction + hybrid dense/BM25 search + mandatory page/snippet citations.
   - **Structured files** (`.csv`, `.xlsx`) → cleaned & loaded into isolated **DuckDB** schemas with read-only AST-validated SQL execution (never approximate spreadsheet math using vector embeddings).
4. **Two-Persona No-Code Studio:**
   - **Guided Builder + Starter Blueprints** for non-technical SME staff (Day-1 value in minutes; customers customize and own the resulting agent).
   - **Visual DAG Canvas** + strictly typed JSON Agent DSL for power users, IT teams, and implementation partners.
   - **Durability:** Auto-saved drafts (abandon/resume), immutable version snapshots with multi-stage rollback, and checkpointed batch execution.
5. **Enterprise Trust & Legal Controls:**
   - Real technical isolation: Department RBAC, immutable hash-chained audit logs, outbound-egress/air-gap checks, human-in-the-loop approval gates, and IT pre-deployment checks.
   - Legal & compliance documents live in `legal/` and are versioned with SHA-256 receipts upon organization acceptance.
   - Commercial tier/entitlement checks support offline cryptographic license verification (Ed25519).

## 3. Tech Stack Standards
- **Backend & Worker:** Python 3.12+, FastAPI, SQLAlchemy 2.0 (async), Pydantic v2, DuckDB, `httpx`, `cryptography` (Ed25519 / certs), `pytest`.
- **Frontend:** React, TypeScript, Vite, Tailwind CSS, React Flow (visual canvas), Zustand (state + undo/redo).
- **Build Discipline:** Build in working, end-to-end **vertical slices**. Every milestone must boot locally, have passing automated tests, and work in a real browser before adding the next layer.
