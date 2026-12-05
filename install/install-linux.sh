#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# FOMM-D One-Command Linux Installer (Ubuntu 22.04/24.04 & Debian 12)
# Supports both online installation and 100% offline bundle installation:
#   ./install/install-linux.sh
#   ./install/install-linux.sh --offline /path/to/fomm-d-offline-linux-amd64.tar.gz
#   ./install/install-linux.sh --lan   (binds HTTP to 0.0.0.0 for local network)
# Safe to rerun (idempotent). Preserves existing .env and storage volumes.
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

OFFLINE_BUNDLE=""
BIND_LAN=0
WITH_SALTCORN=0
WITH_VPN=0
WITH_HTTPS=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --offline) OFFLINE_BUNDLE="${2:-}"; shift 2 ;;
    --lan) BIND_LAN=1; shift ;;
    --with-saltcorn) WITH_SALTCORN=1; shift ;;
    --with-vpn) WITH_VPN=1; shift ;;
    --with-https) WITH_HTTPS=1; shift ;;
    -h|--help)
      echo "Usage: $0 [--offline <bundle.tar.gz>] [--lan] [--with-saltcorn] [--with-vpn] [--with-https]"
      exit 0
      ;;
    *) echo "Unknown argument: $1" >&2; exit 1 ;;
  esac
done

log() { printf '\033[1;34m[FOMM-D]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[WARN]\033[0m %s\n' "$*"; }
err() { printf '\033[1;31m[ERROR]\033[0m %s\n' "$*" >&2; exit 1; }

# 1. OS compatibility check
if [[ "$(uname -s)" != "Linux" ]]; then
  err "This installer targets Linux (Ubuntu 22.04/24.04 or Debian 12). Detected: $(uname -s)"
fi
if [[ -f /etc/os-release ]]; then
  # shellcheck disable=SC1091
  source /etc/os-release
  log "Detected OS: ${PRETTY_NAME:-Linux} ($(uname -m))"
  case "${ID:-}" in
    ubuntu|debian) ;;
    *) warn "Untested Linux distribution '${ID:-unknown}'. Officially supported: Ubuntu 22.04/24.04, Debian 12." ;;
  esac
fi

# 2. Disk space check (>= 5 GB free)
AVAIL_KB=$(df -Pk "$ROOT_DIR" | awk 'NR==2 {print $4}')
MIN_KB=$((5 * 1024 * 1024))
if (( AVAIL_KB < MIN_KB )); then
  err "Insufficient disk space: $((AVAIL_KB / 1024)) MB free, at least 5120 MB required."
fi
log "Disk space check passed ($((AVAIL_KB / 1024 / 1024)) GB free)."

# 3. Extract offline bundle if provided
OFFLINE_WORKDIR=""
if [[ -n "$OFFLINE_BUNDLE" ]]; then
  [[ -f "$OFFLINE_BUNDLE" ]] || err "Offline bundle not found: $OFFLINE_BUNDLE"
  log "Extracting offline bundle: $OFFLINE_BUNDLE"
  OFFLINE_WORKDIR="$(mktemp -d)"
  trap 'rm -rf "$OFFLINE_WORKDIR"' EXIT
  tar -xzf "$OFFLINE_BUNDLE" -C "$OFFLINE_WORKDIR"
  if [[ -f "$OFFLINE_WORKDIR/SHA256SUMS" ]]; then
    (cd "$OFFLINE_WORKDIR" && sha256sum -c SHA256SUMS) || err "Offline bundle checksum verification failed!"
  fi
fi

# 4. Detect or install Docker Engine + Docker Compose plugin
install_docker_linux() {
  if [[ -n "$OFFLINE_WORKDIR" && -d "$OFFLINE_WORKDIR/docker-debs" ]]; then
    log "Installing Docker packages from offline bundle..."
    sudo dpkg -i "$OFFLINE_WORKDIR"/docker-debs/*.deb || err "Offline Docker .deb installation failed."
    sudo systemctl enable --now docker
    return
  fi
  if [[ -n "$OFFLINE_BUNDLE" ]]; then
    err "Docker is not installed and this offline bundle does not contain docker-debs/. Build the bundle with --include-docker-debs or install Docker first."
  fi
  log "Docker not found. Installing Docker Engine and Docker Compose plugin..."
  sudo apt-get update -y
  sudo apt-get install -y ca-certificates curl gnupg
  sudo install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/${ID}/gpg" | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  sudo chmod a+r /etc/apt/keyrings/docker.gpg
  echo \
    "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/${ID} \
    ${VERSION_CODENAME} stable" | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
  sudo apt-get update -y
  sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
  sudo systemctl enable --now docker
  sudo usermod -aG docker "$USER" || true
}

if ! command -v docker >/dev/null 2>&1; then
  install_docker_linux
fi

DOCKER_CMD="docker"
if ! $DOCKER_CMD info >/dev/null 2>&1; then
  if sudo docker info >/dev/null 2>&1; then
    DOCKER_CMD="sudo docker"
  else
    err "Docker daemon is not running. Start it with: sudo systemctl start docker"
  fi
fi

if ! $DOCKER_CMD compose version >/dev/null 2>&1; then
  err "Docker Compose v2 plugin is missing. Install docker-compose-plugin."
fi
log "Docker & Compose verified."

# 5. Load container images from offline bundle if present
if [[ -n "$OFFLINE_WORKDIR" && -f "$OFFLINE_WORKDIR/images.tar" ]]; then
  log "Loading container images from offline bundle (no internet required)..."
  $DOCKER_CMD load -i "$OFFLINE_WORKDIR/images.tar"
fi

# 6. Generate .env with cryptographically strong secrets if missing
cd "$ROOT_DIR"
gen_secret() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 32
  else
    python3 -c "import secrets; print(secrets.token_hex(32))"
  fi
}

if [[ ! -f .env ]]; then
  log "Generating .env with unique cryptographic secrets..."
  cp .env.example .env
  chmod 600 .env
  BIND_ADDR="127.0.0.1"
  PUB_URL="http://localhost:8000"
  if (( BIND_LAN == 1 )); then
    BIND_ADDR="0.0.0.0"
    HOST_IP=$(hostname -I 2>/dev/null | awk '{print $1}' || echo "localhost")
    PUB_URL="http://${HOST_IP}:8000"
  fi
  sed -i \
    -e "s|^FOMM_BIND_ADDRESS=.*|FOMM_BIND_ADDRESS=${BIND_ADDR}|" \
    -e "s|^FOMM_PUBLIC_URL=.*|FOMM_PUBLIC_URL=${PUB_URL}|" \
    -e "s|^FOMM_JWT_SECRET=.*|FOMM_JWT_SECRET=$(gen_secret)|" \
    -e "s|^FOMM_SHARE_SIGNING_SECRET=.*|FOMM_SHARE_SIGNING_SECRET=$(gen_secret)|" \
    -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(gen_secret | cut -c1-32)|" \
    -e "s|^SALTCORN_DB_PASSWORD=.*|SALTCORN_DB_PASSWORD=$(gen_secret | cut -c1-32)|" \
    -e "s|^SALTCORN_SESSION_SECRET=.*|SALTCORN_SESSION_SECRET=$(gen_secret)|" \
    -e "s|^S3_ACCESS_KEY=.*|S3_ACCESS_KEY=fomm_$(gen_secret | cut -c1-16)|" \
    -e "s|^S3_SECRET_KEY=.*|S3_SECRET_KEY=$(gen_secret | cut -c1-40)|" \
    .env
else
  log "Existing .env preserved (safe rerun)."
fi

# 7. Port availability check (skip if FOMM-D container is already listening)
HTTP_PORT=$(grep -E '^FOMM_HTTP_PORT=' .env | cut -d= -f2 || echo "8000")
HTTP_PORT="${HTTP_PORT:-8000}"
if ss -tln 2>/dev/null | grep -q ":${HTTP_PORT} " && ! $DOCKER_CMD compose ps --status running 2>/dev/null | grep -q "api"; then
  err "Port ${HTTP_PORT} is already in use by another process. Update FOMM_HTTP_PORT in .env and rerun."
fi

# 8. Build (if online) and start services
PROFILES=()
(( WITH_SALTCORN == 1 )) && PROFILES+=(--profile saltcorn)
(( WITH_VPN == 1 )) && PROFILES+=(--profile vpn)
(( WITH_HTTPS == 1 )) && PROFILES+=(--profile https)

if [[ -n "$OFFLINE_BUNDLE" ]]; then
  log "Starting FOMM-D services from offline images..."
  $DOCKER_CMD compose "${PROFILES[@]}" up -d --no-build
else
  log "Building and starting FOMM-D services..."
  $DOCKER_CMD compose "${PROFILES[@]}" up -d --build
fi

# 9. Wait for API health check
log "Waiting for FOMM-D API to become healthy on port ${HTTP_PORT}..."
for i in $(seq 1 40); do
  if curl -fsS "http://127.0.0.1:${HTTP_PORT}/api/v1/health" >/dev/null 2>&1; then
    log "FOMM-D is healthy and running!"
    break
  fi
  if (( i == 40 )); then
    err "Timed out waiting for API health check. Inspect logs with: docker compose logs api"
  fi
  sleep 2
done

# 10. Guide initial administrator setup
SETUP_JSON=$(curl -fsS "http://127.0.0.1:${HTTP_PORT}/api/v1/auth/setup-status" || echo "{}")
echo ""
log "============================================================"
log "FOMM-D Media Storage BaaS is ready!"
log "  Web Dashboard : http://127.0.0.1:${HTTP_PORT}"
log "  OpenAPI Docs  : http://127.0.0.1:${HTTP_PORT}/api/docs"
if (( WITH_SALTCORN == 1 )); then
  log "  Saltcorn Admin: http://127.0.0.1:3000"
fi
if echo "$SETUP_JSON" | grep -q '"needs_setup":true'; then
  log "  Next Step     : Open the Web Dashboard to create your initial"
  log "                  administrator account (no default password is set)."
fi
log "============================================================"
