#!/usr/bin/env bash
set -euo pipefail

# Uninstall FOMM-D containers.
# PRESERVES all user media and PostgreSQL volumes by default!
# Pass --purge-data ONLY if you explicitly want to destroy stored media and DB records.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "$ROOT_DIR"

PURGE=0
if [[ "${1:-}" == "--purge-data" ]]; then
  PURGE=1
fi

if (( PURGE == 1 )); then
  echo "WARNING: --purge-data will permanently delete all stored media files and database records."
  read -r -p "Type DELETE to confirm: " confirm
  if [[ "$confirm" != "DELETE" ]]; then
    echo "Aborted."
    exit 1
  fi
  docker compose --profile saltcorn --profile https --profile vpn down -v
  echo "[FOMM-D] Services stopped and all data volumes removed."
else
  docker compose --profile saltcorn --profile https --profile vpn down
  echo "[FOMM-D] Services stopped and containers removed."
  echo "[FOMM-D] Media files (seaweedfs_data) and database (postgres_data) volumes were PRESERVED."
fi
