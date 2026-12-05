from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.api.deps import AuthPrincipal, ensure_project_access, get_current_principal
from app.core.security import VALID_API_KEY_SCOPES, generate_api_key
from app.db.session import get_db
from app.models.models import ApiKey
from app.schemas.schemas import ApiKeyCreatedResponse, ApiKeyResponse, CreateApiKeyRequest
from app.services.audit import record_audit

router = APIRouter(prefix="/api/v1/api-keys", tags=["API Keys"])


def _to_response(k: ApiKey) -> ApiKeyResponse:
    return ApiKeyResponse(
        id=k.id,
        name=k.name,
        key_prefix=k.key_prefix,
        project_id=k.project_id,
        scopes=list(k.scopes or []),
        is_revoked=k.is_revoked,
        last_used_at=k.last_used_at,
        expires_at=k.expires_at,
        created_at=k.created_at,
    )


@router.get("", response_model=list[ApiKeyResponse])
def list_api_keys(
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    q = db.query(ApiKey)
    if not principal.is_admin:
        q = q.filter(ApiKey.user_id == principal.user.id)
    keys = q.order_by(ApiKey.created_at.desc()).all()
    return [_to_response(k) for k in keys]


@router.post("", response_model=ApiKeyCreatedResponse, status_code=status.HTTP_201_CREATED)
def create_api_key(
    payload: CreateApiKeyRequest,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    scopes = sorted(set(payload.scopes))
    invalid = [s for s in scopes if s not in VALID_API_KEY_SCOPES]
    if invalid:
        raise HTTPException(status_code=400, detail=f"Invalid API key scopes: {', '.join(invalid)}")
    if "admin" in scopes and not principal.is_admin:
        raise HTTPException(status_code=403, detail="Only administrators can create keys with 'admin' scope.")

    expires_at = (
        datetime.now(timezone.utc) + timedelta(days=payload.expires_in_days)
        if payload.expires_in_days
        else None
    )

    if principal.auth_type == "api_key":
        for s in scopes:
            if not principal.has_scope(s):
                raise HTTPException(
                    status_code=403,
                    detail=f"API key cannot mint a key with broader scope '{s}'.",
                )
        if principal.api_key_project_id is not None:
            if payload.project_id != principal.api_key_project_id:
                raise HTTPException(
                    status_code=403,
                    detail="Project-scoped API keys can only create keys scoped to the same project.",
                )
        if principal.api_key_expires_at is not None:
            if expires_at is None or expires_at > principal.api_key_expires_at:
                raise HTTPException(
                    status_code=403,
                    detail="Expiring API keys cannot create keys that outlive the parent key.",
                )
    else:
        for s in scopes:
            if not principal.has_scope(s):
                raise HTTPException(
                    status_code=403,
                    detail=f"Your role does not allow creating keys with scope '{s}'.",
                )

    if payload.project_id:
        ensure_project_access(db, principal, payload.project_id, write=False)

    raw_key, prefix, key_hash = generate_api_key()
    key = ApiKey(
        user_id=principal.user.id,
        project_id=payload.project_id,
        name=payload.name.strip(),
        key_prefix=prefix,
        key_hash=key_hash,
        scopes=scopes,
        expires_at=expires_at,
    )
    db.add(key)
    db.commit()
    db.refresh(key)

    record_audit(
        db,
        action="api_key.created",
        resource_type="api_key",
        resource_id=key.id,
        actor_user_id=principal.user.id,
        actor_email=principal.user.email,
        details={"name": key.name, "scopes": scopes, "project_id": key.project_id},
        request=request,
    )

    return ApiKeyCreatedResponse(
        **_to_response(key).model_dump(),
        raw_key=raw_key,
    )


@router.delete("/{key_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_api_key(
    key_id: str,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    key = db.query(ApiKey).filter(ApiKey.id == key_id).first()
    if not key:
        raise HTTPException(status_code=404, detail="API key not found.")
    if key.user_id != principal.user.id and not principal.is_admin:
        raise HTTPException(status_code=403, detail="You do not have permission to revoke this API key.")

    key.is_revoked = True
    db.commit()

    record_audit(
        db,
        action="api_key.revoked",
        resource_type="api_key",
        resource_id=key.id,
        actor_user_id=principal.user.id,
        actor_email=principal.user.email,
        details={"name": key.name},
        request=request,
    )
