export interface UserSummary {
  id: string;
  email: string;
  full_name: string;
  role: "admin" | "editor" | "viewer";
  is_active: boolean;
  quota_bytes: number;
  used_bytes: number;
  created_at: string;
  last_login_at: string | null;
}

export interface ProjectItem {
  id: string;
  name: string;
  slug: string;
  description: string;
  quota_bytes: number;
  used_bytes: number;
  file_count: number;
  member_count: number;
  warning: boolean;
  created_at: string;
}

export interface FolderItem {
  id: string;
  project_id: string;
  parent_id: string | null;
  name: string;
  file_count: number;
  created_at: string;
}

export interface MediaFile {
  id: string;
  project_id: string;
  folder_id: string | null;
  owner_id: string;
  owner_email: string | null;
  owner_name: string | null;
  filename: string;
  extension: string;
  content_type: string;
  media_kind: "image" | "video" | "audio" | "document";
  size_bytes: number;
  checksum_sha256: string | null;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  tags: string[];
  custom_metadata: Record<string, unknown>;
  is_public: boolean;
  download_count: number;
  has_thumbnail: boolean;
  thumbnail_url: string | null;
  download_url: string;
  stream_url: string;
  public_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface MediaListResponse {
  items: MediaFile[];
  total: number;
  page: number;
  page_size: number;
}

export interface ShareLinkItem {
  id: string;
  media_id: string;
  token: string;
  share_url: string;
  expires_at: string;
  max_downloads: number | null;
  download_count: number;
  is_revoked: boolean;
  created_at: string;
}

export interface ApiKeyItem {
  id: string;
  name: string;
  key_prefix: string;
  project_id: string | null;
  scopes: string[];
  is_revoked: boolean;
  last_used_at: string | null;
  expires_at: string | null;
  created_at: string;
  raw_key?: string;
}

export interface AuditLogItem {
  id: string;
  actor_user_id: string | null;
  actor_email: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  details: Record<string, unknown>;
  ip_address: string | null;
  created_at: string;
}

export interface VpnPeerItem {
  id: string;
  user_id: string | null;
  device_name: string;
  public_key: string;
  assigned_ip: string;
  allowed_ips: string;
  is_revoked: boolean;
  created_at: string;
  revoked_at: string | null;
  client_config?: string;
  qr_svg?: string;
}

export interface OverviewStats {
  total_files: number;
  total_used_bytes: number;
  total_quota_bytes: number;
  storage_percent: number;
  low_storage_warning: boolean;
  images_count: number;
  images_bytes: number;
  videos_count: number;
  videos_bytes: number;
  audio_count: number;
  audio_bytes: number;
  documents_count: number;
  documents_bytes: number;
  total_downloads: number;
  users_count: number;
  projects_count: number;
  recent_activity: AuditLogItem[];
}

export interface UploadQueueItem {
  id: string;
  file: File;
  projectId: string;
  folderId: string | null;
  tags: string;
  progress: number;
  status: "queued" | "uploading" | "completed" | "error";
  error?: string;
  result?: MediaFile;
}
