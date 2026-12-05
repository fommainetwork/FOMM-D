#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# FOMM-D Restore Script — Restores PostgreSQL metadata AND SeaweedFS media blobs
# Usage: ./scripts/restore.sh backups/<timestamp>
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
BACKUP_DIR="${1:-}"

if [[ -z "$BACKUP_DIR" || ! -d "$BACKUP_DIR" ]]; then
  echo "Usage: $0 <backup_directory>" >&2
  exit 1
fi
BACKUP_DIR="$(cd "$BACKUP_DIR" && pwd)"

cd "$ROOT_DIR"
if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

echo "[1/4] Verifying backup checksums..."
(cd "$BACKUP_DIR" && sha256sum -c SHA256SUMS)

echo "[2/4] Stopping API & SeaweedFS during restore..."
SEAWEED_CID="$(docker compose ps -a -q seaweedfs)"
if [[ -z "$SEAWEED_CID" ]]; then
  echo "SeaweedFS container not found for current Compose project." >&2
  exit 1
fi
SEAWEED_VOL="$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' "$SEAWEED_CID")"
if [[ -z "$SEAWEED_VOL" ]]; then
  echo "Could not resolve SeaweedFS /data volume for container ${SEAWEED_CID}." >&2
  exit 1
fi
docker compose stop api seaweedfs

echo "[3/4] Restoring SeaweedFS object storage volume (${SEAWEED_VOL})..."
docker run --rm \
  -v "${SEAWEED_VOL}:/data" \
  -v "${BACKUP_DIR}:/backup:ro" \
  alpine:3.20 \
  sh -c "rm -rf /data/* && tar -xzf /backup/seaweedfs_data.tar.gz -C /data"

echo "[4/4] Restoring PostgreSQL database..."
docker compose exec -T postgres pg_restore \
  -U "${POSTGRES_USER:-fomm_api}" \
  -d "${POSTGRES_DB:-fomm_media}" \
  --clean --if-exists \
  < "${BACKUP_DIR}/postgres.dump"

docker compose up -d
echo "Restore complete and services restarted."
