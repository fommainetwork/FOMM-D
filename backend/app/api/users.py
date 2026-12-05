import re
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.auth import _user_summary
from app.api.deps import AuthPrincipal, get_accessible_project_ids, get_current_principal, require_admin
from app.core.config import get_settings
from app.core.security import hash_password
from app.db.session import get_db
from app.models.models import MediaFile, Project, ProjectMember, User
from app.schemas.schemas import (
    CreateProjectRequest,
    CreateUserRequest,
    ProjectMemberRequest,
    ProjectResponse,
    UpdateProjectRequest,
    UpdateUserRequest,
    UserSummary,
)
from app.services.audit import record_audit

router = APIRouter(prefix="/api/v1", tags=["Users & Projects"])


@router.get("/users", response_model=list[UserSummary])
def list_users(
    _: AuthPrincipal = Depends(require_admin),
    db: Session = Depends(get_db),
):
    users = db.query(User).order_by(User.created_at.asc()).all()
    return [_user_summary(db, u) for u in users]


@router.post("/users", response_model=UserSummary, status_code=status.HTTP_201_CREATED)
def create_user(
    payload: CreateUserRequest,
    request: Request,
    principal: AuthPrincipal = Depends(require_admin),
    db: Session = Depends(get_db),
):
    email = payload.email.lower().strip()
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A user with this email already exists.")

    settings = get_settings()
    user = User(
        email=email,
        full_name=payload.full_name.strip(),
        password_hash=hash_password(payload.password),
        role=payload.role,
        is_active=True,
        quota_bytes=payload.quota_bytes or settings.fomm_default_user_quota_bytes,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    record_audit(
        db,
        action="user.created",
        resource_type="user",
        resource_id=user.id,
        actor_user_id=principal.user.id,
        actor_email=principal.user.email,
        details={"created_email": user.email, "role": user.role, "quota_bytes": user.quota_bytes},
        request=request,
    )
    return _user_summary(db, user)


@router.patch("/users/{user_id}", response_model=UserSummary)
def update_user(
    user_id: str,
    payload: UpdateUserRequest,
    request: Request,
    principal: AuthPrincipal = Depends(require_admin),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    changes: dict = {}
    if payload.full_name is not None:
        user.full_name = payload.full_name.strip()
        changes["full_name"] = user.full_name
    if payload.role is not None:
        if user.id == principal.user.id and payload.role != "admin":
            raise HTTPException(status_code=400, detail="You cannot demote your own admin account.")
        user.role = payload.role
        changes["role"] = user.role
    if payload.is_active is not None:
        if user.id == principal.user.id and not payload.is_active:
            raise HTTPException(status_code=400, detail="You cannot deactivate your own account.")
        user.is_active = payload.is_active
        changes["is_active"] = user.is_active
    if payload.quota_bytes is not None:
        user.quota_bytes = payload.quota_bytes
        changes["quota_bytes"] = user.quota_bytes

    db.commit()
    db.refresh(user)

    record_audit(
        db,
        action="user.updated",
        resource_type="user",
        resource_id=user.id,
        actor_user_id=principal.user.id,
        actor_email=principal.user.email,
        details=changes,
        request=request,
    )
    return _user_summary(db, user)


def _project_response(db: Session, project: Project) -> ProjectResponse:
    settings = get_settings()
    used, count = (
        db.query(
            func.coalesce(func.sum(MediaFile.size_bytes), 0),
            func.count(MediaFile.id),
        )
        .filter(MediaFile.project_id == project.id)
        .one()
    )
    member_count = db.query(func.count(ProjectMember.id)).filter(ProjectMember.project_id == project.id).scalar() or 0
    pct = (float(used) / project.quota_bytes * 100.0) if project.quota_bytes > 0 else 0.0
    return ProjectResponse(
        id=project.id,
        name=project.name,
        slug=project.slug,
        description=project.description,
        quota_bytes=project.quota_bytes,
        used_bytes=int(used),
        file_count=int(count),
        member_count=int(member_count),
        warning=pct >= settings.fomm_storage_warning_percent,
        created_at=project.created_at,
    )


@router.get("/projects", response_model=list[ProjectResponse])
def list_projects(
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    project_ids = get_accessible_project_ids(db, principal)
    if not project_ids:
        return []
    projects = db.query(Project).filter(Project.id.in_(project_ids)).order_by(Project.created_at.asc()).all()
    return [_project_response(db, p) for p in projects]


@router.post("/projects", response_model=ProjectResponse, status_code=status.HTTP_201_CREATED)
def create_project(
    payload: CreateProjectRequest,
    request: Request,
    principal: AuthPrincipal = Depends(require_admin),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    slug_base = re.sub(r"[^a-z0-9]+", "-", payload.name.lower()).strip("-") or "project"
    slug = slug_base
    if db.query(Project).filter(Project.slug == slug).first():
        slug = f"{slug_base}-{uuid.uuid4().hex[:6]}"

    project = Project(
        name=payload.name.strip(),
        slug=slug,
        description=payload.description.strip(),
        quota_bytes=payload.quota_bytes or settings.fomm_default_project_quota_bytes,
        created_by=principal.user.id,
    )
    db.add(project)
    db.flush()
    db.add(ProjectMember(project_id=project.id, user_id=principal.user.id, role="owner"))
    db.commit()
    db.refresh(project)

    record_audit(
        db,
        action="project.created",
        resource_type="project",
        resource_id=project.id,
        actor_user_id=principal.user.id,
        actor_email=principal.user.email,
        details={"name": project.name, "quota_bytes": project.quota_bytes},
        request=request,
    )
    return _project_response(db, project)


@router.patch("/projects/{project_id}", response_model=ProjectResponse)
def update_project(
    project_id: str,
    payload: UpdateProjectRequest,
    request: Request,
    principal: AuthPrincipal = Depends(require_admin),
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found.")
    if payload.name is not None:
        project.name = payload.name.strip()
    if payload.description is not None:
        project.description = payload.description.strip()
    if payload.quota_bytes is not None:
        project.quota_bytes = payload.quota_bytes
    db.commit()
    db.refresh(project)

    record_audit(
        db,
        action="project.updated",
        resource_type="project",
        resource_id=project.id,
        actor_user_id=principal.user.id,
        actor_email=principal.user.email,
        details={"name": project.name, "quota_bytes": project.quota_bytes},
        request=request,
    )
    return _project_response(db, project)


@router.post("/projects/{project_id}/members", status_code=status.HTTP_201_CREATED)
def add_project_member(
    project_id: str,
    payload: ProjectMemberRequest,
    request: Request,
    principal: AuthPrincipal = Depends(require_admin),
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found.")
    target_user = db.query(User).filter(User.id == payload.user_id).first()
    if not target_user:
        raise HTTPException(status_code=404, detail="User not found.")

    member = (
        db.query(ProjectMember)
        .filter(ProjectMember.project_id == project_id, ProjectMember.user_id == payload.user_id)
        .first()
    )
    if member:
        member.role = payload.role
    else:
        member = ProjectMember(project_id=project_id, user_id=payload.user_id, role=payload.role)
        db.add(member)
    db.commit()

    record_audit(
        db,
        action="project.member_updated",
        resource_type="project",
        resource_id=project_id,
        actor_user_id=principal.user.id,
        actor_email=principal.user.email,
        details={"target_user_id": payload.user_id, "role": payload.role},
        request=request,
    )
    return {"status": "ok", "project_id": project_id, "user_id": payload.user_id, "role": payload.role}
