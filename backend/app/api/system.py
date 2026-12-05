import shutil
from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.api.deps import AuthPrincipal, get_current_principal
from app.core.config import get_settings
from app.db.session import get_db
from app.services.storage import get_storage_service

router = APIRouter(prefix="/api/v1", tags=["System"])


@router.get("/health")
def health_check(db: Session = Depends(get_db)):
    db_ok = False
    try:
        db.execute(text("SELECT 1"))
        db_ok = True
    except Exception:
        db_ok = False

    s3_ok = get_storage_service().health_check()
    disk = shutil.disk_usage("/")
    disk_free_pct = round(disk.free / disk.total * 100.0, 2) if disk.total else 0.0

    overall = "ok" if (db_ok and s3_ok) else "degraded"
    return {
        "status": overall,
        "database": "ok" if db_ok else "error",
        "object_storage": "ok" if s3_ok else "error",
        "disk": {
            "total_bytes": disk.total,
            "free_bytes": disk.free,
            "free_percent": disk_free_pct,
        },
    }


@router.get("/settings")
def get_system_settings(_: AuthPrincipal = Depends(get_current_principal)):
    settings = get_settings()
    disk = shutil.disk_usage("/")
    return {
        "app_name": settings.app_name,
        "version": settings.app_version,
        "public_url": settings.fomm_public_url,
        "max_upload_bytes": settings.fomm_max_upload_bytes,
        "default_user_quota_bytes": settings.fomm_default_user_quota_bytes,
        "default_project_quota_bytes": settings.fomm_default_project_quota_bytes,
        "storage_warning_percent": settings.fomm_storage_warning_percent,
        "rate_limit_per_minute": settings.fomm_rate_limit_per_minute,
        "upload_rate_limit_per_minute": settings.fomm_upload_rate_limit_per_minute,
        "allowed_extensions": sorted(settings.allowed_extensions_set),
        "s3_bucket": settings.s3_bucket,
        "disk_total_bytes": disk.total,
        "disk_free_bytes": disk.free,
        "offline_mode": True,
    }
