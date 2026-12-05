import React, { useEffect, useState } from "react";
import {
  Check,
  Copy,
  Download,
  KeyRound,
  Plus,
  Shield,
  Trash2,
  Users,
  Wifi,
} from "lucide-react";
import { api } from "../api/client";
import type { ApiKeyItem, AuditLogItem, ProjectItem, UserSummary, VpnPeerItem } from "../types/api";
import { formatBytes, formatDateTime } from "../utils/format";

interface ToastFn {
  (msg: string, tone?: "success" | "error"): void;
}

/* ==================== API KEYS VIEW ==================== */
export const ApiKeysView: React.FC<{ projects: ProjectItem[]; isAdmin: boolean; onToast: ToastFn }> = ({
  projects,
  isAdmin,
  onToast,
}) => {
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [name, setName] = useState("");
  const [projectId, setProjectId] = useState("");
  const [scopes, setScopes] = useState<string[]>(["media:read", "media:write"]);
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = () => api.listApiKeys().then(setKeys).catch(() => {});
  useEffect(() => {
    load();
  }, []);

  const allScopes = isAdmin
    ? ["media:read", "media:write", "media:delete", "media:share", "admin"]
    : ["media:read", "media:write", "media:delete", "media:share"];

  const toggleScope = (s: string) => {
    setScopes((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.createApiKey({
        name,
        project_id: projectId || null,
        scopes,
      });
      setCreatedKey(res.raw_key || null);
      setName("");
      load();
      onToast("API key generated");
    } catch (err: any) {
      onToast(err.message || "Failed to create API key", "error");
    }
  };

  const handleRevoke = async (id: string) => {
    try {
      await api.revokeApiKey(id);
      load();
      onToast("API key revoked");
    } catch (err: any) {
      onToast(err.message || "Failed to revoke key", "error");
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">API Keys</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Create scoped API keys for external websites and applications. Storage credentials are never exposed.
        </p>
      </div>

      {createdKey && (
        <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 space-y-2">
          <div className="text-sm font-semibold text-emerald-900">
            Save this API key now — it will never be displayed again:
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 rounded-xl bg-white border border-emerald-200 px-3 py-2 text-xs font-mono text-slate-900 break-all">
              {createdKey}
            </code>
            <button
              onClick={() => {
                navigator.clipboard.writeText(createdKey);
                setCopied(true);
                setTimeout(() => setCopied(false), 1800);
              }}
              className="px-3 py-2 rounded-xl bg-emerald-600 text-white text-xs font-medium flex items-center gap-1.5"
            >
              {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              Copy
            </button>
          </div>
        </div>
      )}

      <form onSubmit={handleCreate} className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-blue-600" /> Generate New API Key
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Key Name</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Production Website Backend"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Project Scope</label>
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
            >
              <option value="">All accessible projects</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <span className="block text-xs font-medium text-slate-700 mb-2">Permissions</span>
          <div className="flex flex-wrap gap-2">
            {allScopes.map((s) => (
              <button
                type="button"
                key={s}
                onClick={() => toggleScope(s)}
                className={`px-3 py-1 rounded-lg text-xs font-medium border transition-colors ${
                  scopes.includes(s)
                    ? "bg-blue-50 border-blue-300 text-blue-700"
                    : "bg-white border-slate-200 text-slate-600"
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
        <button
          type="submit"
          className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium px-4 py-2"
        >
          <Plus className="w-4 h-4" /> Create API Key
        </button>
      </form>

      <div className="bg-white rounded-2xl border border-slate-200/80 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="px-4 py-3 font-semibold">Name</th>
              <th className="px-4 py-3 font-semibold">Prefix</th>
              <th className="px-4 py-3 font-semibold">Scopes</th>
              <th className="px-4 py-3 font-semibold">Last Used</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {keys.map((k) => (
              <tr key={k.id}>
                <td className="px-4 py-3 font-medium text-slate-900">{k.name}</td>
                <td className="px-4 py-3 font-mono text-slate-600">{k.key_prefix}…</td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap gap-1">
                    {k.scopes.map((s) => (
                      <span key={s} className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px]">
                        {s}
                      </span>
                    ))}
                  </div>
                </td>
                <td className="px-4 py-3 text-slate-600">{formatDateTime(k.last_used_at)}</td>
                <td className="px-4 py-3">
                  {k.is_revoked ? (
                    <span className="px-2 py-0.5 rounded-full bg-red-50 text-red-700">Revoked</span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">Active</span>
                  )}
                </td>
                <td className="px-4 py-3 text-right">
                  {!k.is_revoked && (
                    <button
                      onClick={() => handleRevoke(k.id)}
                      className="text-red-600 hover:text-red-800 font-medium"
                    >
                      Revoke
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {keys.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                  No API keys created yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/* ==================== USERS & PROJECTS VIEW ==================== */
export const UsersProjectsView: React.FC<{
  isAdmin: boolean;
  projects: ProjectItem[];
  onRefreshProjects: () => void;
  onToast: ToastFn;
}> = ({ isAdmin, projects, onRefreshProjects, onToast }) => {
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("editor");
  const [projName, setProjName] = useState("");
  const [projDesc, setProjDesc] = useState("");

  const loadUsers = () => {
    if (isAdmin) api.listUsers().then(setUsers).catch(() => {});
  };
  useEffect(() => {
    loadUsers();
  }, [isAdmin]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createUser({ email, full_name: fullName, password, role });
      setEmail("");
      setFullName("");
      setPassword("");
      loadUsers();
      onToast("User created");
    } catch (err: any) {
      onToast(err.message || "Failed to create user", "error");
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createProject({ name: projName, description: projDesc });
      setProjName("");
      setProjDesc("");
      onRefreshProjects();
      onToast("Project created");
    } catch (err: any) {
      onToast(err.message || "Failed to create project", "error");
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Users &amp; Projects</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Manage storage projects, quotas, team roles, and server-enforced permissions.
        </p>
      </div>

      {/* Projects list */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {projects.map((p) => {
          const pct = p.quota_bytes > 0 ? Math.min(100, Math.round((p.used_bytes / p.quota_bytes) * 100)) : 0;
          return (
            <div key={p.id} className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">{p.name}</h3>
                  <p className="text-xs text-slate-500 font-mono">{p.slug}</p>
                </div>
                <span className="text-xs text-slate-500">{p.file_count} files</span>
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-xs text-slate-600">
                  <span>{formatBytes(p.used_bytes)} used</span>
                  <span>{formatBytes(p.quota_bytes)} quota</span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${p.warning ? "bg-amber-500" : "bg-emerald-500"}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {!isAdmin ? (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-sm text-amber-800">
          Administrator privileges are required to create users or projects.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <form onSubmit={handleCreateProject} className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">Create Project</h2>
              <input
                type="text"
                required
                placeholder="Project name"
                value={projName}
                onChange={(e) => setProjName(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
              <input
                type="text"
                placeholder="Description (optional)"
                value={projDesc}
                onChange={(e) => setProjDesc(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
              <button type="submit" className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium">
                Create Project
              </button>
            </form>

            <form onSubmit={handleCreateUser} className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-blue-600" /> Add User
              </h2>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Full name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
                <input
                  type="email"
                  required
                  placeholder="user@media.local"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="password"
                  required
                  minLength={12}
                  placeholder="Password (min 12 chars)"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
                >
                  <option value="editor">Editor</option>
                  <option value="viewer">Viewer</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
              <button type="submit" className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium">
                Create User
              </button>
            </form>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-semibold">User</th>
                  <th className="px-4 py-3 font-semibold">Role</th>
                  <th className="px-4 py-3 font-semibold">Storage Used</th>
                  <th className="px-4 py-3 font-semibold">Last Sign-In</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{u.full_name}</div>
                      <div className="text-slate-500">{u.email}</div>
                    </td>
                    <td className="px-4 py-3 capitalize font-medium text-slate-700">{u.role}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {formatBytes(u.used_bytes)} / {formatBytes(u.quota_bytes)}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{formatDateTime(u.last_login_at)}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-0.5 rounded-full ${
                          u.is_active ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
                        }`}
                      >
                        {u.is_active ? "Active" : "Disabled"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};

/* ==================== AUDIT LOGS VIEW ==================== */
export const AuditLogsView: React.FC = () => {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [filter, setFilter] = useState("");

  useEffect(() => {
    api.listAuditLogs(filter || undefined).then(setLogs).catch(() => {});
  }, [filter]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Audit Logs</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Server-recorded history of sign-ins, uploads, downloads, deletions, and permission changes.
          </p>
        </div>
        <input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter by action (e.g. upload, login)..."
          className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm w-full sm:w-72"
        />
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/80 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="px-4 py-3 font-semibold">Timestamp</th>
              <th className="px-4 py-3 font-semibold">Action</th>
              <th className="px-4 py-3 font-semibold">Actor</th>
              <th className="px-4 py-3 font-semibold">Resource</th>
              <th className="px-4 py-3 font-semibold">IP</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {logs.map((l) => (
              <tr key={l.id}>
                <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{formatDateTime(l.created_at)}</td>
                <td className="px-4 py-3">
                  <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-mono text-[11px]">{l.action}</span>
                </td>
                <td className="px-4 py-3 text-slate-800">{l.actor_email || "anonymous"}</td>
                <td className="px-4 py-3 text-slate-600 font-mono">
                  {l.resource_type}
                  {l.resource_id ? `:${l.resource_id.slice(0, 8)}` : ""}
                </td>
                <td className="px-4 py-3 text-slate-500 font-mono">{l.ip_address || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/* ==================== WIREGUARD VPN VIEW ==================== */
export const VpnView: React.FC<{ isAdmin: boolean; onToast: ToastFn }> = ({ isAdmin, onToast }) => {
  const [status, setStatus] = useState<Record<string, any> | null>(null);
  const [peers, setPeers] = useState<VpnPeerItem[]>([]);
  const [deviceName, setDeviceName] = useState("");
  const [newPeer, setNewPeer] = useState<VpnPeerItem | null>(null);

  const load = () => {
    if (!isAdmin) return;
    api.vpnStatus().then(setStatus).catch(() => {});
    api.listVpnPeers().then(setPeers).catch(() => {});
  };
  useEffect(() => {
    load();
  }, [isAdmin]);

  if (!isAdmin) {
    return (
      <div className="rounded-2xl bg-amber-50 border border-amber-200 p-5 text-sm text-amber-800">
        Administrator privileges are required to manage self-hosted WireGuard VPN devices.
      </div>
    );
  }

  const handleAddPeer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await api.createVpnPeer(deviceName);
      setNewPeer(created);
      setDeviceName("");
      load();
      onToast("WireGuard device profile created");
    } catch (err: any) {
      onToast(err.message || "Failed to create VPN peer", "error");
    }
  };

  const handleRevoke = async (id: string) => {
    try {
      await api.revokeVpnPeer(id);
      load();
      onToast("VPN peer revoked");
    } catch (err: any) {
      onToast(err.message || "Revoke failed", "error");
    }
  };

  const downloadConf = (peer: VpnPeerItem) => {
    if (!peer.client_config) return;
    const blob = new Blob([peer.client_config], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${peer.device_name.replace(/[^a-zA-Z0-9_-]/g, "_")}.conf`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Self-Hosted WireGuard VPN</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Issue per-device WireGuard keys for private split-tunnel remote access. Private keys are shown once and never stored.
        </p>
      </div>

      {status && (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div>
            <div className="text-slate-500">Server Endpoint</div>
            <div className="font-mono font-semibold text-slate-900 mt-1">{status.server_endpoint}</div>
          </div>
          <div>
            <div className="text-slate-500">Split-Tunnel AllowedIPs</div>
            <div className="font-mono font-semibold text-emerald-700 mt-1">{status.allowed_ips_split_tunnel}</div>
          </div>
          <div>
            <div className="text-slate-500">Active Devices</div>
            <div className="font-semibold text-slate-900 mt-1">{status.active_peers}</div>
          </div>
        </div>
      )}

      {newPeer?.client_config && (
        <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-emerald-900">
              One-Time WireGuard Profile for "{newPeer.device_name}" ({newPeer.assigned_ip})
            </h3>
            <button
              onClick={() => downloadConf(newPeer)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium"
            >
              <Download className="w-3.5 h-3.5" /> Download .conf
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
            <pre className="rounded-xl bg-white border border-emerald-200 p-3 text-xs font-mono overflow-x-auto">
              {newPeer.client_config}
            </pre>
            {newPeer.qr_svg && (
              <div className="bg-white rounded-xl border border-emerald-200 p-4 flex flex-col items-center">
                <div className="w-44 h-44" dangerouslySetInnerHTML={{ __html: newPeer.qr_svg }} />
                <span className="text-[11px] text-slate-500 mt-2">Scan with official WireGuard mobile app</span>
              </div>
            )}
          </div>
        </div>
      )}

      <form onSubmit={handleAddPeer} className="bg-white rounded-2xl border border-slate-200/80 p-5 flex flex-col sm:flex-row gap-3">
        <input
          type="text"
          required
          value={deviceName}
          onChange={(e) => setDeviceName(e.target.value)}
          placeholder="Device name (e.g. Pixel-9-Pro or Work-Laptop)"
          className="flex-1 rounded-xl border border-slate-200 px-3.5 py-2 text-sm"
        />
        <button
          type="submit"
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
        >
          <Wifi className="w-4 h-4" /> Add Device
        </button>
      </form>

      <div className="bg-white rounded-2xl border border-slate-200/80 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="px-4 py-3 font-semibold">Device</th>
              <th className="px-4 py-3 font-semibold">Assigned IP</th>
              <th className="px-4 py-3 font-semibold">Public Key</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {peers.map((p) => (
              <tr key={p.id}>
                <td className="px-4 py-3 font-medium text-slate-900">{p.device_name}</td>
                <td className="px-4 py-3 font-mono text-slate-700">{p.assigned_ip}</td>
                <td className="px-4 py-3 font-mono text-slate-500">{p.public_key.slice(0, 18)}…</td>
                <td className="px-4 py-3">
                  {p.is_revoked ? (
                    <span className="px-2 py-0.5 rounded-full bg-red-50 text-red-700">Revoked</span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">Active</span>
                  )}
                </td>
                <td className="px-4 py-3 text-right">
                  {!p.is_revoked && (
                    <button
                      onClick={() => handleRevoke(p.id)}
                      className="inline-flex items-center gap-1 text-red-600 hover:text-red-800 font-medium"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Revoke
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/* ==================== SETTINGS VIEW ==================== */
export const SettingsView: React.FC = () => {
  const [settings, setSettings] = useState<Record<string, any> | null>(null);
  useEffect(() => {
    api.settings().then(setSettings).catch(() => {});
  }, []);

  if (!settings) {
    return <div className="text-sm text-slate-500">Loading settings...</div>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Storage &amp; System Settings</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Server-enforced limits, disk status, and self-hosted configuration.
        </p>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/80 p-6 grid grid-cols-1 md:grid-cols-2 gap-5 text-sm">
        <div>
          <div className="text-xs text-slate-500">Public Server URL</div>
          <div className="font-mono text-slate-900 mt-1">{settings.public_url}</div>
        </div>
        <div>
          <div className="text-xs text-slate-500">S3 Bucket</div>
          <div className="font-mono text-slate-900 mt-1">{settings.s3_bucket}</div>
        </div>
        <div>
          <div className="text-xs text-slate-500">Max File Upload Size</div>
          <div className="font-semibold text-slate-900 mt-1">{formatBytes(settings.max_upload_bytes)}</div>
        </div>
        <div>
          <div className="text-xs text-slate-500">Host Disk Space Free</div>
          <div className="font-semibold text-slate-900 mt-1">
            {formatBytes(settings.disk_free_bytes)} / {formatBytes(settings.disk_total_bytes)}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500">Rate Limits</div>
          <div className="text-slate-900 mt-1">
            {settings.rate_limit_per_minute} req/min &middot; {settings.upload_rate_limit_per_minute} uploads/min
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500">Runtime Network Mode</div>
          <div className="inline-flex items-center gap-1.5 mt-1 text-emerald-700 font-medium">
            <Shield className="w-4 h-4" /> Offline-capable (Zero external CDNs)
          </div>
        </div>
        <div className="md:col-span-2">
          <div className="text-xs text-slate-500 mb-2">Allowed File Extensions</div>
          <div className="flex flex-wrap gap-1.5">
            {(settings.allowed_extensions || []).map((ext: string) => (
              <span key={ext} className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-xs">
                {ext}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
