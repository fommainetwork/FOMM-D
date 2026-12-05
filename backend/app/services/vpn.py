import base64
import io
import ipaddress
import os
from pathlib import Path

import qrcode
import qrcode.image.svg
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey
from cryptography.hazmat.primitives import serialization
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models.models import VpnPeer


def generate_wg_keypair() -> tuple[str, str]:
    """Generate a standard WireGuard Curve25519 keypair (base64 encoded, 32 bytes each)."""
    priv = X25519PrivateKey.generate()
    pub = priv.public_key()
    priv_raw = priv.private_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PrivateFormat.Raw,
        encryption_algorithm=serialization.NoEncryption(),
    )
    pub_raw = pub.public_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PublicFormat.Raw,
    )
    return base64.b64encode(priv_raw).decode("ascii"), base64.b64encode(pub_raw).decode("ascii")


def ensure_server_keys() -> tuple[str, str]:
    """Ensure the WireGuard server keypair exists in WG_CONFIG_DIR with 0600 permissions."""
    settings = get_settings()
    cfg_dir = Path(settings.wg_config_dir)
    cfg_dir.mkdir(parents=True, exist_ok=True)
    priv_path = cfg_dir / "server_private.key"
    pub_path = cfg_dir / "server_public.key"

    if priv_path.exists() and pub_path.exists():
        return priv_path.read_text().strip(), pub_path.read_text().strip()

    priv_key, pub_key = generate_wg_keypair()
    priv_path.write_text(priv_key + "\n")
    os.chmod(priv_path, 0o600)
    pub_path.write_text(pub_key + "\n")
    os.chmod(pub_path, 0o644)
    return priv_key, pub_key


def allocate_next_ip(db: Session) -> str:
    settings = get_settings()
    network = ipaddress.ip_network(settings.wg_subnet, strict=False)
    server_ip = ipaddress.ip_address(settings.wg_server_ip)
    used = {
        ipaddress.ip_address(p.assigned_ip.split("/")[0])
        for p in db.query(VpnPeer).all()
    }
    used.add(server_ip)
    for host in network.hosts():
        if host not in used:
            return f"{host}/32"
    raise ValueError("No available IP addresses remaining in WireGuard subnet.")


def sync_server_wg_config(db: Session) -> str:
    """Write wg0.conf with all active (non-revoked) peers so linuxserver/wireguard or wg-quick can apply it."""
    settings = get_settings()
    priv_key, _ = ensure_server_keys()
    cfg_dir = Path(settings.wg_config_dir)
    wg_conf_path = cfg_dir / "wg0.conf"

    active_peers = db.query(VpnPeer).filter(VpnPeer.is_revoked.is_(False)).order_by(VpnPeer.created_at.asc()).all()
    lines = [
        "[Interface]",
        f"Address = {settings.wg_server_ip}/24",
        "ListenPort = 51820",
        f"PrivateKey = {priv_key}",
        "SaveConfig = false",
        (
            f"PostUp = iptables -t nat -A PREROUTING -i %i -d {settings.wg_server_ip} -p tcp --dport 8000 -j DNAT --to-destination {settings.wg_api_internal_ip}:8000; "
            f"iptables -t nat -A POSTROUTING -d {settings.wg_api_internal_ip} -p tcp --dport 8000 -j MASQUERADE; "
            f"iptables -A FORWARD -i %i -d {settings.wg_api_internal_ip} -p tcp --dport 8000 -j ACCEPT; "
            f"iptables -A FORWARD -o %i -s {settings.wg_api_internal_ip} -p tcp --sport 8000 -m state --state ESTABLISHED,RELATED -j ACCEPT"
        ),
        (
            f"PostDown = iptables -t nat -D PREROUTING -i %i -d {settings.wg_server_ip} -p tcp --dport 8000 -j DNAT --to-destination {settings.wg_api_internal_ip}:8000 || true; "
            f"iptables -t nat -D POSTROUTING -d {settings.wg_api_internal_ip} -p tcp --dport 8000 -j MASQUERADE || true; "
            f"iptables -D FORWARD -i %i -d {settings.wg_api_internal_ip} -p tcp --dport 8000 -j ACCEPT || true; "
            f"iptables -D FORWARD -o %i -s {settings.wg_api_internal_ip} -p tcp --sport 8000 -m state --state ESTABLISHED,RELATED -j ACCEPT || true"
        ),
        "",
    ]
    for peer in active_peers:
        lines.extend(
            [
                f"# Peer: {peer.device_name} ({peer.id})",
                "[Peer]",
                f"PublicKey = {peer.public_key}",
                f"AllowedIPs = {peer.assigned_ip}",
                "",
            ]
        )

    wg_conf_path.write_text("\n".join(lines))
    os.chmod(wg_conf_path, 0o600)
    return str(wg_conf_path)


def render_client_config(
    *,
    client_private_key: str,
    assigned_ip: str,
    server_public_key: str,
    server_endpoint: str,
    allowed_ips: str,
    dns: str | None = None,
) -> str:
    """Render a split-tunnel WireGuard client config (routes only BaaS subnet by default)."""
    lines = [
        "[Interface]",
        f"PrivateKey = {client_private_key}",
        f"Address = {assigned_ip}",
    ]
    if dns:
        lines.append(f"DNS = {dns}")
    lines.extend(
        [
            "",
            "[Peer]",
            f"PublicKey = {server_public_key}",
            f"Endpoint = {server_endpoint}",
            f"AllowedIPs = {allowed_ips}",
            "PersistentKeepalive = 25",
            "",
        ]
    )
    return "\n".join(lines)


def render_qr_svg(config_text: str) -> str:
    """Generate an inline SVG QR code offline (no external QR API)."""
    img = qrcode.make(config_text, image_factory=qrcode.image.svg.SvgPathImage)
    buf = io.BytesIO()
    img.save(buf)
    return buf.getvalue().decode("utf-8")
