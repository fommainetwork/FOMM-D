import hmac
import re
import threading
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from sqlalchemy import func, text
from sqlalchemy.orm import Session

from app.api.deps import AuthPrincipal, get_current_principal
from app.core.config import get_settings
from app.core.security import create_access_token, hash_password, verify_password
from app.db.session import get_db
from app.models.models import MediaFile, Project, ProjectMember, RevokedToken, User
from app.schemas.schemas import (
    InitialSetupRequest,
    LoginRequest,
    SetupStatusResponse,
    TokenResponse,
    UserSummary,
)
from app.services.audit import record_audit

router = APIRouter(prefix="/api/v1/auth", tags=["Authentication"])
_SETUP_LOCK = threading.Lock()


def _user_summary(db: Session, user: User) -> UserSummary:
    used = (
        db.query(func.coalesce(func.sum(MediaFile.size_bytes), 0))
        .filter(MediaFile.owner_id == user.id)
        .scalar()
        or 0
    )
    return UserSummary(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        role=user.role,
        is_active=user.is_active,
        quota_bytes=user.quota_bytes,
        used_bytes=int(used),
        created_at=user.created_at,
        last_login_at=user.last_login_at,
    )


@router.get("/setup-status", response_model=SetupStatusResponse)
def setup_status(db: Session = Depends(get_db)):
    settings = get_settings()
    user_count = db.query(func.count(User.id)).scalar() or 0
    return SetupStatusResponse(
        needs_setup=user_count == 0,
        app_name=settings.app_name,
        version=settings.app_version,
    )


@router.post("/setup", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
def initial_setup(
    payload: InitialSetupRequest,
    request: Request,
    x_setup_token: str | None = Header(default=None, alias="X-Setup-Token"),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    if settings.fomm_setup_token:
        if not x_setup_token or not hmac.compare_digest(x_setup_token, settings.fomm_setup_token):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Valid X-Setup-Token header is required for initial administrator setup.",
            )

    with _SETUP_LOCK:
        if db.bind is not None and db.bind.dialect.name == "postgresql":
            db.execute(text("SELECT pg_advisory_xact_lock(72839104)"))

        user_count = db.query(func.count(User.id)).scalar() or 0
        if user_count > 0:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Initial administrator setup has already been completed.",
            )

        admin = User(
            email=payload.email.lower().strip(),
            full_name=payload.full_name.strip(),
            password_hash=hash_password(payload.password),
            role="admin",
            is_active=True,
            quota_bytes=settings.fomm_default_user_quota_bytes,
            last_login_at=datetime.now(timezone.utc),
        )
        db.add(admin)
        db.flush()

        slug_base = re.sub(r"[^a-z0-9]+", "-", payload.default_project_name.lower()).strip("-") or "default"
        project = Project(
            name=payload.default_project_name.strip(),
            slug=slug_base,
            description="Default media storage project created during initial setup.",
            quota_bytes=settings.fomm_default_project_quota_bytes,
            created_by=admin.id,
        )
        db.add(project)
        db.flush()

        db.add(ProjectMember(project_id=project.id, user_id=admin.id, role="owner"))
        db.commit()
        db.refresh(admin)

    record_audit(
        db,
        action="auth.initial_setup",
        resource_type="user",
        resource_id=admin.id,
        actor_user_id=admin.id,
        actor_email=admin.email,
        details={"default_project_id": project.id},
        request=request,
    )

    token, _, expires_at = create_access_token(admin.id, admin.email, admin.role)
    return TokenResponse(
        access_token=token,
        expires_at=expires_at,
        user=_user_summary(db, admin),
    )


@router.post("/login", response_model=TokenResponse)
def login(payload: LoginRequest, request: Request, db: Session = Depends(get_db)):
    email = payload.email.lower().strip()
    user = db.query(User).filter(User.email == email).first()
    if not user or not user.is_active or not verify_password(payload.password, user.password_hash):
        record_audit(
            db,
            action="auth.login_failed",
            resource_type="user",
            resource_id=user.id if user else None,
            actor_email=email,
            details={"reason": "invalid_credentials"},
            request=request,
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    user.last_login_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(user)

    record_audit(
        db,
        action="auth.login",
        resource_type="user",
        resource_id=user.id,
        actor_user_id=user.id,
        actor_email=user.email,
        request=request,
    )

    token, _, expires_at = create_access_token(user.id, user.email, user.role)
    return TokenResponse(
        access_token=token,
        expires_at=expires_at,
        user=_user_summary(db, user),
    )


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    if principal.auth_type == "jwt" and principal.jti:
        existing = db.query(RevokedToken).filter(RevokedToken.jti == principal.jti).first()
        if not existing:
            db.add(
                RevokedToken(
                    jti=principal.jti,
                    user_id=principal.user.id,
                    expires_at=principal.token_exp or datetime.now(timezone.utc),
                )
            )
            db.commit()

    record_audit(
        db,
        action="auth.logout",
        resource_type="user",
        resource_id=principal.user.id,
        actor_user_id=principal.user.id,
        actor_email=principal.user.email,
        request=request,
    )


@router.get("/me", response_model=UserSummary)
def me(principal: AuthPrincipal = Depends(get_current_principal), db: Session = Depends(get_db)):
    return _user_summary(db, principal.user)
