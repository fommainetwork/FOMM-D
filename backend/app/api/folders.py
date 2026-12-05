from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.deps import (
    AuthPrincipal,
    ensure_project_access,
    get_accessible_project_ids,
    get_current_principal,
    require_scope,
)
from app.db.session import get_db
from app.models.models import Folder, MediaFile
from app.schemas.schemas import CreateFolderRequest, FolderResponse, UpdateFolderRequest
from app.services.audit import record_audit

router = APIRouter(prefix="/api/v1/folders", tags=["Folders"])


@router.get("", response_model=list[FolderResponse])
def list_folders(
    project_id: str | None = Query(default=None),
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    require_scope(principal, "media:read")
    accessible = get_accessible_project_ids(db, principal)
    if project_id:
        ensure_project_access(db, principal, project_id, write=False)
        target_ids = [project_id]
    else:
        target_ids = accessible
    if not target_ids:
        return []

    folders = db.query(Folder).filter(Folder.project_id.in_(target_ids)).order_by(Folder.name.asc()).all()
    counts = dict(
        db.query(MediaFile.folder_id, func.count(MediaFile.id))
        .filter(MediaFile.folder_id.is_not(None), MediaFile.project_id.in_(target_ids))
        .group_by(MediaFile.folder_id)
        .all()
    )
    return [
        FolderResponse(
            id=f.id,
            project_id=f.project_id,
            parent_id=f.parent_id,
            name=f.name,
            file_count=int(counts.get(f.id, 0)),
            created_at=f.created_at,
        )
        for f in folders
    ]


@router.post("", response_model=FolderResponse, status_code=status.HTTP_201_CREATED)
def create_folder(
    payload: CreateFolderRequest,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    require_scope(principal, "media:write")
    ensure_project_access(db, principal, payload.project_id, write=True)

    clean_name = payload.name.strip().replace("/", "_").replace("\\", "_")
    if not clean_name or clean_name in {".", ".."}:
        raise HTTPException(status_code=400, detail="Invalid folder name.")

    if payload.parent_id is not None:
        parent = (
            db.query(Folder)
            .filter(Folder.id == payload.parent_id, Folder.project_id == payload.project_id)
            .first()
        )
        if not parent:
            raise HTTPException(status_code=404, detail="Parent folder not found in this project.")

    existing = (
        db.query(Folder)
        .filter(
            Folder.project_id == payload.project_id,
            Folder.parent_id == payload.parent_id,
            Folder.name == clean_name,
        )
        .first()
    )
    if existing:
        raise HTTPException(status_code=409, detail="A folder with this name already exists here.")

    folder = Folder(
        project_id=payload.project_id,
        parent_id=payload.parent_id,
        name=clean_name,
        created_by=principal.user.id,
    )
    db.add(folder)
    db.commit()
    db.refresh(folder)

    record_audit(
        db,
        action="folder.created",
        resource_type="folder",
        resource_id=folder.id,
        actor_user_id=principal.user.id,
        actor_email=principal.user.email,
        details={"name": folder.name, "project_id": folder.project_id},
        request=request,
    )
    return FolderResponse(
        id=folder.id,
        project_id=folder.project_id,
        parent_id=folder.parent_id,
        name=folder.name,
        file_count=0,
        created_at=folder.created_at,
    )


@router.patch("/{folder_id}", response_model=FolderResponse)
def rename_folder(
    folder_id: str,
    payload: UpdateFolderRequest,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    require_scope(principal, "media:write")
    folder = db.query(Folder).filter(Folder.id == folder_id).first()
    if not folder:
        raise HTTPException(status_code=404, detail="Folder not found.")
    ensure_project_access(db, principal, folder.project_id, write=True)

    clean_name = payload.name.strip().replace("/", "_").replace("\\", "_")
    if not clean_name or clean_name in {".", ".."}:
        raise HTTPException(status_code=400, detail="Invalid folder name.")
    folder.name = clean_name
    db.commit()
    db.refresh(folder)

    count = db.query(func.count(MediaFile.id)).filter(MediaFile.folder_id == folder.id).scalar() or 0
    return FolderResponse(
        id=folder.id,
        project_id=folder.project_id,
        parent_id=folder.parent_id,
        name=folder.name,
        file_count=int(count),
        created_at=folder.created_at,
    )


@router.delete("/{folder_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_folder(
    folder_id: str,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    require_scope(principal, "media:delete")
    folder = db.query(Folder).filter(Folder.id == folder_id).first()
    if not folder:
        raise HTTPException(status_code=404, detail="Folder not found.")
    ensure_project_access(db, principal, folder.project_id, write=True)

    db.delete(folder)
    db.commit()
    record_audit(
        db,
        action="folder.deleted",
        resource_type="folder",
        resource_id=folder_id,
        actor_user_id=principal.user.id,
        actor_email=principal.user.email,
        details={"name": folder.name},
        request=request,
    )
