#!/usr/bin/env python3
"""
CLI to manage self-hosted WireGuard VPN peers via the FOMM-D Admin API.

Examples:
  export FOMM_URL=http://127.0.0.1:8000
  export FOMM_API_KEY=fomm_...   # admin-scoped API key
  python3 scripts/vpn-manage.py list
  python3 scripts/vpn-manage.py add Laptop-Ubuntu --out-dir ./vpn-clients
  python3 scripts/vpn-manage.py revoke <peer_id>
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path


def api_call(method: str, path: str, body: dict | None = None):
    base = os.environ.get("FOMM_URL", "http://127.0.0.1:8000").rstrip("/")
    api_key = os.environ.get("FOMM_API_KEY")
    token = os.environ.get("FOMM_TOKEN")
    headers = {"Accept": "application/json"}
    if api_key:
        headers["X-API-Key"] = api_key
    elif token:
        headers["Authorization"] = f"Bearer {token}"
    else:
        sys.exit("Set FOMM_API_KEY (admin scope) or FOMM_TOKEN environment variable.")

    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"

    req = urllib.request.Request(f"{base}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req) as resp:
            raw = resp.read()
            return json.loads(raw.decode("utf-8")) if raw else None
    except urllib.error.HTTPError as exc:
        sys.exit(f"HTTP {exc.code}: {exc.read().decode('utf-8', errors='replace')}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Manage FOMM-D self-hosted WireGuard VPN devices")
    sub = parser.add_subparsers(dest="cmd", required=True)

    sub.add_parser("list", help="List all VPN peers")

    p_add = sub.add_parser("add", help="Create a new device VPN profile (.conf + QR SVG)")
    p_add.add_argument("device_name", help="Human-readable device name (e.g. Pixel-9)")
    p_add.add_argument("--out-dir", default=".", help="Directory to write .conf and .svg files")

    p_rev = sub.add_parser("revoke", help="Revoke a VPN peer by ID")
    p_rev.add_argument("peer_id", help="Peer UUID")

    args = parser.parse_args()

    if args.cmd == "list":
        peers = api_call("GET", "/api/v1/vpn/peers")
        for p in peers:
            state = "REVOKED" if p["is_revoked"] else "ACTIVE"
            print(f"{p['id']}  {state:7s}  {p['assigned_ip']:16s}  {p['device_name']}")
    elif args.cmd == "add":
        created = api_call("POST", "/api/v1/vpn/peers", {"device_name": args.device_name})
        out = Path(args.out_dir)
        out.mkdir(parents=True, exist_ok=True)
        safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in args.device_name)
        conf_path = out / f"{safe}.conf"
        qr_path = out / f"{safe}-qr.svg"
        for target, content in ((conf_path, created["client_config"]), (qr_path, created["qr_svg"])):
            fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(content)
            os.chmod(target, 0o600)
        print(f"Created VPN peer {created['id']} ({created['assigned_ip']})")
        print(f"  Config : {conf_path} (mode 0600 — private key will NOT be shown again)")
        print(f"  QR Code: {qr_path} (mode 0600)")
    elif args.cmd == "revoke":
        api_call("DELETE", f"/api/v1/vpn/peers/{args.peer_id}")
        print(f"Revoked peer {args.peer_id}")


if __name__ == "__main__":
    main()
