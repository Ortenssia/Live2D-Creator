#!/usr/bin/env bash
set -euo pipefail

PORT="${PORT:-3470}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ -f "$SCRIPT_DIR/../Workshop/package.json" ]]; then
  WORKSHOP_DIR="$(cd "$SCRIPT_DIR/../Workshop" && pwd)"
elif [[ -f "$SCRIPT_DIR/../package.json" ]]; then
  WORKSHOP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
elif [[ -f "$SCRIPT_DIR/package.json" ]]; then
  WORKSHOP_DIR="$SCRIPT_DIR"
else
  echo "[Error] Workshop directory not found." >&2
  exit 1
fi

open_browser() {
  local url="http://localhost:${PORT}"
  if command -v open >/dev/null 2>&1; then
    open "$url" >/dev/null 2>&1 || true
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$url" >/dev/null 2>&1 || true
  fi
}

if curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
  echo "[Grimoire Atelier] Already running on http://localhost:${PORT}"
  open_browser
  exit 0
fi

cd "$WORKSHOP_DIR"

if [[ ! -d "node_modules" ]]; then
  echo "[Grimoire Atelier] Installing dependencies..."
  npm install
fi

if [[ ! -f "dist/index.html" ]]; then
  echo "[Grimoire Atelier] Building production bundle..."
  npm run build
fi

(
  for _ in $(seq 1 40); do
    if curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
      open_browser
      break
    fi
    sleep 0.3
  done
) &

echo "[Grimoire Atelier] Starting on http://localhost:${PORT} (Ctrl+C to stop)"
PORT="$PORT" npm run start
