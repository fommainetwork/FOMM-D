import hashlib
import os
import tempfile
from datetime import datetime, timedelta, timezone
from typing import Iterator

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from fastapi.responses import Response, StreamingResponse
from sqlalchemy import func, or_, update
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile as StarletteUploadFile

from app.api.deps import (
    AuthPrincipal,
    _QUOTA_LOCK,
    check_storage_quotas,
    ensure_project_access,
    get_accessible_project_ids,
    get_current_principal,
    require_scope,
)
from app.core.config import get_settings
from app.core.security import (
    classify_media_kind,
    generate_share_token,
    generate_storage_key,
    generate_thumbnail_key,
    sanitize_filename,
    validate_file_extension_and_mime,
)
from app.db.session import get_db
from app.models.models import AuditLog, Folder, MediaFile, MultipartUploadSession, Project, ShareLink, User
from app.schemas.schemas import (
    CreateShareLinkRequest,
    MediaFileResponse,
    MediaListResponse,
    MultipartInitRequest,
    MultipartInitResponse,
    MultipartPartResponse,
    OverviewResponse,
    ShareLinkResponse,
    UpdateMediaRequest,
)
from app.services.audit import record_audit
from app.services.media_processor import (
    extract_audio_metadata,
    extract_image_metadata_and_thumbnail,
    extract_video_metadata_and_thumbnail,
    inspect_magic_bytes,
)
from app.services.storage import get_storage_service

router = APIRouter(prefix="/api/v1", tags=["Media"])


def _media_to_response(db: Session, m: MediaFile, owner_cache: dict[str, User] | None = None) -> MediaFileResponse:
    settings = get_settings()
    base = settings.fomm_public_url.rstrip("/")
    owner = None
    if owner_cache is not None and m.owner_id in owner_cache:
        owner = owner_cache[m.owner_id]
    else:
        owner = db.query(User).filter(User.id == m.owner_id).first()
        if owner_cache is not None and owner:
            owner_cache[m.owner_id] = owner

    return MediaFileResponse(
        id=m.id,
        project_id=m.project_id,
        folder_id=m.folder_id,
        owner_id=m.owner_id,
        owner_email=owner.email if owner else None,
        owner_name=owner.full_name if owner else None,
        filename=m.filename,
        extension=m.extension,
        content_type=m.content_type,
        media_kind=m.media_kind,
        size_bytes=m.size_bytes,
        checksum_sha256=m.checksum_sha256,
        width=m.width,
        height=m.height,
        duration_seconds=m.duration_seconds,
        tags=list(m.tags or []),
        custom_metadata=dict(m.custom_metadata or {}),
        is_public=m.is_public,
        download_count=m.download_count,
        has_thumbnail=bool(m.thumbnail_key),
        thumbnail_url=f"/api/v1/media/{m.id}/thumbnail" if m.thumbnail_key else None,
        download_url=f"/api/v1/media/{m.id}/download",
        stream_url=f"/api/v1/media/{m.id}/stream",
        public_url=f"{base}/api/v1/public/media/{m.id}" if m.is_public else None,
        created_at=m.created_at,
        updated_at=m.updated_at,
    )


def _share_to_response(link: ShareLink) -> ShareLinkResponse:
    base = get_settings().fomm_public_url.rstrip("/")
    return ShareLinkResponse(
        id=link.id,
        media_id=link.media_id,
        token=link.token,
        share_url=f"{base}/api/v1/share/{link.token}",
        expires_at=link.expires_at,
        max_downloads=link.max_downloads,
        download_count=link.download_count,
        is_revoked=link.is_revoked,
        created_at=link.created_at,
    )


def _stream_s3_body(body, chunk_size: int = 256 * 1024) -> Iterator[bytes]:
    try:
        while True:
            chunk = body.read(chunk_size)
            if not chunk:
                break
            yield chunk
    finally:
        body.close()


_ACTIVE_CONTENT_TYPES = {"image/svg+xml", "text/html", "application/xhtml+xml", "application/javascript", "text/javascript"}


def _serve_s3_media(
    media: MediaFile,
    range_header: str | None,
    as_attachment: bool,
    *,
    cache_control: str = "private, no-cache",
) -> StreamingResponse:
    storage = get_storage_service()
    s3_range: str | None = None
    status_code = 200
    is_active_content = (
        media.content_type.lower() in _ACTIVE_CONTENT_TYPES
        or media.extension.lower() in {".svg", ".html", ".htm", ".xhtml"}
    )
    headers: dict[str, str] = {
        "Accept-Ranges": "bytes",
        "Cache-Control": cache_control,
        "X-Content-Type-Options": "nosniff",
    }
    if is_active_content:
        headers["Content-Security-Policy"] = "default-src 'none'; sandbox"
    disposition = "attachment" if (as_attachment or is_active_content) else "inline"
    headers["Content-Disposition"] = f'{disposition}; filename="{media.filename}"'

    if range_header and range_header.startswith("bytes="):
        s3_range = range_header
        status_code = 206

    try:
        obj = storage.get_object(media.storage_key, range_header=s3_range)
    except Exception as exc:
        if "InvalidRange" in str(exc):
            raise HTTPException(status_code=416, detail="Requested Range Not Satisfiable.")
        raise HTTPException(status_code=404, detail="Media object could not be retrieved from storage.")

    if "ContentLength" in obj:
        headers["Content-Length"] = str(obj["ContentLength"])
    if "ContentRange" in obj:
        headers["Content-Range"] = obj["ContentRange"]
        status_code = 206

    return StreamingResponse(
        _stream_s3_body(obj["Body"]),
        status_code=status_code,
        media_type=media.content_type,
        headers=headers,
    )


@router.get("/overview", response_model=OverviewResponse)
def get_overview(
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    require_scope(principal, "media:read")
    settings = get_settings()
    project_ids = get_accessible_project_ids(db, principal)

    if not project_ids:
        return OverviewResponse(
            total_files=0,
            total_used_bytes=0,
            total_quota_bytes=principal.user.quota_bytes,
            storage_percent=0.0,
            low_storage_warning=False,
            images_count=0,
            images_bytes=0,
            videos_count=0,
            videos_bytes=0,
            audio_count=0,
            audio_bytes=0,
            documents_count=0,
            documents_bytes=0,
            total_downloads=0,
            users_count=1,
            projects_count=0,
            recent_activity=[],
        )

    rows = (
        db.query(
            MediaFile.media_kind,
            func.count(MediaFile.id),
            func.coalesce(func.sum(MediaFile.size_bytes), 0),
            func.coalesce(func.sum(MediaFile.download_count), 0),
        )
        .filter(MediaFile.project_id.in_(project_ids))
        .group_by(MediaFile.media_kind)
        .all()
    )

    counts = {"image": 0, "video": 0, "audio": 0, "document": 0}
    sizes = {"image": 0, "video": 0, "audio": 0, "document": 0}
    total_downloads = 0
    for kind, cnt, sz, dls in rows:
        key = kind if kind in counts else "document"
        counts[key] += int(cnt)
        sizes[key] += int(sz)
        total_downloads += int(dls)

    total_files = sum(counts.values())
    total_used = sum(sizes.values())
    total_quota = int(
        db.query(func.coalesce(func.sum(Project.quota_bytes), 0))
        .filter(Project.id.in_(project_ids))
        .scalar()
        or principal.user.quota_bytes
    )
    pct = round((total_used / total_quota * 100.0), 2) if total_quota > 0 else 0.0

    users_count = db.query(func.count(User.id)).scalar() if principal.is_admin else 1
    activity_q = db.query(AuditLog)
    if not principal.is_admin:
        activity_q = activity_q.filter(AuditLog.actor_user_id == principal.user.id)
    recent = activity_q.order_by(AuditLog.created_at.desc()).limit(8).all()

    return OverviewResponse(
        total_files=total_files,
        total_used_bytes=total_used,
        total_quota_bytes=total_quota,
        storage_percent=pct,
        low_storage_warning=pct >= settings.fomm_storage_warning_percent,
        images_count=counts["image"],
        images_bytes=sizes["image"],
        videos_count=counts["video"],
        videos_bytes=sizes["video"],
        audio_count=counts["audio"],
        audio_bytes=sizes["audio"],
        documents_count=counts["document"],
        documents_bytes=sizes["document"],
        total_downloads=total_downloads,
        users_count=int(users_count or 0),
        projects_count=len(project_ids),
        recent_activity=[
            {
                "id": a.id,
                "action": a.action,
                "actor_email": a.actor_email,
                "resource_type": a.resource_type,
                "resource_id": a.resource_id,
                "details": a.details,
                "created_at": a.created_at.isoformat(),
            }
            for a in recent
        ],
    )


@router.get("/media", response_model=MediaListResponse)
def list_media(
    project_id: str | None = Query(default=None),
    folder_id: str | None = Query(default=None),
    media_kind: str | None = Query(default=None),
    tag: str | None = Query(default=None),
    search: str | None = Query(default=None),
    is_public: bool | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=24, ge=1, le=100),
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
        return MediaListResponse(items=[], total=0, page=page, page_size=page_size)

    q = db.query(MediaFile).filter(MediaFile.project_id.in_(target_ids))
    if folder_id:
        q = q.filter(MediaFile.folder_id == folder_id)
    if media_kind and media_kind != "all":
        q = q.filter(MediaFile.media_kind == media_kind)
    if is_public is not None:
        q = q.filter(MediaFile.is_public.is_(is_public))

    rows = q.order_by(MediaFile.created_at.desc()).all()

    if search:
        term = search.lower().strip()
        rows = [
            m
            for m in rows
            if term in m.filename.lower()
            or term in m.id.lower()
            or any(term in str(t).lower() for t in (m.tags or []))
        ]
    if tag:
        tag_l = tag.lower().strip()
        rows = [m for m in rows if any(str(t).lower() == tag_l for t in (m.tags or []))]

    total = len(rows)
    start = (page - 1) * page_size
    page_rows = rows[start : start + page_size]

    owner_cache: dict[str, User] = {}
    return MediaListResponse(
        items=[_media_to_response(db, m, owner_cache) for m in page_rows],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post(
    "/media/upload",
    response_model=MediaFileResponse,
    status_code=status.HTTP_201_CREATED,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "required": ["file"],
                        "properties": {
                            "file": {"type": "string", "format": "binary"},
                            "project_id": {"type": "string"},
                            "folder_id": {"type": "string"},
                            "tags": {"type": "string"},
                        },
                    }
                }
            },
        }
    },
)
async def upload_media(
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    require_scope(principal, "media:write")
    settings = get_settings()

    # Reject obviously oversized payloads before parsing multipart form to temporary disk
    cl_header = request.headers.get("content-length")
    if cl_header:
        try:
            if int(cl_header) > settings.fomm_max_upload_bytes + 2 * 1024 * 1024:
                raise HTTPException(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    detail=f"File exceeds maximum allowed upload size of {settings.fomm_max_upload_bytes} bytes.",
                )
        except ValueError:
            pass

    form = await request.form()
    file = form.get("file")
    if not isinstance(file, StarletteUploadFile):
        raise HTTPException(status_code=422, detail="Missing required multipart 'file' field.")
    project_id = str(form.get("project_id")) if form.get("project_id") else None
    folder_id = str(form.get("folder_id")) if form.get("folder_id") else None
    tags = str(form.get("tags")) if form.get("tags") else None

    if not project_id:
        accessible = get_accessible_project_ids(db, principal)
        if not accessible:
            raise HTTPException(status_code=400, detail="No accessible project found. Specify project_id.")
        project_id = accessible[0]

    project = ensure_project_access(db, principal, project_id, write=True)

    if folder_id:
        folder = db.query(Folder).filter(Folder.id == folder_id, Folder.project_id == project.id).first()
        if not folder:
            raise HTTPException(status_code=404, detail="Target folder not found in this project.")

    try:
        safe_name, ext = validate_file_extension_and_mime(file.filename or "upload", file.content_type)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    content_type = (file.content_type or "application/octet-stream").split(";")[0].strip().lower()
    media_kind = classify_media_kind(content_type, ext)

    # Stream upload to a temp file while hashing, enforcing max upload size, and checking magic bytes
    hasher = hashlib.sha256()
    total_size = 0
    first_chunk = b""

    with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tmp:
        tmp_path = tmp.name
        try:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                if not first_chunk:
                    first_chunk = chunk[:128]
                    if not inspect_magic_bytes(first_chunk, ext):
                        raise HTTPException(
                            status_code=400,
                            detail=f"File content does not match declared file type '{ext}'.",
                        )
                total_size += len(chunk)
                if total_size > settings.fomm_max_upload_bytes:
                    raise HTTPException(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        detail=f"File exceeds maximum allowed upload size of {settings.fomm_max_upload_bytes} bytes.",
                    )
                hasher.update(chunk)
                tmp.write(chunk)
        except HTTPException:
            os.unlink(tmp_path)
            raise
        except Exception:
            os.unlink(tmp_path)
            raise

    try:
        if total_size == 0:
            raise HTTPException(status_code=400, detail="Cannot upload an empty file.")

        check_storage_quotas(db, principal.user, project, total_size)

        storage_key = generate_storage_key(project.id, ext)
        storage = get_storage_service()

        def _upload_and_process():
            with open(tmp_path, "rb") as fobj:
                storage.put_fileobj(storage_key, fobj, content_type)
            if media_kind == "image":
                return extract_image_metadata_and_thumbnail(tmp_path, ext)
            if media_kind == "video":
                return extract_video_metadata_and_thumbnail(tmp_path)
            if media_kind == "audio":
                return extract_audio_metadata(tmp_path)
            return None

        meta = await run_in_threadpool(_upload_and_process)

        parsed_tags = [t.strip().lower() for t in (tags or "").split(",") if t.strip()][:20]

        thumb_key: str | None = None
        if meta and meta.thumbnail_bytes:
            thumb_key = generate_thumbnail_key(project.id, os.path.splitext(os.path.basename(storage_key))[0])
            await run_in_threadpool(storage.put_bytes, thumb_key, meta.thumbnail_bytes, "image/webp")

        committed = False

        def _commit_media() -> MediaFile:
            nonlocal committed
            with _QUOTA_LOCK:
                check_storage_quotas(db, principal.user, project, total_size, lock=True)
                m = MediaFile(
                    project_id=project.id,
                    folder_id=folder_id,
                    owner_id=principal.user.id,
                    filename=safe_name,
                    extension=ext,
                    content_type=content_type,
                    media_kind=media_kind,
                    size_bytes=total_size,
                    checksum_sha256=hasher.hexdigest(),
                    storage_key=storage_key,
                    thumbnail_key=thumb_key,
                    width=meta.width if meta else None,
                    height=meta.height if meta else None,
                    duration_seconds=meta.duration_seconds if meta else None,
                    tags=parsed_tags,
                    custom_metadata={},
                    is_public=False,
                )
                db.add(m)
                db.commit()
                committed = True
                return m

        try:
            media = await run_in_threadpool(_commit_media)
        except Exception:
            if not committed:
                db.rollback()
                await run_in_threadpool(storage.delete_object, storage_key)
                if thumb_key:
                    await run_in_threadpool(storage.delete_object, thumb_key)
            raise
        db.refresh(media)
    finally:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)

    record_audit(
        db,
        action="media.uploaded",
        resource_type="media",
        resource_id=media.id,
        actor_user_id=principal.user.id,
        actor_email=principal.user.email,
        details={"filename": media.filename, "size_bytes": media.size_bytes, "project_id": project.id},
        request=request,
    )
    return _media_to_response(db, media)


# --- Resumable / Multipart Uploads ---
@router.post("/media/uploads/init", response_model=MultipartInitResponse, status_code=status.HTTP_201_CREATED)
def init_multipart_upload(
    payload: MultipartInitRequest,
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    require_scope(principal, "media:write")
    settings = get_settings()
    project = ensure_project_access(db, principal, payload.project_id, write=True)

    if payload.total_size_bytes > settings.fomm_max_upload_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"File exceeds maximum allowed upload size of {settings.fomm_max_upload_bytes} bytes.",
        )

    try:
        safe_name, ext = validate_file_extension_and_mime(payload.filename, payload.content_type)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    check_storage_quotas(db, principal.user, project, payload.total_size_bytes)

    storage_key = generate_storage_key(project.id, ext)
    storage = get_storage_service()
    s3_upload_id = storage.create_multipart_upload(storage_key, payload.content_type)

    session_obj = MultipartUploadSession(
        project_id=project.id,
        folder_id=payload.folder_id,
        owner_id=principal.user.id,
        filename=safe_name,
        extension=ext,
        content_type=payload.content_type,
        total_size_bytes=payload.total_size_bytes,
        storage_key=storage_key,
        s3_upload_id=s3_upload_id,
        parts=[],
        tags=[t.strip().lower() for t in payload.tags if t.strip()][:20],
        status="in_progress",
    )
    db.add(session_obj)
    db.commit()
    db.refresh(session_obj)
    return MultipartInitResponse(upload_id=session_obj.id)


@router.put("/media/uploads/{upload_id}/parts/{part_number}", response_model=MultipartPartResponse)
async def upload_multipart_part(
    upload_id: str,
    part_number: int,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    require_scope(principal, "media:write")
    if part_number < 1 or part_number > 10000:
        raise HTTPException(status_code=400, detail="part_number must be between 1 and 10000.")

    session_obj = db.query(MultipartUploadSession).filter(MultipartUploadSession.id == upload_id).first()
    if not session_obj or session_obj.status != "in_progress":
        raise HTTPException(status_code=404, detail="Active multipart upload session not found.")
    if session_obj.owner_id != principal.user.id and not principal.is_admin:
        raise HTTPException(status_code=403, detail="Not permitted to upload parts to this session.")
    ensure_project_access(db, principal, session_obj.project_id, write=True)

    settings = get_settings()
    other_parts = [p for p in (session_obj.parts or []) if p.get("PartNumber") != part_number]
    existing_other_bytes = sum(int(p.get("Size", 0)) for p in other_parts)
    max_allowed = min(session_obj.total_size_bytes, settings.fomm_max_upload_bytes)
    cl_header = request.headers.get("content-length")
    if cl_header:
        try:
            if existing_other_bytes + int(cl_header) > max_allowed:
                raise HTTPException(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    detail="Uploaded parts exceed declared file size or server upload limit.",
                )
        except ValueError:
            pass

    body = await request.body()
    if not body:
        raise HTTPException(status_code=400, detail="Part body cannot be empty.")
    if existing_other_bytes + len(body) > max_allowed:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Uploaded parts exceed declared file size or server upload limit.",
        )

    if part_number == 1 and not inspect_magic_bytes(body[:128], session_obj.extension):
        raise HTTPException(status_code=400, detail="File header does not match declared file extension.")

    storage = get_storage_service()
    etag = await run_in_threadpool(
        storage.upload_part, session_obj.storage_key, session_obj.s3_upload_id, part_number, body
    )

    other_parts.append({"PartNumber": part_number, "ETag": etag, "Size": len(body)})
    session_obj.parts = other_parts
    db.commit()

    return MultipartPartResponse(part_number=part_number, etag=etag)


@router.post("/media/uploads/{upload_id}/complete", response_model=MediaFileResponse)
def complete_multipart_upload(
    upload_id: str,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    require_scope(principal, "media:write")
    session_obj = db.query(MultipartUploadSession).filter(MultipartUploadSession.id == upload_id).first()
    if not session_obj or session_obj.status != "in_progress":
        raise HTTPException(status_code=404, detail="Active multipart upload session not found.")
    if session_obj.owner_id != principal.user.id and not principal.is_admin:
        raise HTTPException(status_code=403, detail="Not permitted to complete this upload.")
    project = ensure_project_access(db, principal, session_obj.project_id, write=True)
    if not session_obj.parts:
        raise HTTPException(status_code=400, detail="No parts uploaded yet.")

    settings = get_settings()
    actual_size = sum(int(p.get("Size", 0)) for p in session_obj.parts)
    if actual_size != session_obj.total_size_bytes:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Upload incomplete: received {actual_size} bytes, "
                f"expected {session_obj.total_size_bytes} bytes."
            ),
        )
    if actual_size > settings.fomm_max_upload_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"File exceeds maximum allowed upload size of {settings.fomm_max_upload_bytes} bytes.",
        )
    owner = db.query(User).filter(User.id == session_obj.owner_id).first() or principal.user
    storage = get_storage_service()
    s3_parts = [{"PartNumber": p["PartNumber"], "ETag": p["ETag"]} for p in session_obj.parts]
    media_kind = classify_media_kind(session_obj.content_type, session_obj.extension)

    completed_in_s3 = False
    committed = False
    try:
        with _QUOTA_LOCK:
            check_storage_quotas(db, owner, project, actual_size, lock=True)
            storage.complete_multipart_upload(session_obj.storage_key, session_obj.s3_upload_id, s3_parts)
            completed_in_s3 = True
            media = MediaFile(
                project_id=session_obj.project_id,
                folder_id=session_obj.folder_id,
                owner_id=session_obj.owner_id,
                filename=session_obj.filename,
                extension=session_obj.extension,
                content_type=session_obj.content_type,
                media_kind=media_kind,
                size_bytes=actual_size,
                storage_key=session_obj.storage_key,
                tags=list(session_obj.tags or []),
                custom_metadata={},
                is_public=False,
            )
            session_obj.status = "completed"
            db.add(media)
            db.commit()
            committed = True
    except Exception:
        if not committed:
            db.rollback()
            if completed_in_s3:
                storage.delete_object(session_obj.storage_key)
        raise
    db.refresh(media)

    record_audit(
        db,
        action="media.multipart_completed",
        resource_type="media",
        resource_id=media.id,
        actor_user_id=principal.user.id,
        actor_email=principal.user.email,
        details={"filename": media.filename, "size_bytes": media.size_bytes, "parts": len(s3_parts)},
        request=request,
    )
    return _media_to_response(db, media)


@router.delete("/media/uploads/{upload_id}", status_code=status.HTTP_204_NO_CONTENT)
def abort_multipart_upload(
    upload_id: str,
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    require_scope(principal, "media:write")
    session_obj = db.query(MultipartUploadSession).filter(MultipartUploadSession.id == upload_id).first()
    if not session_obj:
        raise HTTPException(status_code=404, detail="Multipart upload session not found.")
    if session_obj.owner_id != principal.user.id and not principal.is_admin:
        raise HTTPException(status_code=403, detail="Not permitted to abort this upload.")
    ensure_project_access(db, principal, session_obj.project_id, write=True)

    if session_obj.status == "in_progress":
        get_storage_service().abort_multipart_upload(session_obj.storage_key, session_obj.s3_upload_id)
        session_obj.status = "aborted"
        db.commit()


# --- Media Details, Update, Download, Stream, Thumbnail, Delete ---
@router.get("/media/{media_id}", response_model=MediaFileResponse)
def get_media_details(
    media_id: str,
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    require_scope(principal, "media:read")
    media = db.query(MediaFile).filter(MediaFile.id == media_id).first()
    if not media:
        raise HTTPException(status_code=404, detail="Media file not found.")
    ensure_project_access(db, principal, media.project_id, write=False)
    return _media_to_response(db, media)


@router.patch("/media/{media_id}", response_model=MediaFileResponse)
def update_media(
    media_id: str,
    payload: UpdateMediaRequest,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    require_scope(principal, "media:write")
    media = db.query(MediaFile).filter(MediaFile.id == media_id).first()
    if not media:
        raise HTTPException(status_code=404, detail="Media file not found.")
    ensure_project_access(db, principal, media.project_id, write=True)

    changes: dict = {}
    if payload.filename is not None:
        safe = sanitize_filename(payload.filename)
        if not safe.lower().endswith(media.extension):
            safe = f"{os.path.splitext(safe)[0]}{media.extension}"
        media.filename = safe
        changes["filename"] = safe

    if payload.move_to_root:
        media.folder_id = None
        changes["folder_id"] = None
    elif payload.folder_id is not None:
        folder = db.query(Folder).filter(Folder.id == payload.folder_id, Folder.project_id == media.project_id).first()
        if not folder:
            raise HTTPException(status_code=404, detail="Destination folder not found in this project.")
        media.folder_id = folder.id
        changes["folder_id"] = folder.id

    if payload.tags is not None:
        media.tags = sorted({t.strip().lower() for t in payload.tags if t.strip()})[:20]
        changes["tags"] = media.tags

    if payload.custom_metadata is not None:
        media.custom_metadata = payload.custom_metadata
        changes["custom_metadata"] = True

    if payload.is_public is not None:
        require_scope(principal, "media:share")
        media.is_public = payload.is_public
        changes["is_public"] = payload.is_public

    media.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(media)

    record_audit(
        db,
        action="media.permission_changed" if "is_public" in changes else "media.updated",
        resource_type="media",
        resource_id=media.id,
        actor_user_id=principal.user.id,
        actor_email=principal.user.email,
        details=changes,
        request=request,
    )
    return _media_to_response(db, media)


@router.get("/media/{media_id}/download")
def download_media(
    media_id: str,
    request: Request,
    range_header: str | None = Header(default=None, alias="Range"),
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    require_scope(principal, "media:read")
    media = db.query(MediaFile).filter(MediaFile.id == media_id).first()
    if not media:
        raise HTTPException(status_code=404, detail="Media file not found.")
    ensure_project_access(db, principal, media.project_id, write=False)

    media.download_count += 1
    db.commit()
    record_audit(
        db,
        action="media.downloaded",
        resource_type="media",
        resource_id=media.id,
        actor_user_id=principal.user.id,
        actor_email=principal.user.email,
        details={"filename": media.filename},
        request=request,
    )
    return _serve_s3_media(media, range_header, as_attachment=True)


@router.get("/media/{media_id}/stream")
def stream_media(
    media_id: str,
    range_header: str | None = Header(default=None, alias="Range"),
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    require_scope(principal, "media:read")
    media = db.query(MediaFile).filter(MediaFile.id == media_id).first()
    if not media:
        raise HTTPException(status_code=404, detail="Media file not found.")
    ensure_project_access(db, principal, media.project_id, write=False)
    return _serve_s3_media(media, range_header, as_attachment=False)


@router.get("/media/{media_id}/thumbnail")
def get_thumbnail(
    media_id: str,
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    require_scope(principal, "media:read")
    media = db.query(MediaFile).filter(MediaFile.id == media_id).first()
    if not media or not media.thumbnail_key:
        raise HTTPException(status_code=404, detail="Thumbnail not available.")
    ensure_project_access(db, principal, media.project_id, write=False)
    obj = get_storage_service().get_object(media.thumbnail_key)
    data = obj["Body"].read()
    return Response(content=data, media_type="image/webp", headers={"Cache-Control": "private, max-age=3600"})


@router.delete("/media/{media_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_media(
    media_id: str,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    require_scope(principal, "media:delete")
    media = db.query(MediaFile).filter(MediaFile.id == media_id).first()
    if not media:
        raise HTTPException(status_code=404, detail="Media file not found.")
    ensure_project_access(db, principal, media.project_id, write=True)

    storage = get_storage_service()
    storage.delete_object(media.storage_key)
    if media.thumbnail_key:
        storage.delete_object(media.thumbnail_key)

    filename = media.filename
    db.delete(media)
    db.commit()

    record_audit(
        db,
        action="media.deleted",
        resource_type="media",
        resource_id=media_id,
        actor_user_id=principal.user.id,
        actor_email=principal.user.email,
        details={"filename": filename},
        request=request,
    )


# --- Share Links & Public Access ---
@router.get("/media/{media_id}/shares", response_model=list[ShareLinkResponse])
def list_share_links(
    media_id: str,
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    require_scope(principal, "media:read")
    media = db.query(MediaFile).filter(MediaFile.id == media_id).first()
    if not media:
        raise HTTPException(status_code=404, detail="Media file not found.")
    ensure_project_access(db, principal, media.project_id, write=False)
    links = db.query(ShareLink).filter(ShareLink.media_id == media.id).order_by(ShareLink.created_at.desc()).all()
    return [_share_to_response(l) for l in links]


@router.post("/media/{media_id}/shares", response_model=ShareLinkResponse, status_code=status.HTTP_201_CREATED)
def create_share_link(
    media_id: str,
    payload: CreateShareLinkRequest,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    require_scope(principal, "media:share")
    media = db.query(MediaFile).filter(MediaFile.id == media_id).first()
    if not media:
        raise HTTPException(status_code=404, detail="Media file not found.")
    ensure_project_access(db, principal, media.project_id, write=True)

    link = ShareLink(
        media_id=media.id,
        created_by=principal.user.id,
        token=generate_share_token(),
        expires_at=datetime.now(timezone.utc) + timedelta(hours=payload.expires_in_hours),
        max_downloads=payload.max_downloads,
    )
    db.add(link)
    db.commit()
    db.refresh(link)

    record_audit(
        db,
        action="share.created",
        resource_type="share_link",
        resource_id=link.id,
        actor_user_id=principal.user.id,
        actor_email=principal.user.email,
        details={"media_id": media.id, "expires_at": link.expires_at.isoformat()},
        request=request,
    )
    return _share_to_response(link)


@router.delete("/shares/{share_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_share_link(
    share_id: str,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    db: Session = Depends(get_db),
):
    require_scope(principal, "media:share")
    link = db.query(ShareLink).filter(ShareLink.id == share_id).first()
    if not link:
        raise HTTPException(status_code=404, detail="Share link not found.")
    media = db.query(MediaFile).filter(MediaFile.id == link.media_id).first()
    if media:
        ensure_project_access(db, principal, media.project_id, write=True)
    link.is_revoked = True
    db.commit()

    record_audit(
        db,
        action="share.revoked",
        resource_type="share_link",
        resource_id=link.id,
        actor_user_id=principal.user.id,
        actor_email=principal.user.email,
        request=request,
    )


@router.get("/public/media/{media_id}")
def get_public_media(
    media_id: str,
    range_header: str | None = Header(default=None, alias="Range"),
    db: Session = Depends(get_db),
):
    media = db.query(MediaFile).filter(MediaFile.id == media_id, MediaFile.is_public.is_(True)).first()
    if not media:
        raise HTTPException(status_code=404, detail="Public media file not found.")
    media.download_count += 1
    db.commit()
    return _serve_s3_media(media, range_header, as_attachment=False, cache_control="no-cache")


@router.get("/share/{token}")
def access_share_link(
    token: str,
    range_header: str | None = Header(default=None, alias="Range"),
    db: Session = Depends(get_db),
):
    link = db.query(ShareLink).filter(ShareLink.token == token).first()
    if not link or link.is_revoked:
        raise HTTPException(status_code=404, detail="Share link is invalid or has been revoked.")

    now = datetime.now(timezone.utc)
    exp = link.expires_at if link.expires_at.tzinfo else link.expires_at.replace(tzinfo=timezone.utc)
    if exp < now:
        raise HTTPException(status_code=410, detail="Share link has expired.")

    media = db.query(MediaFile).filter(MediaFile.id == link.media_id).first()
    if not media:
        raise HTTPException(status_code=404, detail="Shared media file no longer exists.")

    res = db.execute(
        update(ShareLink)
        .where(
            ShareLink.id == link.id,
            ShareLink.is_revoked.is_(False),
            or_(ShareLink.max_downloads.is_(None), ShareLink.download_count < ShareLink.max_downloads),
        )
        .values(download_count=ShareLink.download_count + 1)
    )
    if res.rowcount != 1:
        db.rollback()
        raise HTTPException(status_code=410, detail="Share link download limit reached.")

    db.execute(
        update(MediaFile)
        .where(MediaFile.id == media.id)
        .values(download_count=MediaFile.download_count + 1)
    )
    db.commit()
    return _serve_s3_media(media, range_header, as_attachment=False, cache_control="no-store")
