#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# FOMM-D One-Command macOS Installer (macOS 13+ Apple Silicon & Intel)
# Detects Docker Desktop or Colima; installs Colima + Docker CLI via Homebrew
# if no container runtime is present. Safe to rerun.
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
OFFLINE_BUNDLE=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --offline) OFFLINE_BUNDLE="${2:-}"; shift 2 ;;
    *) echo "Usage: $0 [--offline <bundle.tar.gz>]" >&2; exit 1 ;;
  esac
done

[[ "$(uname -s)" == "Darwin" ]] || { echo "This installer is for macOS only." >&2; exit 1; }

AVAIL_GB=$(df -g "$ROOT_DIR" | awk 'NR==2 {print $4}')
(( AVAIL_GB >= 5 )) || { echo "At least 5 GB free disk space required (${AVAIL_GB} GB available)." >&2; exit 1; }

if ! command -v docker >/dev/null 2>&1; then
  if [[ -n "$OFFLINE_BUNDLE" ]]; then
    echo "Docker CLI is required before offline installation on macOS." >&2
    exit 1
  fi
  command -v brew >/dev/null 2>&1 || { echo "Install Homebrew (https://brew.sh) or Docker Desktop first." >&2; exit 1; }
  echo "[FOMM-D] Installing docker, docker-compose, and colima via Homebrew..."
  brew install docker docker-compose colima
fi

if ! docker info >/dev/null 2>&1; then
  if command -v colima >/dev/null 2>&1; then
    echo "[FOMM-D] Starting Colima container runtime..."
    colima start --cpu 2 --memory 4
  else
    echo "Docker daemon is not running. Start Docker Desktop or Colima and rerun." >&2
    exit 1
  fi
fi

cd "$ROOT_DIR"
if [[ -n "$OFFLINE_BUNDLE" ]]; then
  TMPD="$(mktemp -d)"
  trap 'rm -rf "$TMPD"' EXIT
  tar -xzf "$OFFLINE_BUNDLE" -C "$TMPD"
  docker load -i "$TMPD/images.tar"
fi

if [[ ! -f .env ]]; then
  cp .env.example .env
  chmod 600 .env
  python3 - <<'PY'
import secrets
from pathlib import Path
p = Path(".env")
text = p.read_text()
repl = {
    "FOMM_JWT_SECRET=CHANGE_ME_GENERATE_64_HEX_CHARS": f"FOMM_JWT_SECRET={secrets.token_hex(32)}",
    "FOMM_SHARE_SIGNING_SECRET=CHANGE_ME_GENERATE_64_HEX_CHARS": f"FOMM_SHARE_SIGNING_SECRET={secrets.token_hex(32)}",
    "POSTGRES_PASSWORD=CHANGE_ME_STRONG_DB_PASSWORD": f"POSTGRES_PASSWORD={secrets.token_hex(16)}",
    "SALTCORN_DB_PASSWORD=CHANGE_ME_STRONG_SALTCORN_PASSWORD": f"SALTCORN_DB_PASSWORD={secrets.token_hex(16)}",
    "SALTCORN_SESSION_SECRET=CHANGE_ME_GENERATE_64_HEX_CHARS": f"SALTCORN_SESSION_SECRET={secrets.token_hex(32)}",
    "S3_ACCESS_KEY=fomm_s3_access_key_change_me": f"S3_ACCESS_KEY=fomm_{secrets.token_hex(8)}",
    "S3_SECRET_KEY=CHANGE_ME_STRONG_S3_SECRET_KEY": f"S3_SECRET_KEY={secrets.token_hex(20)}",
}
for k, v in repl.items():
    text = text.replace(k, v)
p.write_text(text)
PY
fi

if [[ -n "$OFFLINE_BUNDLE" ]]; then
  docker compose up -d --no-build
else
  docker compose up -d --build
fi

echo "[FOMM-D] Ready at http://127.0.0.1:8000"
