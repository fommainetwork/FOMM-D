#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# FOMM-D Backup Script — Backs up PostgreSQL metadata AND SeaweedFS media blobs
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "$ROOT_DIR"

if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

TS="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_DIR="${ROOT_DIR}/backups/${TS}"
mkdir -p "$BACKUP_DIR"

SEAWEED_CID="$(docker compose ps -q seaweedfs)"
if [[ -z "$SEAWEED_CID" ]]; then
  echo "SeaweedFS container not found for current Compose project." >&2
  exit 1
fi
SEAWEED_VOL="$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' "$SEAWEED_CID")"
if [[ -z "$SEAWEED_VOL" ]]; then
  echo "Could not resolve SeaweedFS /data volume for container ${SEAWEED_CID}." >&2
  exit 1
fi

API_WAS_RUNNING=0
if [[ -n "$(docker compose ps -q --status running api 2>/dev/null || true)" ]]; then
  API_WAS_RUNNING=1
fi
cleanup() {
  if (( API_WAS_RUNNING == 1 )); then
    docker compose start api >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

if (( API_WAS_RUNNING == 1 )); then
  echo "[0/3] Pausing API writes for consistent metadata + media snapshot..."
  docker compose stop api
fi

echo "[1/3] Dumping PostgreSQL database (${POSTGRES_DB:-fomm_media})..."
docker compose exec -T postgres pg_dump \
  -U "${POSTGRES_USER:-fomm_api}" \
  -d "${POSTGRES_DB:-fomm_media}" \
  --format=custom \
  > "${BACKUP_DIR}/postgres.dump"

echo "[2/3] Archiving SeaweedFS media object storage volume (${SEAWEED_VOL})..."
docker run --rm \
  -v "${SEAWEED_VOL}:/data:ro" \
  -v "${BACKUP_DIR}:/backup" \
  alpine:3.20 \
  tar -czf /backup/seaweedfs_data.tar.gz -C /data .

echo "[3/3] Generating checksums..."
(cd "$BACKUP_DIR" && sha256sum postgres.dump seaweedfs_data.tar.gz > SHA256SUMS)

echo "Backup completed: ${BACKUP_DIR}"
ls -lh "$BACKUP_DIR"
