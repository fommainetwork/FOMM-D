# Security Assumptions, Remote Access, and Self-Hosted WireGuard VPN

## 1. Security Assumptions & Limitations of Local Hosting

Local hosting gives you physical control and eliminates third-party cloud storage dependencies, **but local hosting alone does NOT guarantee security**:

- **Physical & host OS security**: Anyone with root access to the host computer can read `.env`, PostgreSQL volumes, or SeaweedFS volumes. Use full-disk encryption (LUKS / BitLocker / FileVault) and restrict OS user privileges.
- **Transport encryption**: Default local HTTP (`http://127.0.0.1:8000`) is safe only on loopback or inside an encrypted WireGuard tunnel. For LAN or internet access, **always** enable HTTPS (`--profile https`) or WireGuard VPN (`--profile vpn`).
- **Credentials & secrets**: Secrets live in `.env` (gitignored, mode `0600`). No default production passwords are shipped; initial administrator setup requires setting a password (minimum 12 characters).
- **Private by default**: All uploaded media files are private. Public access requires explicitly toggling `is_public=true` or generating an expiring share link.
- **Database & storage isolation**: PostgreSQL (`5432`) is never published to host ports. SeaweedFS S3 (`8333`) and Saltcorn (`3000`) bind to `127.0.0.1` by default and must never be exposed directly to the public internet.
- **No antivirus scanning**: FOMM-D validates extensions, MIME types, and magic bytes, and sanitizes filenames/storage keys, but does not run antivirus/malware scanning on uploaded binaries.

## 2. Remote Access Options

> **Important Network Reality**: Installation and runtime independence from cloud services do **not** bypass basic networking. Remote access from outside your local network requires a network path between the client device and your host (e.g., a public IPv4/IPv6 address, router port forwarding, or a public relay/VPS). While all software here is free and open-source, an ISP static IP, domain name, or small VPS may have a recurring cost.

### Option A (Recommended): Private Self-Hosted WireGuard VPN

Uses official WireGuard (`docker compose --profile vpn up -d`) with zero third-party relays or proprietary control planes.

1. **Configure `.env`**:
   ```env
   FOMM_BIND_ADDRESS=0.0.0.0
   WG_SERVER_ENDPOINT=your-public-ip-or-ddns.example.com:51820
   WG_SERVER_PORT=51820
   WG_SUBNET=10.66.66.0/24
   WG_SERVER_IP=10.66.66.1
   # Split-tunnel: routes ONLY the VPN subnet (BaaS host), NOT all internet traffic
   WG_ALLOWED_IPS=10.66.66.0/24
   ```
2. **Router & Firewall Rules**:
   - Forward **UDP port 51820** on your router to the FOMM-D host's LAN IP.
   - Allow `51820/udp` in the host firewall (`ufw allow 51820/udp`).
   - Do **not** forward TCP 5432 (PostgreSQL), 8333 (SeaweedFS), 3000 (Saltcorn), or 8000 (plain HTTP) to the internet.
3. **Start the VPN service**:
   ```bash
   docker compose --profile vpn up -d
   ```
4. **Provision per-device keys** (via the **VPN** tab in the Web Dashboard or via `scripts/vpn-manage.py`):
   ```bash
   export FOMM_URL=http://127.0.0.1:8000
   export FOMM_API_KEY=<admin-api-key>
   python3 scripts/vpn-manage.py add MyPhone --out-dir ./vpn-clients
   ```
   - Each device gets a unique Curve25519 keypair.
   - The private key is shown/written **once** at creation and is never stored in PostgreSQL or re-displayed.
   - Import the `.conf` file or scan the offline-generated QR code in the **official WireGuard app** (Windows, macOS, Linux, Android, iOS).
   - Once connected, access FOMM-D at `http://10.66.66.1:8000` (or `https://` if Caddy is enabled).
5. **Revoke a lost device**:
   - Click **Revoke** in the Dashboard VPN tab or run `python3 scripts/vpn-manage.py revoke <peer_id>`, then restart the WireGuard container (`docker compose --profile vpn restart wireguard`) to drop the peer immediately.

### Option B: Secure Public HTTPS Reverse Proxy (Caddy)

1. Point a DNS `A`/`AAAA` record (e.g. `media.yourdomain.com`) to your host's public IP.
2. Forward **TCP 80 and TCP 443** on your router to the host; keep `5432`, `8333`, `3000`, and `8000` closed externally (`FOMM_BIND_ADDRESS=127.0.0.1`).
3. Set in `.env`:
   ```env
   CADDY_DOMAIN=media.yourdomain.com
   FOMM_PUBLIC_URL=https://media.yourdomain.com
   FOMM_CORS_ORIGINS=https://media.yourdomain.com
   ```
4. Start Caddy:
   ```bash
   docker compose --profile https up -d
   ```
   Caddy automatically provisions and renews TLS certificates via Let's Encrypt (or uses its internal local CA when `CADDY_DOMAIN=localhost`).

## 3. Hosts Behind Carrier-Grade NAT (CGNAT) or Restrictive Firewalls

If your ISP places your connection behind **CGNAT** (no reachable public IPv4) or blocks inbound ports:

- **Direct port forwarding will not work** for WireGuard or public HTTPS.
- **Workarounds and tradeoffs**:
  1. **IPv6**: If your ISP provides routable IPv6 and your clients have IPv6, point your DNS `AAAA` record and WireGuard endpoint to the host's IPv6 address (free, zero third parties).
  2. **Self-hosted WireGuard relay VPS**: Rent a small VPS with a public IPv4, run WireGuard on it, have your FOMM-D host initiate an outbound WireGuard tunnel to the VPS, and forward traffic to your host over that tunnel. *(Tradeoff: small monthly VPS cost, but you remain 100% self-hosted with no proprietary vendor.)*
  3. **Optional third-party overlay (disabled by default)**: Tools like Tailscale or Cloudflare Tunnel can traverse CGNAT without port forwarding, **but introduce an external third-party coordination/relay dependency** and are therefore **not installed or enabled by default** in FOMM-D.
