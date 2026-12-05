#!/usr/bin/env bash
set -euo pipefail

# Safe upgrade script for FOMM-D.
# Takes a backup before rebuilding and applying Alembic migrations.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "$ROOT_DIR"

echo "[FOMM-D] Creating pre-upgrade backup..."
./scripts/backup.sh

echo "[FOMM-D] Rebuilding and restarting FOMM-D containers..."
docker compose up -d --build

echo "[FOMM-D] Verifying API health..."
sleep 3
curl -fsS http://127.0.0.1:8000/api/v1/health && echo ""
echo "[FOMM-D] Upgrade complete."
