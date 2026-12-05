# FOMM-D — Self-Hosted Media Storage BaaS

A complete, offline-capable, open-source Backend-as-a-Service (BaaS) for storing, organizing, and serving media files on a local computer or private server.

## Architecture

- **Media API & Web UI**: FastAPI + bundled React/Vite/Tailwind dashboard (100% local assets, zero external CDNs or telemetry).
- **Metadata, RBAC & Audit**: PostgreSQL 16 (zero media blobs stored in PostgreSQL).
- **Object Storage**: SeaweedFS S3-compatible gateway (media blobs, automatic WebP thumbnails, multipart uploads, HTTP Range streaming).
- **Visual Admin (Optional)**: Saltcorn (`--profile saltcorn`) connected via a least-privilege PostgreSQL role to read-only `saltcorn_views.*` (never touches password hashes, API key secrets, or S3 credentials).
- **Remote Access (Optional)**: Caddy HTTPS reverse proxy (`--profile https`) and self-hosted split-tunnel WireGuard VPN (`--profile vpn`).
- **Native Clients (Separate Deliverables)**: Windows Desktop (`clients/desktop`), Android (`clients/android`), and iOS SwiftUI (`clients/ios`).

See [docs/LICENSES.md](docs/LICENSES.md), [docs/API.md](docs/API.md), [docs/SECURITY_AND_REMOTE_ACCESS.md](docs/SECURITY_AND_REMOTE_ACCESS.md), [deploy/saltcorn/README.md](deploy/saltcorn/README.md), and [clients/README.md](clients/README.md).

---

## Supported Host Platforms & Client Browsers

| Category | Explicitly Supported | Verification Status |
|---|---|---|
| **Host OS (Tested)** | Ubuntu 22.04 LTS (x86_64) | Verified end-to-end (Docker Compose, pytest, live stack, sample app) |
| **Host OS (Supported via installer)** | Ubuntu 24.04 LTS, Debian 12, macOS 13+ (Intel/Apple Silicon), Windows 10/11 (64-bit + WSL2/Docker Desktop) | Installers provided; verify on target OS |
| **Client Browsers (No backend install required on clients)** | Chrome / Chromium 120+, Edge 120+, Firefox 120+, Safari 16+ (desktop & mobile over LAN/VPN/HTTPS) | Responsive desktop & mobile UI |

---

## Quick Start (One-Command Installers)

### Linux (Ubuntu 22.04/24.04 & Debian 12)
```bash
./install/install-linux.sh
# Optional flags: --lan --with-saltcorn --with-https --with-vpn
```

### macOS (macOS 13+)
```bash
./install/install-macos.sh
```

### Windows 10 / 11 (PowerShell)
```powershell
.\install\install-windows.ps1
# Optional flags: -Lan -WithSaltcorn
```

After startup, open **http://127.0.0.1:8000** in your browser to complete the **Initial Administrator Setup** (no default passwords are shipped).

---

## Offline Installation (Air-Gapped Host)

1. **On an internet-connected machine**, build the offline bundle:
   ```bash
   ./install/build-offline-bundle.sh
   # Optional: include Docker Engine .deb packages for hosts without Docker:
   ./install/build-offline-bundle.sh --include-docker-debs
   ```
   This produces `dist/fomm-d-offline-linux-<arch>.tar.gz` containing all container images and SHA-256 checksums.
2. **Transfer** the repository and the `.tar.gz` bundle to the offline host (USB drive / local network).
3. **Install without internet access**:
   ```bash
   ./install/install-linux.sh --offline dist/fomm-d-offline-linux-x86_64.tar.gz
   ```
   After installation, FOMM-D makes zero external API calls, uses no external CDNs, and runs completely offline.

---

## Operations: Startup, Shutdown, Upgrade, Backup, Restore & Uninstall

```bash
# Start core stack (FastAPI + Web UI + PostgreSQL + SeaweedFS)
docker compose up -d

# Start with optional Saltcorn visual admin, HTTPS proxy, or WireGuard VPN
docker compose --profile saltcorn up -d
docker compose --profile https up -d
docker compose --profile vpn up -d

# Stop services (preserves all data)
docker compose down

# Safe upgrade (takes backup first, rebuilds, runs Alembic migrations)
./install/upgrade.sh

# Backup PostgreSQL + SeaweedFS media blobs
./scripts/backup.sh

# Restore from a backup directory
./scripts/restore.sh backups/<TIMESTAMP>

# Uninstall (PRESERVES media & database volumes by default)
./install/uninstall.sh
# Destroy all stored media & database volumes explicitly:
./install/uninstall.sh --purge-data
```

---

## Running Automated Tests & Sample Integration App

```bash
# Backend unit/integration test suite (auth, RBAC, uploads, multipart, Range, shares, quotas, VPN)
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
PYTHONPATH=. .venv/bin/pytest -v tests/test_api.py

# Standalone sample app against a live FOMM-D instance
FOMM_URL=http://127.0.0.1:8000 FOMM_API_KEY=fomm_<YOUR_SCOPED_KEY> \
  python3 examples/sample-web-app/verify_client.py
```

---

## Troubleshooting

- **Port 8000 already in use**: Change `FOMM_HTTP_PORT` in `.env` and rerun `docker compose up -d`.
- **Health check degraded**: Run `curl http://127.0.0.1:8000/api/v1/health` and inspect `docker compose logs api seaweedfs postgres`.
- **Clients on LAN cannot connect**: Set `FOMM_BIND_ADDRESS=0.0.0.0` and `FOMM_PUBLIC_URL=http://<HOST_LAN_IP>:8000` in `.env`, open port `8000/tcp` on your local firewall, and run `docker compose up -d`.
- **Upload rejected with 413 or 507**: Increase `FOMM_MAX_UPLOAD_BYTES` in `.env` or raise the user/project quota in **Users & Projects**.
