import hashlib
import os
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError

from app.core.config import get_settings

_ph = PasswordHasher(time_cost=2, memory_cost=65536, parallelism=2)

VALID_API_KEY_SCOPES = {
    "media:read",
    "media:write",
    "media:delete",
    "media:share",
    "admin",
}

EXTENSION_MIME_MAP: dict[str, set[str]] = {
    ".jpg": {"image/jpeg"},
    ".jpeg": {"image/jpeg"},
    ".png": {"image/png"},
    ".gif": {"image/gif"},
    ".webp": {"image/webp"},
    ".svg": {"image/svg+xml", "text/xml", "application/xml", "text/plain"},
    ".avif": {"image/avif", "application/octet-stream"},
    ".bmp": {"image/bmp", "image/x-ms-bmp"},
    ".mp4": {"video/mp4", "application/octet-stream"},
    ".webm": {"video/webm", "audio/webm"},
    ".mov": {"video/quicktime", "application/octet-stream"},
    ".mkv": {"video/x-matroska", "application/octet-stream"},
    ".mp3": {"audio/mpeg", "audio/mp3"},
    ".wav": {"audio/wav", "audio/x-wav", "audio/wave"},
    ".ogg": {"audio/ogg", "video/ogg", "application/ogg"},
    ".flac": {"audio/flac", "audio/x-flac"},
    ".m4a": {"audio/mp4", "audio/x-m4a"},
    ".pdf": {"application/pdf"},
    ".txt": {"text/plain"},
    ".json": {"application/json", "text/plain"},
    ".csv": {"text/csv", "text/plain"},
    ".zip": {"application/zip", "application/x-zip-compressed"},
}

SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._ -]+")


def hash_password(password: str) -> str:
    return _ph.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _ph.verify(password_hash, password_hash_or_plain := password) if False else _ph.verify(password_hash, password)
    except VerifyMismatchError:
        return False
    except Exception:
        return False


def create_access_token(user_id: str, email: str, role: str) -> tuple[str, str, datetime]:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(minutes=settings.fomm_jwt_expire_minutes)
    jti = str(uuid.uuid4())
    payload = {
        "sub": user_id,
        "email": email,
        "role": role,
        "jti": jti,
        "iat": int(now.timestamp()),
        "exp": int(expires_at.timestamp()),
    }
    token = jwt.encode(payload, settings.fomm_jwt_secret, algorithm="HS256")
    return token, jti, expires_at


def decode_access_token(token: str) -> dict[str, Any]:
    settings = get_settings()
    return jwt.decode(token, settings.fomm_jwt_secret, algorithms=["HS256"])


def generate_api_key() -> tuple[str, str, str]:
    """Return (raw_key, key_prefix, sha256_hash). Raw key is shown only once."""
    secret_part = secrets.token_urlsafe(32)
    raw_key = f"fomm_{secret_part}"
    prefix = raw_key[:14]
    key_hash = hashlib.sha256(raw_key.encode("utf-8")).hexdigest()
    return raw_key, prefix, key_hash


def hash_api_key(raw_key: str) -> str:
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()


def generate_share_token() -> str:
    return secrets.token_urlsafe(32)


def sanitize_filename(filename: str) -> str:
    """Strip any directory components, null bytes, or traversal attempts."""
    cleaned = filename.replace("\\", "/").split("/")[-1].replace("\x00", "").strip()
    cleaned = SAFE_FILENAME_RE.sub("_", cleaned)
    cleaned = cleaned.lstrip(".")
    if not cleaned:
        cleaned = f"file_{uuid.uuid4().hex[:8]}"
    return cleaned[:200]


def validate_file_extension_and_mime(filename: str, content_type: str | None) -> tuple[str, str]:
    """Validate extension against allowlist and content-type compatibility."""
    settings = get_settings()
    safe_name = sanitize_filename(filename)
    _, ext = os.path.splitext(safe_name)
    ext = ext.lower()
    if not ext or ext not in settings.allowed_extensions_set:
        raise ValueError(f"File extension '{ext or '(none)'}' is not permitted.")

    mime = (content_type or "application/octet-stream").split(";")[0].strip().lower()
    allowed_mimes = EXTENSION_MIME_MAP.get(ext)
    if allowed_mimes and mime not in allowed_mimes and mime != "application/octet-stream":
        raise ValueError(f"Content-Type '{mime}' does not match extension '{ext}'.")
    return safe_name, ext


def classify_media_kind(content_type: str, ext: str) -> str:
    if content_type.startswith("image/") or ext in {".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg", ".avif", ".bmp"}:
        return "image"
    if content_type.startswith("video/") or ext in {".mp4", ".webm", ".mov", ".mkv"}:
        return "video"
    if content_type.startswith("audio/") or ext in {".mp3", ".wav", ".ogg", ".flac", ".m4a"}:
        return "audio"
    return "document"


def generate_storage_key(project_id: str, ext: str) -> str:
    """Generate a safe, non-guessable S3 object key independent of user input paths."""
    now = datetime.now(timezone.utc)
    return f"projects/{project_id}/{now.year:04d}/{now.month:02d}/{uuid.uuid4().hex}{ext}"


def generate_thumbnail_key(project_id: str, media_id: str) -> str:
    return f"thumbnails/{project_id}/{media_id}.webp"
