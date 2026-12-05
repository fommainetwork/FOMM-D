from dataclasses import dataclass
from datetime import datetime, timezone
import threading

from fastapi import Depends, Header, HTTPException, Query, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.security import decode_access_token, hash_api_key
from app.db.session import get_db
from app.models.models import ApiKey, MediaFile, Project, ProjectMember, RevokedToken, User


@dataclass
class AuthPrincipal:
    user: User
    auth_type: str  # "jwt" | "api_key"
    scopes: set[str]
    api_key_project_id: str | None = None
    api_key_expires_at: datetime | None = None
    jti: str | None = None
    token_exp: datetime | None = None

    def _role_allowed_scopes(self) -> set[str]:
        if self.user.role == "admin":
            return {"media:read", "media:write", "media:delete", "media:share", "admin"}
        if self.user.role == "editor":
            return {"media:read", "media:write", "media:delete", "media:share"}
        return {"media:read"}

    @property
    def is_admin(self) -> bool:
        if self.auth_type == "api_key":
            return (
                self.user.role == "admin"
                and "admin" in self.scopes
                and self.api_key_project_id is None
            )
        return self.user.role == "admin"

    def has_scope(self, scope: str) -> bool:
        role_scopes = self._role_allowed_scopes()
        if scope not in role_scopes:
            return False
        if self.auth_type == "jwt":
            return True
        if "admin" in self.scopes and self.user.role == "admin":
            return True
        return scope in self.scopes


def get_current_principal(
    db: Session = Depends(get_db),
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
    access_token: str | None = Query(default=None),
) -> AuthPrincipal:
    # 1. API Key auth via X-API-Key or Authorization: ApiKey <key>
    raw_api_key = x_api_key
    if not raw_api_key and authorization and authorization.lower().startswith("apikey "):
        raw_api_key = authorization.split(" ", 1)[1].strip()

    if raw_api_key:
        key_hash = hash_api_key(raw_api_key)
        api_key = db.query(ApiKey).filter(ApiKey.key_hash == key_hash).first()
        if not api_key or api_key.is_revoked:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or revoked API key.")
        now = datetime.now(timezone.utc)
        if api_key.expires_at:
            exp = api_key.expires_at
            if exp.tzinfo is None:
                exp = exp.replace(tzinfo=timezone.utc)
            if exp < now:
                raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="API key has expired.")
        user = db.query(User).filter(User.id == api_key.user_id, User.is_active.is_(True)).first()
        if not user:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="API key owner is inactive.")
        api_key.last_used_at = now
        db.commit()
        key_exp = api_key.expires_at
        if key_exp and key_exp.tzinfo is None:
            key_exp = key_exp.replace(tzinfo=timezone.utc)
        return AuthPrincipal(
            user=user,
            auth_type="api_key",
            scopes=set(api_key.scopes or []),
            api_key_project_id=api_key.project_id,
            api_key_expires_at=key_exp,
        )

    # 2. Bearer JWT auth (or ?access_token= for <img src> / <video src> browser elements)
    token: str | None = None
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization.split(" ", 1)[1].strip()
    elif access_token:
        token = access_token

    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.")

    try:
        payload = decode_access_token(token)
    except Exception:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired access token.")

    jti = payload.get("jti")
    if jti and db.query(RevokedToken).filter(RevokedToken.jti == jti).first():
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session has been signed out.")

    user = db.query(User).filter(User.id == payload.get("sub"), User.is_active.is_(True)).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found or inactive.")

    exp_ts = payload.get("exp")
    exp_dt = datetime.fromtimestamp(exp_ts, tz=timezone.utc) if exp_ts else None
    return AuthPrincipal(
        user=user,
        auth_type="jwt",
        scopes={"media:read", "media:write", "media:delete", "media:share", "admin"} if user.role == "admin" else set(),
        jti=jti,
        token_exp=exp_dt,
    )


def require_admin(principal: AuthPrincipal = Depends(get_current_principal)) -> AuthPrincipal:
    if not principal.is_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Administrator privileges required.")
    return principal


def require_scope(principal: AuthPrincipal, scope: str) -> None:
    if not principal.has_scope(scope):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Permission denied: missing required scope '{scope}'.",
        )


def get_accessible_project_ids(db: Session, principal: AuthPrincipal) -> list[str]:
    if principal.api_key_project_id:
        project = db.query(Project.id).filter(Project.id == principal.api_key_project_id).first()
        if not project:
            return []
        if principal.user.role == "admin" and "admin" in principal.scopes:
            return [principal.api_key_project_id]
        member = (
            db.query(ProjectMember.project_id)
            .filter(
                ProjectMember.project_id == principal.api_key_project_id,
                ProjectMember.user_id == principal.user.id,
            )
            .first()
        )
        return [principal.api_key_project_id] if member else []
    if principal.is_admin:
        return [row[0] for row in db.query(Project.id).all()]
    rows = db.query(ProjectMember.project_id).filter(ProjectMember.user_id == principal.user.id).all()
    return [r[0] for r in rows]


def ensure_project_access(
    db: Session,
    principal: AuthPrincipal,
    project_id: str,
    *,
    write: bool = False,
) -> Project:
    if principal.api_key_project_id and principal.api_key_project_id != project_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="API key is scoped to a different project.",
        )

    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")

    if principal.is_admin or (
        principal.auth_type == "api_key"
        and principal.user.role == "admin"
        and "admin" in principal.scopes
        and principal.api_key_project_id == project_id
    ):
        return project

    member = (
        db.query(ProjectMember)
        .filter(ProjectMember.project_id == project_id, ProjectMember.user_id == principal.user.id)
        .first()
    )
    if not member:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You do not have access to this project.")
    if write and member.role == "viewer":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Viewer role cannot modify project media.")
    return project


_QUOTA_LOCK = threading.Lock()


def check_storage_quotas(
    db: Session,
    user: User,
    project: Project,
    incoming_bytes: int,
    *,
    lock: bool = False,
) -> None:
    # Serialize concurrent quota checks on PostgreSQL via FOR UPDATE row locks only when requested
    if lock and db.bind is not None and db.bind.dialect.name == "postgresql":
        db.query(User).filter(User.id == user.id).with_for_update().first()
        db.query(Project).filter(Project.id == project.id).with_for_update().first()

    user_used = (
        db.query(func.coalesce(func.sum(MediaFile.size_bytes), 0))
        .filter(MediaFile.owner_id == user.id)
        .scalar()
        or 0
    )
    if user_used + incoming_bytes > user.quota_bytes:
        raise HTTPException(
            status_code=status.HTTP_507_INSUFFICIENT_STORAGE,
            detail=(
                f"User storage quota exceeded ({user_used + incoming_bytes} bytes > "
                f"{user.quota_bytes} bytes quota)."
            ),
        )

    project_used = (
        db.query(func.coalesce(func.sum(MediaFile.size_bytes), 0))
        .filter(MediaFile.project_id == project.id)
        .scalar()
        or 0
    )
    if project_used + incoming_bytes > project.quota_bytes:
        raise HTTPException(
            status_code=status.HTTP_507_INSUFFICIENT_STORAGE,
            detail=(
                f"Project storage quota exceeded ({project_used + incoming_bytes} bytes > "
                f"{project.quota_bytes} bytes quota)."
            ),
        )
