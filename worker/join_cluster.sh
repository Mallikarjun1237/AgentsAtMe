#!/usr/bin/env bash
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Usage: ./join_cluster.sh <MASTER_URL> [PAIRING_TOKEN] [WORKER_NAME]"
  echo "Example: ./join_cluster.sh http://192.168.1.20:8000 SF-1234-ABCD Friends-MacBook"
  exit 1
fi

MASTER="$1"
TOKEN="${2:-}"
NAME="${3:-$(hostname)}"

cd "$(dirname "$0")"
if ! command -v uv >/dev/null 2>&1; then
  curl -LsSf https://astral.sh/uv/install.sh | sh
  export PATH="$HOME/.local/bin:$PATH"
fi

uv sync --python 3.13

CMD=(uv run python worker_daemon.py --master "$MASTER" --name "$NAME")
if [ -n "$TOKEN" ]; then
  CMD+=(--token "$TOKEN")
fi

exec "${CMD[@]}"
