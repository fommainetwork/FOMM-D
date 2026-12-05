import React, { useEffect, useState } from "react";
import {
  Check,
  Copy,
  Download,
  Edit3,
  Folder as FolderIcon,
  Globe,
  Link2,
  Lock,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { api, withAuthQuery } from "../api/client";
import type { FolderItem, MediaFile, ShareLinkItem } from "../types/api";
import { formatBytes, formatDateTime, formatDuration, tagColorClass } from "../utils/format";

interface Props {
  item: MediaFile;
  folders: FolderItem[];
  canEdit: boolean;
  onClose: () => void;
  onUpdated: (updated: MediaFile) => void;
  onDeleted: (mediaId: string) => void;
  onToast: (msg: string, tone?: "success" | "error") => void;
}

export const DetailsInspector: React.FC<Props> = ({
  item,
  folders,
  canEdit,
  onClose,
  onUpdated,
  onDeleted,
  onToast,
}) => {
  const [renaming, setRenaming] = useState(false);
  const [newFilename, setNewFilename] = useState(item.filename);
  const [addingTag, setAddingTag] = useState(false);
  const [tagInput, setTagInput] = useState("");
  const [shares, setShares] = useState<ShareLinkItem[]>([]);
  const [shareHours, setShareHours] = useState(24);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setNewFilename(item.filename);
    setRenaming(false);
    setConfirmDelete(false);
    api
      .listShares(item.id)
      .then(setShares)
      .catch(() => setShares([]));
  }, [item.id, item.filename]);

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onToast("Copied to clipboard");
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      onToast("Unable to copy to clipboard", "error");
    }
  };

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFilename.trim() || newFilename.trim() === item.filename) {
      setRenaming(false);
      return;
    }
    setBusy(true);
    try {
      const updated = await api.updateMedia(item.id, { filename: newFilename.trim() });
      onUpdated(updated);
      setRenaming(false);
      onToast("File renamed");
    } catch (err: any) {
      onToast(err.message || "Rename failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleMoveFolder = async (folderId: string) => {
    setBusy(true);
    try {
      const updated = await api.updateMedia(
        item.id,
        folderId === "" ? { move_to_root: true } : { folder_id: folderId }
      );
      onUpdated(updated);
      onToast("Moved file");
    } catch (err: any) {
      onToast(err.message || "Move failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleAddTag = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = tagInput.trim().toLowerCase();
    if (!cleaned) return;
    setBusy(true);
    try {
      const nextTags = Array.from(new Set([...item.tags, cleaned]));
      const updated = await api.updateMedia(item.id, { tags: nextTags });
      onUpdated(updated);
      setTagInput("");
      setAddingTag(false);
    } catch (err: any) {
      onToast(err.message || "Failed to add tag", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveTag = async (tag: string) => {
    setBusy(true);
    try {
      const updated = await api.updateMedia(item.id, {
        tags: item.tags.filter((t) => t !== tag),
      });
      onUpdated(updated);
    } catch (err: any) {
      onToast(err.message || "Failed to remove tag", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePublic = async () => {
    setBusy(true);
    try {
      const updated = await api.updateMedia(item.id, { is_public: !item.is_public });
      onUpdated(updated);
      onToast(updated.is_public ? "File is now publicly accessible" : "File set to private");
    } catch (err: any) {
      onToast(err.message || "Failed to update visibility", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateShare = async () => {
    setBusy(true);
    try {
      const created = await api.createShare(item.id, shareHours);
      setShares((prev) => [created, ...prev]);
      onToast("Expiring share link created");
    } catch (err: any) {
      onToast(err.message || "Failed to create share link", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeShare = async (shareId: string) => {
    setBusy(true);
    try {
      await api.revokeShare(shareId);
      setShares((prev) => prev.map((s) => (s.id === shareId ? { ...s, is_revoked: true } : s)));
      onToast("Share link revoked");
    } catch (err: any) {
      onToast(err.message || "Failed to revoke share link", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    setBusy(true);
    try {
      await api.deleteMedia(item.id);
      onDeleted(item.id);
      onToast("File permanently deleted");
    } catch (err: any) {
      onToast(err.message || "Delete failed", "error");
      setBusy(false);
    }
  };

  const projectFolders = folders.filter((f) => f.project_id === item.project_id);
  const activeUrl = item.public_url || `${window.location.origin}${item.download_url}`;
  const streamUrl = withAuthQuery(item.stream_url);
  const downloadUrl = withAuthQuery(item.download_url);

  return (
    <aside
      aria-label="File details"
      className="w-full lg:w-[340px] shrink-0 bg-white border-l border-slate-200/80 flex flex-col h-full overflow-y-auto"
    >
      <div className="p-5 space-y-5">
        {/* Top Close & Preview */}
        <div className="relative rounded-xl overflow-hidden bg-slate-100 border border-slate-200/70">
          <button
            onClick={onClose}
            aria-label="Close inspector"
            className="absolute top-2.5 right-2.5 z-10 w-7 h-7 rounded-full bg-slate-900/60 hover:bg-slate-900/80 text-white flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>

          {item.media_kind === "image" ? (
            <img
              src={streamUrl}
              alt={item.filename}
              className="w-full max-h-48 object-cover"
            />
          ) : item.media_kind === "video" ? (
            <video
              src={streamUrl}
              controls
              preload="metadata"
              className="w-full max-h-48 bg-black"
            />
          ) : item.media_kind === "audio" ? (
            <div className="p-6 flex flex-col items-center gap-3">
              <audio src={streamUrl} controls className="w-full" />
            </div>
          ) : (
            <div className="h-36 flex items-center justify-center text-slate-400 text-sm font-medium uppercase">
              {item.extension.replace(".", "")} File
            </div>
          )}
        </div>

        {/* Title & Kind */}
        <div>
          <div className="flex items-start justify-between gap-2">
            {renaming ? (
              <form onSubmit={handleRename} className="flex-1 flex items-center gap-1.5">
                <input
                  type="text"
                  value={newFilename}
                  onChange={(e) => setNewFilename(e.target.value)}
                  className="flex-1 rounded-lg border border-blue-400 px-2 py-1 text-sm focus:outline-none"
                  autoFocus
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="px-2 py-1 rounded-lg bg-blue-600 text-white text-xs font-medium"
                >
                  Save
                </button>
              </form>
            ) : (
              <div className="flex items-center gap-1.5 min-w-0">
                <h2 className="text-base font-semibold text-slate-900 truncate" title={item.filename}>
                  {item.filename}
                </h2>
                {canEdit && (
                  <button
                    onClick={() => setRenaming(true)}
                    title="Rename file"
                    className="p-1 text-slate-400 hover:text-slate-700 rounded"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
            <span className="shrink-0 px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 text-[11px] font-medium capitalize">
              {item.media_kind}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {formatBytes(item.size_bytes)} &middot; {item.extension.replace(".", "").toUpperCase()}
            {item.width && item.height ? ` · ${item.width} × ${item.height}` : ""}
            {item.duration_seconds ? ` · ${formatDuration(item.duration_seconds)}` : ""}
          </p>
        </div>

        {/* Metadata Table */}
        <div className="border-t border-slate-100 pt-4">
          <h3 className="text-xs font-semibold text-slate-800 uppercase tracking-wider mb-3">Metadata</h3>
          <dl className="space-y-2.5 text-xs">
            <div className="flex justify-between gap-3">
              <dt className="text-slate-500">File Type</dt>
              <dd className="text-slate-800 font-medium truncate">{item.content_type}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-slate-500">Size</dt>
              <dd className="text-slate-800 font-medium">{formatBytes(item.size_bytes)}</dd>
            </div>
            {item.width && item.height && (
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Dimensions</dt>
                <dd className="text-slate-800 font-medium">
                  {item.width} &times; {item.height}
                </dd>
              </div>
            )}
            <div className="flex justify-between gap-3">
              <dt className="text-slate-500">Owner</dt>
              <dd className="text-slate-800 font-medium truncate">{item.owner_email || item.owner_id}</dd>
            </div>
            <div className="flex justify-between gap-3 items-center">
              <dt className="text-slate-500 flex items-center gap-1">
                <FolderIcon className="w-3.5 h-3.5" /> Folder
              </dt>
              <dd>
                <select
                  disabled={!canEdit || busy}
                  value={item.folder_id || ""}
                  onChange={(e) => handleMoveFolder(e.target.value)}
                  className="rounded-lg border border-slate-200 px-2 py-1 text-xs text-slate-800 bg-white"
                >
                  <option value="">Root (No folder)</option>
                  {projectFolders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-slate-500">Uploaded</dt>
              <dd className="text-slate-800">{formatDateTime(item.created_at)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-slate-500">Modified</dt>
              <dd className="text-slate-800">{formatDateTime(item.updated_at)}</dd>
            </div>
          </dl>

          {/* Tags */}
          <div className="mt-3.5">
            <div className="text-xs text-slate-500 mb-1.5">Tags</div>
            <div className="flex flex-wrap gap-1.5 items-center">
              {item.tags.map((tag) => (
                <span
                  key={tag}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium border ${tagColorClass(
                    tag
                  )}`}
                >
                  {tag}
                  {canEdit && (
                    <button
                      onClick={() => handleRemoveTag(tag)}
                      aria-label={`Remove tag ${tag}`}
                      className="hover:text-red-600"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </span>
              ))}
              {canEdit &&
                (addingTag ? (
                  <form onSubmit={handleAddTag} className="inline-flex items-center gap-1">
                    <input
                      type="text"
                      value={tagInput}
                      onChange={(e) => setTagInput(e.target.value)}
                      placeholder="tag name"
                      className="w-24 rounded border border-blue-400 px-1.5 py-0.5 text-xs focus:outline-none"
                      autoFocus
                    />
                    <button type="submit" className="text-xs text-blue-600 font-medium">
                      Add
                    </button>
                  </form>
                ) : (
                  <button
                    onClick={() => setAddingTag(true)}
                    className="inline-flex items-center gap-1 text-xs text-blue-600 hover:text-blue-700 font-medium"
                  >
                    <Plus className="w-3 h-3" /> Add tag
                  </button>
                ))}
            </div>
          </div>
        </div>

        {/* Access & Sharing */}
        <div className="border-t border-slate-100 pt-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-800 uppercase tracking-wider">Access &amp; Sharing</h3>
            {canEdit && (
              <button
                onClick={handleTogglePublic}
                disabled={busy}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors ${
                  item.is_public
                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                    : "bg-slate-100 text-slate-600 border border-slate-200"
                }`}
              >
                {item.is_public ? <Globe className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                {item.is_public ? "Public" : "Private"}
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2">
            <input
              type="text"
              readOnly
              value={activeUrl}
              className="flex-1 bg-transparent text-[11px] text-slate-700 focus:outline-none truncate"
            />
            <button
              onClick={() => copyText(activeUrl, "main")}
              title="Copy URL"
              className="p-1 text-slate-500 hover:text-blue-600"
            >
              {copiedKey === "main" ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
          <p className="text-[11px] text-slate-500">
            {item.is_public
              ? "Publicly accessible via local server without authentication."
              : "Private by default — requires authentication or an expiring share link."}
          </p>

          {/* Expiring Share Links */}
          {canEdit && (
            <div className="pt-1 space-y-2">
              <div className="flex items-center gap-2">
                <select
                  value={shareHours}
                  onChange={(e) => setShareHours(Number(e.target.value))}
                  className="flex-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs bg-white"
                >
                  <option value={1}>Expires in 1 hour</option>
                  <option value={24}>Expires in 24 hours</option>
                  <option value={168}>Expires in 7 days</option>
                  <option value={720}>Expires in 30 days</option>
                </select>
                <button
                  onClick={handleCreateShare}
                  disabled={busy}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium"
                >
                  <Link2 className="w-3.5 h-3.5" /> Create Link
                </button>
              </div>

              {shares.filter((s) => !s.is_revoked).length > 0 && (
                <div className="space-y-1.5">
                  {shares
                    .filter((s) => !s.is_revoked)
                    .slice(0, 3)
                    .map((s) => (
                      <div
                        key={s.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-blue-50/60 border border-blue-100 px-2.5 py-1.5 text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="font-mono text-slate-700 truncate">{s.share_url}</div>
                          <div className="text-slate-500">
                            Expires {formatDateTime(s.expires_at)} &middot; {s.download_count} uses
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={() => copyText(s.share_url, s.id)}
                            className="p-1 text-blue-600 hover:text-blue-800"
                            title="Copy share link"
                          >
                            {copiedKey === s.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            onClick={() => handleRevokeShare(s.id)}
                            className="p-1 text-red-500 hover:text-red-700"
                            title="Revoke share link"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Quick Actions */}
        <div className="border-t border-slate-100 pt-4 space-y-2.5">
          <h3 className="text-xs font-semibold text-slate-800 uppercase tracking-wider">Quick Actions</h3>
          <button
            onClick={() => copyText(activeUrl, "quick")}
            className="w-full rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium py-2.5 px-4 flex items-center justify-center gap-2 transition-colors shadow-sm"
          >
            <Copy className="w-4 h-4" /> Copy URL
          </button>

          <div className="grid grid-cols-2 gap-2">
            <a
              href={downloadUrl}
              download={item.filename}
              className="rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium py-2 px-3 flex items-center justify-center gap-1.5 transition-colors"
            >
              <Download className="w-3.5 h-3.5" /> Download
            </a>
            {canEdit && (
              <button
                onClick={() => setConfirmDelete(true)}
                className="rounded-xl border border-red-200 bg-red-50/60 hover:bg-red-100 text-red-600 text-xs font-medium py-2 px-3 flex items-center justify-center gap-1.5 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete
              </button>
            )}
          </div>

          {confirmDelete && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800 space-y-2">
              <p className="font-medium">Permanently delete "{item.filename}"?</p>
              <p className="text-red-700">This removes the file from object storage and invalidates all share links.</p>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleDelete}
                  disabled={busy}
                  className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-medium"
                >
                  Confirm Delete
                </button>
                <button
                  onClick={() => setConfirmDelete(false)}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>

        {/* File Usage */}
        <div className="border-t border-slate-100 pt-4 text-xs text-slate-600 space-y-1.5">
          <h3 className="text-xs font-semibold text-slate-800 uppercase tracking-wider mb-2">File Usage</h3>
          <div>Accessed / downloaded <strong className="text-slate-900">{item.download_count}</strong> times</div>
          {item.checksum_sha256 && (
            <div className="font-mono text-[10px] text-slate-400 truncate" title={item.checksum_sha256}>
              SHA-256: {item.checksum_sha256}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
};
