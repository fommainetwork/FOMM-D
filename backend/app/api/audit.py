from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import AuthPrincipal, get_current_principal
from app.db.session import get_db
from app.models.models import AuditLog
from app.schemas.schemas import AuditLogResponse

router = APIRouter(prefix="/api/v1/audit-logs", tags=["Audit Logs"])


@router.get("", response_model=list[AuditLogResponse])
def list_audit_logs(
    action: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    q = db.query(AuditLog)
    if not principal.is_admin:
        q = q.filter(AuditLog.actor_user_id == principal.user.id)
    if action:
        q = q.filter(AuditLog.action.ilike(f"%{action}%"))

    rows = q.order_by(AuditLog.created_at.desc()).limit(limit).all()
    return [
        AuditLogResponse(
            id=r.id,
            actor_user_id=r.actor_user_id,
            actor_email=r.actor_email,
            action=r.action,
            resource_type=r.resource_type,
            resource_id=r.resource_id,
            details=dict(r.details or {}),
            ip_address=r.ip_address,
            created_at=r.created_at,
        )
        for r in rows
    ]
