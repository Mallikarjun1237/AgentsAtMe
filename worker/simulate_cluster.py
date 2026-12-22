#!/usr/bin/env python3
"""
Simulate a 3-node SME office LAN cluster on one machine when extra laptops aren't available.
Runs real OCR_EXTRACT, DOC_CHUNK_EMBED, DUCKDB_ANALYTICS, and ML_TRAIN_PREDICT tasks.
"""
from __future__ import annotations

import argparse
import signal
import threading
import time
from typing import Any

import httpx

import worker_daemon

_STOP = threading.Event()


def _sig(_s, _f) -> None:
    _STOP.set()


PROFILES: list[dict[str, Any]] = [
    {
        "node_name": "Sim-Office-Desktop-16GB",
        "ip_address": "192.168.1.101",
        "os_platform": "Windows 11 (Simulated)",
        "cpu_cores": 8,
        "ram_total_gb": 16.0,
        "ram_free_gb": 11.2,
        "cpu_load_pct": 18.0,
        "gpu_name": "CPU-Only",
        "vram_gb": 0.0,
        "benchmark_tok_s": 0.0,
        "loaded_models": [],
        "capabilities": ["OCR_EXTRACT", "DOC_CHUNK_EMBED", "DUCKDB_ANALYTICS", "ML_TRAIN_PREDICT"],
    },
    {
        "node_name": "Sim-Accountant-Laptop-8GB",
        "ip_address": "192.168.1.102",
        "os_platform": "macOS 15 (Simulated)",
        "cpu_cores": 4,
        "ram_total_gb": 8.0,
        "ram_free_gb": 4.2,
        "cpu_load_pct": 24.0,
        "gpu_name": "Apple Silicon Unified Memory",
        "vram_gb": 0.0,
        "benchmark_tok_s": 0.0,
        "loaded_models": [],
        "capabilities": ["OCR_EXTRACT", "DOC_CHUNK_EMBED", "DUCKDB_ANALYTICS"],
    },
    {
        "node_name": "Sim-GPU-Workstation-32GB",
        "ip_address": "192.168.1.103",
        "os_platform": "Ubuntu 24.04 (Simulated)",
        "cpu_cores": 16,
        "ram_total_gb": 32.0,
        "ram_free_gb": 24.5,
        "cpu_load_pct": 11.0,
        "gpu_name": "NVIDIA RTX 4060 (Simulated)",
        "vram_gb": 8.0,
        "benchmark_tok_s": 42.5,
        "loaded_models": ["qwen3:8b", "nomic-embed-text"],
        "capabilities": [
            "OCR_EXTRACT",
            "DOC_CHUNK_EMBED",
            "DUCKDB_ANALYTICS",
            "ML_TRAIN_PREDICT",
            "LLM_INFERENCE",
        ],
    },
]


def run_virtual_worker(
    master_url: str,
    token: str,
    profile: dict[str, Any],
    ollama_url: str,
    drop_after_seconds: float | None = None,
) -> None:
    client = httpx.Client(timeout=20.0)
    reg_payload = {
        "pairing_token": token,
        "hostname": profile["node_name"].lower(),
        "idle_only": False,
        **profile,
    }
    reg = client.post(f"{master_url}/api/cluster/workers/register", json=reg_payload)
    reg.raise_for_status()
    data = reg.json()
    wid = data["worker"]["id"]
    wsec = data["worker_secret"]
    headers = {"X-Worker-Id": wid, "X-Worker-Secret": wsec}
    print(f"[Sim] Online: {profile['node_name']} ({profile['ram_total_gb']} GB, {profile['ip_address']})")

    started_at = time.monotonic()
    while not _STOP.is_set():
        if drop_after_seconds and (time.monotonic() - started_at) >= drop_after_seconds:
            print(f"[Sim] Simulating sudden sleep/dropout for {profile['node_name']}!")
            return

        try:
            client.post(
                f"{master_url}/api/cluster/workers/heartbeat",
                json={
                    "ram_free_gb": profile["ram_free_gb"],
                    "cpu_load_pct": profile["cpu_load_pct"],
                    "loaded_models": profile["loaded_models"],
                    "benchmark_tok_s": profile["benchmark_tok_s"],
                    "is_busy_user": False,
                },
                headers=headers,
            )
            pull = client.post(f"{master_url}/api/cluster/tasks/pull", headers=headers)
            if pull.status_code == 200 and pull.json().get("task"):
                task = pull.json()["task"]
                print(f"[Sim] {profile['node_name']} picked up {task['task_type']} ({task['id'][:8]})")
                try:
                    res = worker_daemon.execute_task(task, ollama_url)
                    client.post(
                        f"{master_url}/api/cluster/tasks/{task['id']}/complete",
                        json={"status": "completed", "result": res},
                        headers=headers,
                    )
                    print(f"[Sim] {profile['node_name']} completed {task['id'][:8]}")
                except Exception as exc:
                    client.post(
                        f"{master_url}/api/cluster/tasks/{task['id']}/complete",
                        json={"status": "failed", "error_message": str(exc)},
                        headers=headers,
                    )
            else:
                _STOP.wait(2.0)
        except Exception as exc:
            print(f"[Sim] {profile['node_name']} connection issue: {exc}")
            _STOP.wait(3.0)


def main() -> None:
    signal.signal(signal.SIGINT, _sig)
    signal.signal(signal.SIGTERM, _sig)

    parser = argparse.ArgumentParser(description="Simulate a 3-node SovereignForge LAN cluster")
    parser.add_argument("--master", default="http://127.0.0.1:8000", help="Master URL")
    parser.add_argument("--token", required=True, help="Pairing token from Cluster Monitor")
    parser.add_argument("--ollama", default="http://127.0.0.1:11434")
    parser.add_argument(
        "--drop-node1-after",
        type=float,
        default=None,
        help="Optional seconds after which node 1 simulates sleeping/disconnecting",
    )
    args = parser.parse_args()

    master = args.master.rstrip("/")
    threads: list[threading.Thread] = []
    for idx, prof in enumerate(PROFILES):
        drop = args.drop_node1_after if idx == 0 else None
        t = threading.Thread(
            target=run_virtual_worker,
            args=(master, args.token, prof, args.ollama, drop),
            daemon=True,
        )
        t.start()
        threads.append(t)

    print("[Sim] 3 virtual workers running. Press Ctrl+C to stop.")
    try:
        while not _STOP.is_set():
            time.sleep(0.5)
    except KeyboardInterrupt:
        _STOP.set()


if __name__ == "__main__":
    main()
