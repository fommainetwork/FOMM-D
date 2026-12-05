#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Build a Complete Offline Installation Bundle for FOMM-D (Linux x86_64/arm64)
# Run on an internet-connected machine, then transfer the resulting .tar.gz
# archive to an air-gapped / offline host.
#
# Usage:
#   ./install/build-offline-bundle.sh
#   ./install/build-offline-bundle.sh --include-docker-debs
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ARCH="$(uname -m)"
OUT_DIR="${ROOT_DIR}/dist"
STAGE_DIR="$(mktemp -d)"
trap 'rm -rf "$STAGE_DIR"' EXIT

INCLUDE_DOCKER_DEBS=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --include-docker-debs) INCLUDE_DOCKER_DEBS=1; shift ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

mkdir -p "$OUT_DIR"
cd "$ROOT_DIR"

echo "[1/4] Building FOMM-D application image (fomm-d/api:local)..."
docker build -t fomm-d/api:local .

IMAGES=(
  "fomm-d/api:local"
  "postgres:16-alpine"
  "chrislusf/seaweedfs:latest"
  "saltcorn/saltcorn:latest"
  "caddy:2-alpine"
  "lscr.io/linuxserver/wireguard:latest"
  "alpine:3.20"
)

echo "[2/4] Pulling required open-source runtime images..."
for img in "${IMAGES[@]:1}"; do
  docker pull "$img"
done

echo "[3/4] Exporting container images to images.tar..."
docker save -o "${STAGE_DIR}/images.tar" "${IMAGES[@]}"

if (( INCLUDE_DOCKER_DEBS == 1 )); then
  echo "[3b/4] Downloading Docker Engine .deb packages for fully offline host installation..."
  mkdir -p "${STAGE_DIR}/docker-debs"
  (cd "${STAGE_DIR}/docker-debs" && apt-get download docker-ce docker-ce-cli containerd.io docker-compose-plugin || true)
fi

echo "[4/4] Generating SHA256SUMS and creating offline bundle archive..."
(cd "$STAGE_DIR" && sha256sum images.tar > SHA256SUMS)

BUNDLE_PATH="${OUT_DIR}/fomm-d-offline-linux-${ARCH}.tar.gz"
tar -czf "$BUNDLE_PATH" -C "$STAGE_DIR" .

echo ""
echo "Offline bundle created successfully:"
echo "  ${BUNDLE_PATH} ($(du -h "$BUNDLE_PATH" | cut -f1))"
echo ""
echo "Transfer both this repository and the bundle to the offline host, then run:"
echo "  ./install/install-linux.sh --offline $(basename "$BUNDLE_PATH")"
