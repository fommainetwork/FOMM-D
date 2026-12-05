import React, { useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  CloudUpload,
  RefreshCw,
  Trash2,
  Upload,
} from "lucide-react";
import type { FolderItem, ProjectItem, UploadQueueItem } from "../types/api";
import { formatBytes } from "../utils/format";

interface Props {
  projects: ProjectItem[];
  folders: FolderItem[];
  activeProjectId: string;
  queue: UploadQueueItem[];
  maxUploadBytes: number;
  onEnqueue: (files: FileList | File[], projectId: string, folderId: string | null, tags: string) => void;
  onRetry: (id: string) => void;
  onRemoveQueueItem: (id: string) => void;
  onClearCompleted: () => void;
}

export const UploadQueueView: React.FC<Props> = ({
  projects,
  folders,
  activeProjectId,
  queue,
  maxUploadBytes,
  onEnqueue,
  onRetry,
  onRemoveQueueItem,
  onClearCompleted,
}) => {
  const [projectId, setProjectId] = useState(activeProjectId || projects[0]?.id || "");
  const [folderId, setFolderId] = useState<string>("");
  const [tags, setTags] = useState("");
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const effectiveProject = projectId || activeProjectId || projects[0]?.id || "";
  const projectFolders = folders.filter((f) => f.project_id === effectiveProject);

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0 || !effectiveProject) return;
    onEnqueue(files, effectiveProject, folderId || null, tags);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Uploads</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Upload images, videos, audio, and documents. Large files (&gt;10 MB) automatically use chunked resumable uploads.
        </p>
      </div>

      {/* Destination controls */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5 grid grid-cols-1 md:grid-cols-3 gap-4">
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1.5">Project</label>
          <select
            value={effectiveProject}
            onChange={(e) => {
              setProjectId(e.target.value);
              setFolderId("");
            }}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1.5">Folder (optional)</label>
          <select
            value={folderId}
            onChange={(e) => setFolderId(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
          >
            <option value="">Root (No folder)</option>
            {projectFolders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1.5">Tags (comma-separated)</label>
          <input
            type="text"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="nature, marketing, v1"
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        className={`rounded-2xl border-2 border-dashed p-10 text-center cursor-pointer transition-colors ${
          dragging
            ? "border-blue-500 bg-blue-50/70"
            : "border-slate-300 bg-white hover:border-blue-400 hover:bg-slate-50/50"
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto mb-3">
          <CloudUpload className="w-6 h-6" />
        </div>
        <p className="text-sm font-semibold text-slate-800">
          Drop media files here, or <span className="text-blue-600">browse from your device</span>
        </p>
        <p className="text-xs text-slate-500 mt-1">
          Max file size: {formatBytes(maxUploadBytes)} &middot; Files are private by default
        </p>
      </div>

      {/* Upload Queue */}
      <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">
            Upload Queue ({queue.length})
          </h2>
          {queue.some((q) => q.status === "completed") && (
            <button
              onClick={onClearCompleted}
              className="text-xs text-blue-600 hover:text-blue-700 font-medium"
            >
              Clear completed
            </button>
          )}
        </div>

        {queue.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">
            No active or recent uploads in this session.
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {queue.map((item) => (
              <li key={item.id} className="px-5 py-3.5 flex items-center gap-4">
                <div className="shrink-0">
                  {item.status === "completed" ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                  ) : item.status === "error" ? (
                    <AlertCircle className="w-5 h-5 text-red-500" />
                  ) : (
                    <Upload className="w-5 h-5 text-blue-600 animate-pulse" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-slate-800 truncate">{item.file.name}</span>
                    <span className="text-xs text-slate-500 shrink-0">{formatBytes(item.file.size)}</span>
                  </div>
                  <div className="mt-1.5 h-1.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full transition-all duration-200 ${
                        item.status === "error"
                          ? "bg-red-500"
                          : item.status === "completed"
                          ? "bg-emerald-500"
                          : "bg-blue-600"
                      }`}
                      style={{ width: `${item.progress}%` }}
                    />
                  </div>
                  {item.error && <p className="text-xs text-red-600 mt-1">{item.error}</p>}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {item.status === "error" && (
                    <button
                      onClick={() => onRetry(item.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-medium"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Retry
                    </button>
                  )}
                  <button
                    onClick={() => onRemoveQueueItem(item.id)}
                    aria-label="Remove from queue"
                    className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};
