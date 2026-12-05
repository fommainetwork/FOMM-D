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

echo "[1/3] Dumping PostgreSQL database (${POSTGRES_DB:-fomm_media})..."
docker compose exec -T postgres pg_dump \
  -U "${POSTGRES_USER:-fomm_api}" \
  -d "${POSTGRES_DB:-fomm_media}" \
  --format=custom \
  > "${BACKUP_DIR}/postgres.dump"

echo "[2/3] Archiving SeaweedFS media object storage volume..."
docker run --rm \
  -v fomm-d_seaweedfs_data:/data:ro \
  -v "${BACKUP_DIR}:/backup" \
  alpine:3.20 \
  tar -czf /backup/seaweedfs_data.tar.gz -C /data .

echo "[3/3] Generating checksums..."
(cd "$BACKUP_DIR" && sha256sum postgres.dump seaweedfs_data.tar.gz > SHA256SUMS)

echo "Backup completed: ${BACKUP_DIR}"
ls -lh "$BACKUP_DIR"
