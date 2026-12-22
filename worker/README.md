# SovereignForge LAN Worker Daemon

Run this lightweight worker on any friend's laptop or office desktop on the same Wi-Fi/LAN to pool CPU/RAM/GPU/Ollama capacity without exposing any files outside your local network.

## Option A: Simulate a 3-Node Cluster on One Machine (No Extra Laptops Needed)

1. Start the Master server (`.\start.ps1` in repo root) and generate a **Pairing Token** in **LAN Cluster**.
2. In a second terminal:
   ```powershell
   cd worker
   uv run python simulate_cluster.py --master http://127.0.0.1:8000 --token <PAIRING_TOKEN>
   ```
   Optional dropout test (simulates node 1 sleeping after 12s to verify 15-second lease failover):
   ```powershell
   uv run python simulate_cluster.py --master http://127.0.0.1:8000 --token <PAIRING_TOKEN> --drop-node1-after 12
   ```

## Option B: Join from a Real Friend's Laptop (Windows / macOS / Linux)

**Windows (PowerShell):**
```powershell
cd worker
.\join_cluster.ps1 -Master http://<MASTER_LAN_IP>:8000 -Token <PAIRING_TOKEN> -IdleOnly
```

**macOS / Linux:**
```bash
cd worker
./join_cluster.sh http://<MASTER_LAN_IP>:8000 <PAIRING_TOKEN> Friends-MacBook
```

*(Note: Once paired, worker credentials are saved locally in `~/.sovereignforge_worker_<name>.json` so reconnecting after a laptop reboot doesn't require re-entering the pairing token.)*
