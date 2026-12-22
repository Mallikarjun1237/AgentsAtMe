# SovereignForge — Local-First No-Code AI Agent & LAN Compute Platform

SovereignForge is an on-premise, air-gap-capable **platform** for SMEs and privacy-sensitive organizations to **build, govern, and run their own AI agents and workflows** across existing office hardware without sending data to external cloud APIs.

## Directory Structure

- `legal/` — Versioned Master Terms (`TOS-2026.1`), Privacy & Sovereignty Policy (`PRIVACY-2026.1`), Acceptable Use & Guardrails (`AUP-2026.1`), and On-Premise Accountability DPA (`DPA-2026.1`).
- `backend/` — FastAPI Control Plane, DuckDB spreadsheet engine, hybrid local RAG, RBAC, Ed25519 offline licensing, IT pre-deployment audit scanner, and tamper-evident audit logs.
- `worker/` — Lightweight Python LAN Worker Daemon (`worker_daemon.py`) to connect friends' laptops or spare office PCs over Wi-Fi/LAN.
- `frontend/` — React + TypeScript + Tailwind + React Flow No-Code Agent Studio, Knowledge Vault, LAN Cluster Monitor, and Governance Console.

## Quick Start (Local Development / Friend-Laptop Testing)

### 1. Start the Master Control Plane (`backend/`)
```powershell
cd backend
uv sync --python 3.13
uv run uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```
*(Binding `--host 0.0.0.0` lets your friends' laptops reach your Master PC over LAN/Wi-Fi!)*

### 2. Start the Frontend (`frontend/`)
```powershell
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`.
Or build the frontend once (`npm run build`) and FastAPI at `http://localhost:8000` serves both the API and UI directly!

### 3. Connect Friends' Laptops as LAN Workers (`worker/`)
On another laptop on the same LAN/Wi-Fi:
```powershell
cd worker
uv sync --python 3.13
uv run python worker_daemon.py --master http://<MASTER_LAN_IP>:8000 --token <PAIRING_TOKEN> --name Friends-Laptop-1
```

## Running Tests
```powershell
cd backend
uv run pytest -v
```
