from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.api.deps import AuthPrincipal, require_admin
from app.core.config import get_settings
from app.db.session import get_db
from app.models.models import VpnPeer
from app.schemas.schemas import CreateVpnPeerRequest, VpnPeerCreatedResponse, VpnPeerResponse
from app.services.audit import record_audit
from app.services.vpn import (
    allocate_next_ip,
    ensure_server_keys,
    generate_wg_keypair,
    render_client_config,
    render_qr_svg,
    sync_server_wg_config,
)

router = APIRouter(prefix="/api/v1/vpn", tags=["WireGuard VPN"])


def _peer_to_response(p: VpnPeer) -> VpnPeerResponse:
    return VpnPeerResponse(
        id=p.id,
        user_id=p.user_id,
        device_name=p.device_name,
        public_key=p.public_key,
        assigned_ip=p.assigned_ip,
        allowed_ips=p.allowed_ips,
        is_revoked=p.is_revoked,
        created_at=p.created_at,
        revoked_at=p.revoked_at,
    )


@router.get("/status")
def vpn_status(_: AuthPrincipal = Depends(require_admin), db: Session = Depends(get_db)):
    settings = get_settings()
    _, server_pub = ensure_server_keys()
    active_count = db.query(VpnPeer).filter(VpnPeer.is_revoked.is_(False)).count()
    return {
        "enabled_profile": "wireguard",
        "server_endpoint": settings.wg_server_endpoint,
        "server_public_key": server_pub,
        "subnet": settings.wg_subnet,
        "allowed_ips_split_tunnel": settings.wg_allowed_ips,
        "active_peers": active_count,
    }


@router.get("/peers", response_model=list[VpnPeerResponse])
def list_vpn_peers(_: AuthPrincipal = Depends(require_admin), db: Session = Depends(get_db)):
    peers = db.query(VpnPeer).order_by(VpnPeer.created_at.desc()).all()
    return [_peer_to_response(p) for p in peers]


@router.post("/peers", response_model=VpnPeerCreatedResponse, status_code=status.HTTP_201_CREATED)
def create_vpn_peer(
    payload: CreateVpnPeerRequest,
    request: Request,
    principal: AuthPrincipal = Depends(require_admin),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    _, server_pub = ensure_server_keys()
    client_priv, client_pub = generate_wg_keypair()
    assigned_ip = allocate_next_ip(db)

    # Private key is NEVER stored in the database or logged; returned only once in this response.
    peer = VpnPeer(
        user_id=payload.user_id or principal.user.id,
        device_name=payload.device_name.strip(),
        public_key=client_pub,
        assigned_ip=assigned_ip,
        allowed_ips=settings.wg_allowed_ips,
        created_by=principal.user.id,
    )
    db.add(peer)
    db.commit()
    db.refresh(peer)
    sync_server_wg_config(db)

    client_config = render_client_config(
        client_private_key=client_priv,
        assigned_ip=assigned_ip,
        server_public_key=server_pub,
        server_endpoint=settings.wg_server_endpoint,
        allowed_ips=settings.wg_allowed_ips,
        dns=settings.wg_dns,
    )
    qr_svg = render_qr_svg(client_config)

    record_audit(
        db,
        action="vpn.peer_created",
        resource_type="vpn_peer",
        resource_id=peer.id,
        actor_user_id=principal.user.id,
        actor_email=principal.user.email,
        details={"device_name": peer.device_name, "assigned_ip": peer.assigned_ip},
        request=request,
    )

    return VpnPeerCreatedResponse(
        **_peer_to_response(peer).model_dump(),
        client_config=client_config,
        qr_svg=qr_svg,
    )


@router.delete("/peers/{peer_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_vpn_peer(
    peer_id: str,
    request: Request,
    principal: AuthPrincipal = Depends(require_admin),
    db: Session = Depends(get_db),
):
    peer = db.query(VpnPeer).filter(VpnPeer.id == peer_id).first()
    if not peer:
        raise HTTPException(status_code=404, detail="VPN peer not found.")

    peer.is_revoked = True
    peer.revoked_at = datetime.now(timezone.utc)
    db.commit()
    sync_server_wg_config(db)

    record_audit(
        db,
        action="vpn.peer_revoked",
        resource_type="vpn_peer",
        resource_id=peer.id,
        actor_user_id=principal.user.id,
        actor_email=principal.user.email,
        details={"device_name": peer.device_name, "assigned_ip": peer.assigned_ip},
        request=request,
    )
