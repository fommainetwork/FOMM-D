import type {
  ApiKeyItem,
  AuditLogItem,
  FolderItem,
  MediaFile,
  MediaListResponse,
  OverviewStats,
  ProjectItem,
  ShareLinkItem,
  UserSummary,
  VpnPeerItem,
} from "../types/api";

const TOKEN_STORAGE_KEY = "fomm_access_token";

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

export function withAuthQuery(url: string): string {
  const token = getToken();
  if (!token) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}access_token=${encodeURIComponent(token)}`;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(init.headers);
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (init.body && !(init.body instanceof FormData) && !(init.body instanceof Blob) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(path, { ...init, headers });
  if (res.status === 204) {
    return undefined as unknown as T;
  }

  let data: any = null;
  const contentType = res.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    data = await res.json();
  }

  if (!res.ok) {
    const msg =
      data?.error?.message ||
      data?.detail ||
      `Request failed with status ${res.status}`;
    throw new ApiError(msg, res.status);
  }
  return data as T;
}

export const api = {
  // System & Auth
  health: () => request<{ status: string; database: string; object_storage: string }>("/api/v1/health"),
  setupStatus: () => request<{ needs_setup: boolean; app_name: string; version: string }>("/api/v1/auth/setup-status"),
  initialSetup: (body: { email: string; full_name: string; password: string; default_project_name: string }) =>
    request<{ access_token: string; user: UserSummary }>("/api/v1/auth/setup", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  login: (email: string, password: string) =>
    request<{ access_token: string; user: UserSummary }>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  logout: () => request<void>("/api/v1/auth/logout", { method: "POST" }),
  me: () => request<UserSummary>("/api/v1/auth/me"),
  settings: () => request<Record<string, any>>("/api/v1/settings"),

  // Overview
  overview: () => request<OverviewStats>("/api/v1/overview"),

  // Projects & Users
  listProjects: () => request<ProjectItem[]>("/api/v1/projects"),
  createProject: (body: { name: string; description: string; quota_bytes?: number }) =>
    request<ProjectItem>("/api/v1/projects", { method: "POST", body: JSON.stringify(body) }),
  listUsers: () => request<UserSummary[]>("/api/v1/users"),
  createUser: (body: { email: string; full_name: string; password: string; role: string; quota_bytes?: number }) =>
    request<UserSummary>("/api/v1/users", { method: "POST", body: JSON.stringify(body) }),
  updateUser: (userId: string, body: Partial<{ role: string; is_active: boolean; quota_bytes: number }>) =>
    request<UserSummary>(`/api/v1/users/${userId}`, { method: "PATCH", body: JSON.stringify(body) }),
  addProjectMember: (projectId: string, userId: string, role: string) =>
    request<void>(`/api/v1/projects/${projectId}/members`, {
      method: "POST",
      body: JSON.stringify({ user_id: userId, role }),
    }),

  // Folders
  listFolders: (projectId?: string) =>
    request<FolderItem[]>(projectId ? `/api/v1/folders?project_id=${encodeURIComponent(projectId)}` : "/api/v1/folders"),
  createFolder: (body: { project_id: string; name: string; parent_id?: string | null }) =>
    request<FolderItem>("/api/v1/folders", { method: "POST", body: JSON.stringify(body) }),
  deleteFolder: (folderId: string) => request<void>(`/api/v1/folders/${folderId}`, { method: "DELETE" }),

  // Media
  listMedia: (params: {
    project_id?: string;
    folder_id?: string;
    media_kind?: string;
    tag?: string;
    search?: string;
    page?: number;
    page_size?: number;
  }) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "" && v !== "all") {
        qs.set(k, String(v));
      }
    });
    return request<MediaListResponse>(`/api/v1/media?${qs.toString()}`);
  },
  updateMedia: (
    mediaId: string,
    body: {
      filename?: string;
      folder_id?: string | null;
      move_to_root?: boolean;
      tags?: string[];
      is_public?: boolean;
    }
  ) => request<MediaFile>(`/api/v1/media/${mediaId}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteMedia: (mediaId: string) => request<void>(`/api/v1/media/${mediaId}`, { method: "DELETE" }),

  // Shares
  listShares: (mediaId: string) => request<ShareLinkItem[]>(`/api/v1/media/${mediaId}/shares`),
  createShare: (mediaId: string, expiresInHours: number, maxDownloads?: number | null) =>
    request<ShareLinkItem>(`/api/v1/media/${mediaId}/shares`, {
      method: "POST",
      body: JSON.stringify({ expires_in_hours: expiresInHours, max_downloads: maxDownloads || null }),
    }),
  revokeShare: (shareId: string) => request<void>(`/api/v1/shares/${shareId}`, { method: "DELETE" }),

  // API Keys
  listApiKeys: () => request<ApiKeyItem[]>("/api/v1/api-keys"),
  createApiKey: (body: { name: string; project_id?: string | null; scopes: string[]; expires_in_days?: number | null }) =>
    request<ApiKeyItem>("/api/v1/api-keys", { method: "POST", body: JSON.stringify(body) }),
  revokeApiKey: (keyId: string) => request<void>(`/api/v1/api-keys/${keyId}`, { method: "DELETE" }),

  // Audit Logs
  listAuditLogs: (action?: string) =>
    request<AuditLogItem[]>(action ? `/api/v1/audit-logs?action=${encodeURIComponent(action)}` : "/api/v1/audit-logs"),

  // VPN
  vpnStatus: () => request<Record<string, any>>("/api/v1/vpn/status"),
  listVpnPeers: () => request<VpnPeerItem[]>("/api/v1/vpn/peers"),
  createVpnPeer: (deviceName: string) =>
    request<VpnPeerItem>("/api/v1/vpn/peers", {
      method: "POST",
      body: JSON.stringify({ device_name: deviceName }),
    }),
  revokeVpnPeer: (peerId: string) => request<void>(`/api/v1/vpn/peers/${peerId}`, { method: "DELETE" }),
};

/**
 * Upload a file with progress tracking.
 * Files > 10 MiB automatically use chunked S3 multipart upload for resumability and reliability.
 */
export async function uploadMediaWithProgress(
  file: File,
  projectId: string,
  folderId: string | null,
  tags: string,
  onProgress: (percent: number) => void
): Promise<MediaFile> {
  const MULTIPART_THRESHOLD = 10 * 1024 * 1024;
  const CHUNK_SIZE = 5 * 1024 * 1024;

  if (file.size <= MULTIPART_THRESHOLD) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/v1/media/upload");
      const token = getToken();
      if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);

      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable) {
          onProgress(Math.round((evt.loaded / evt.total) * 100));
        }
      };
      xhr.onload = () => {
        try {
          const parsed = JSON.parse(xhr.responseText || "{}");
          if (xhr.status >= 200 && xhr.status < 300) {
            onProgress(100);
            resolve(parsed as MediaFile);
          } else {
            reject(new Error(parsed?.error?.message || `Upload failed (${xhr.status})`));
          }
        } catch {
          reject(new Error(`Upload failed (${xhr.status})`));
        }
      };
      xhr.onerror = () => reject(new Error("Network error while uploading file."));

      const fd = new FormData();
      fd.append("file", file);
      fd.append("project_id", projectId);
      if (folderId) fd.append("folder_id", folderId);
      if (tags.trim()) fd.append("tags", tags.trim());
      xhr.send(fd);
    });
  }

  // Chunked multipart upload
  const init = await request<{ upload_id: string }>("/api/v1/media/uploads/init", {
    method: "POST",
    body: JSON.stringify({
      project_id: projectId,
      folder_id: folderId,
      filename: file.name,
      content_type: file.type || "application/octet-stream",
      total_size_bytes: file.size,
      tags: tags.split(",").map((t) => t.trim()).filter(Boolean),
    }),
  });

  const totalParts = Math.ceil(file.size / CHUNK_SIZE);
  try {
    for (let part = 1; part <= totalParts; part++) {
      const start = (part - 1) * CHUNK_SIZE;
      const end = Math.min(start + CHUNK_SIZE, file.size);
      const chunk = file.slice(start, end);
      await request(`/api/v1/media/uploads/${init.upload_id}/parts/${part}`, {
        method: "PUT",
        body: chunk,
        headers: { "Content-Type": "application/octet-stream" },
      });
      onProgress(Math.round((part / totalParts) * 95));
    }
    const result = await request<MediaFile>(`/api/v1/media/uploads/${init.upload_id}/complete`, {
      method: "POST",
    });
    onProgress(100);
    return result;
  } catch (err) {
    await request(`/api/v1/media/uploads/${init.upload_id}`, { method: "DELETE" }).catch(() => {});
    throw err;
  }
}
