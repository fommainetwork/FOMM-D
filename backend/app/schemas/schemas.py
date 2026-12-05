from datetime import datetime
from typing import Annotated, Any
from pydantic import BaseModel, Field

LocalEmail = Annotated[str, Field(min_length=5, max_length=255, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")]


# --- Auth ---
class SetupStatusResponse(BaseModel):
    needs_setup: bool
    app_name: str
    version: str


class InitialSetupRequest(BaseModel):
    email: LocalEmail
    full_name: str = Field(min_length=2, max_length=200)
    password: str = Field(min_length=12, max_length=128)
    default_project_name: str = Field(default="Default Media Project", min_length=2, max_length=160)


class LoginRequest(BaseModel):
    email: LocalEmail
    password: str = Field(min_length=1, max_length=128)


class UserSummary(BaseModel):
    id: str
    email: str
    full_name: str
    role: str
    is_active: bool
    quota_bytes: int
    used_bytes: int = 0
    created_at: datetime
    last_login_at: datetime | None = None


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_at: datetime
    user: UserSummary


# --- Users & Projects ---
class CreateUserRequest(BaseModel):
    email: LocalEmail
    full_name: str = Field(min_length=2, max_length=200)
    password: str = Field(min_length=12, max_length=128)
    role: str = Field(default="editor", pattern="^(admin|editor|viewer)$")
    quota_bytes: int | None = Field(default=None, ge=1_048_576)


class UpdateUserRequest(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=200)
    role: str | None = Field(default=None, pattern="^(admin|editor|viewer)$")
    is_active: bool | None = None
    quota_bytes: int | None = Field(default=None, ge=1_048_576)


class CreateProjectRequest(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    description: str = Field(default="", max_length=2000)
    quota_bytes: int | None = Field(default=None, ge=1_048_576)


class UpdateProjectRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    description: str | None = Field(default=None, max_length=2000)
    quota_bytes: int | None = Field(default=None, ge=1_048_576)


class ProjectMemberRequest(BaseModel):
    user_id: str
    role: str = Field(default="editor", pattern="^(owner|editor|viewer)$")


class ProjectResponse(BaseModel):
    id: str
    name: str
    slug: str
    description: str
    quota_bytes: int
    used_bytes: int = 0
    file_count: int = 0
    member_count: int = 0
    warning: bool = False
    created_at: datetime


# --- API Keys ---
class CreateApiKeyRequest(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    project_id: str | None = None
    scopes: list[str] = Field(default_factory=lambda: ["media:read", "media:write"])
    expires_in_days: int | None = Field(default=None, ge=1, le=3650)


class ApiKeyResponse(BaseModel):
    id: str
    name: str
    key_prefix: str
    project_id: str | None
    scopes: list[str]
    is_revoked: bool
    last_used_at: datetime | None
    expires_at: datetime | None
    created_at: datetime


class ApiKeyCreatedResponse(ApiKeyResponse):
    raw_key: str


# --- Folders ---
class CreateFolderRequest(BaseModel):
    project_id: str
    parent_id: str | None = None
    name: str = Field(min_length=1, max_length=160)


class UpdateFolderRequest(BaseModel):
    name: str = Field(min_length=1, max_length=160)


class FolderResponse(BaseModel):
    id: str
    project_id: str
    parent_id: str | None
    name: str
    file_count: int = 0
    created_at: datetime


# --- Media ---
class MediaFileResponse(BaseModel):
    id: str
    project_id: str
    folder_id: str | None
    owner_id: str
    owner_email: str | None = None
    owner_name: str | None = None
    filename: str
    extension: str
    content_type: str
    media_kind: str
    size_bytes: int
    checksum_sha256: str | None = None
    width: int | None = None
    height: int | None = None
    duration_seconds: float | None = None
    tags: list[str]
    custom_metadata: dict[str, Any]
    is_public: bool
    download_count: int
    has_thumbnail: bool
    thumbnail_url: str | None = None
    download_url: str
    stream_url: str
    public_url: str | None = None
    created_at: datetime
    updated_at: datetime


class MediaListResponse(BaseModel):
    items: list[MediaFileResponse]
    total: int
    page: int
    page_size: int


class UpdateMediaRequest(BaseModel):
    filename: str | None = Field(default=None, min_length=1, max_length=255)
    folder_id: str | None = None
    move_to_root: bool = False
    tags: list[str] | None = None
    custom_metadata: dict[str, Any] | None = None
    is_public: bool | None = None


class CreateShareLinkRequest(BaseModel):
    expires_in_hours: int = Field(default=24, ge=1, le=24 * 90)
    max_downloads: int | None = Field(default=None, ge=1, le=10000)


class ShareLinkResponse(BaseModel):
    id: str
    media_id: str
    token: str
    share_url: str
    expires_at: datetime
    max_downloads: int | None
    download_count: int
    is_revoked: bool
    created_at: datetime


class MultipartInitRequest(BaseModel):
    project_id: str
    folder_id: str | None = None
    filename: str = Field(min_length=1, max_length=255)
    content_type: str = Field(default="application/octet-stream", max_length=128)
    total_size_bytes: int = Field(gt=0)
    tags: list[str] = Field(default_factory=list)


class MultipartInitResponse(BaseModel):
    upload_id: str
    part_size_recommended_bytes: int = 5 * 1024 * 1024


class MultipartPartResponse(BaseModel):
    part_number: int
    etag: str


class OverviewResponse(BaseModel):
    total_files: int
    total_used_bytes: int
    total_quota_bytes: int
    storage_percent: float
    low_storage_warning: bool
    images_count: int
    images_bytes: int
    videos_count: int
    videos_bytes: int
    audio_count: int
    audio_bytes: int
    documents_count: int
    documents_bytes: int
    total_downloads: int
    users_count: int
    projects_count: int
    recent_activity: list[dict[str, Any]]


# --- Audit Logs ---
class AuditLogResponse(BaseModel):
    id: str
    actor_user_id: str | None
    actor_email: str | None
    action: str
    resource_type: str
    resource_id: str | None
    details: dict[str, Any]
    ip_address: str | None
    created_at: datetime


# --- VPN ---
class CreateVpnPeerRequest(BaseModel):
    device_name: str = Field(min_length=2, max_length=120)
    user_id: str | None = None


class VpnPeerResponse(BaseModel):
    id: str
    user_id: str | None
    device_name: str
    public_key: str
    assigned_ip: str
    allowed_ips: str
    is_revoked: bool
    created_at: datetime
    revoked_at: datetime | None = None


class VpnPeerCreatedResponse(VpnPeerResponse):
    client_config: str
    qr_svg: str
