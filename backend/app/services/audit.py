from fastapi import Request
from sqlalchemy.orm import Session

from app.models.models import AuditLog


def record_audit(
    db: Session,
    *,
    action: str,
    resource_type: str,
    resource_id: str | None = None,
    actor_user_id: str | None = None,
    actor_email: str | None = None,
    details: dict | None = None,
    request: Request | None = None,
) -> AuditLog:
    ip_address = None
    if request is not None and request.client is not None:
        # Rely on connection peer IP (resolved by uvicorn --proxy-headers only for trusted proxies)
        ip_address = request.client.host

    entry = AuditLog(
        actor_user_id=actor_user_id,
        actor_email=actor_email,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        details=details or {},
        ip_address=ip_address,
    )
    db.add(entry)
    db.commit()
    return entry
