import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Bell,
  Cloud,
  CloudUpload,
  Code2,
  Database,
  Film,
  Folder as FolderIcon,
  FolderPlus,
  HardDrive,
  Home,
  Image as ImageIcon,
  KeyRound,
  LogOut,
  Menu,
  Search,
  Settings,
  Shield,
  Upload,
  Users,
  Wifi,
  X,
} from "lucide-react";
import { api, getToken, setToken, uploadMediaWithProgress } from "./api/client";
import type {
  FolderItem,
  MediaFile,
  OverviewStats,
  ProjectItem,
  UploadQueueItem,
  UserSummary,
} from "./types/api";
import { AuthScreen } from "./components/AuthScreen";
import { MediaCard } from "./components/MediaCard";
import { DetailsInspector } from "./components/DetailsInspector";
import { UploadQueueView } from "./components/UploadQueueView";
import {
  ApiKeysView,
  AuditLogsView,
  SettingsView,
  UsersProjectsView,
  VpnView,
} from "./components/AdminViews";
import { formatBytes, formatRelative } from "./utils/format";

type NavKey = "overview" | "library" | "uploads" | "api-keys" | "users" | "audit" | "vpn" | "settings";

export default function App() {
  const [booting, setBooting] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [user, setUser] = useState<UserSummary | null>(null);
  const [healthOnline, setHealthOnline] = useState(true);

  const [nav, setNav] = useState<NavKey>("overview");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [overview, setOverview] = useState<OverviewStats | null>(null);
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>("");
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [activeFolderId, setActiveFolderId] = useState<string>("");
  const [media, setMedia] = useState<MediaFile[]>([]);
  const [totalMedia, setTotalMedia] = useState(0);
  const [page, setPage] = useState(1);

  const [mediaKindFilter, setMediaKindFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [selectedMedia, setSelectedMedia] = useState<MediaFile | null>(null);
  const [loadingMedia, setLoadingMedia] = useState(false);
  const [maxUploadBytes, setMaxUploadBytes] = useState(524_288_000);

  const [uploadQueue, setUploadQueue] = useState<UploadQueueItem[]>([]);
  const [toast, setToast] = useState<{ msg: string; tone: "success" | "error" } | null>(null);
  const [newFolderName, setNewFolderName] = useState("");

  const searchInputRef = useRef<HTMLInputElement>(null);
  const quickUploadRef = useRef<HTMLInputElement>(null);

  const showToast = useCallback((msg: string, tone: "success" | "error" = "success") => {
    setToast({ msg, tone });
    setTimeout(() => setToast(null), 3200);
  }, []);

  // Boot check: setup-status + existing JWT
  useEffect(() => {
    (async () => {
      try {
        const st = await api.setupStatus();
        setNeedsSetup(st.needs_setup);
        if (!st.needs_setup && getToken()) {
          try {
            const me = await api.me();
            setUser(me);
          } catch {
            setToken(null);
          }
        }
      } catch {
        setHealthOnline(false);
      } finally {
        setBooting(false);
      }
    })();
  }, []);

  // Keyboard shortcut Ctrl+K / Cmd+K for search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const refreshCore = useCallback(async () => {
    if (!user) return;
    try {
      const [ov, projs, flds, h, sys] = await Promise.all([
        api.overview(),
        api.listProjects(),
        api.listFolders(),
        api.health().catch(() => ({ status: "degraded" })),
        api.settings().catch(() => ({ max_upload_bytes: 524_288_000 })),
      ]);
      setOverview(ov);
      setProjects(projs);
      setFolders(flds);
      setHealthOnline(h.status === "ok");
      if (sys.max_upload_bytes) setMaxUploadBytes(sys.max_upload_bytes);
      setActiveProjectId((prev) => prev || projs[0]?.id || "");
    } catch {
      // handled gracefully
    }
  }, [user]);

  const refreshMedia = useCallback(async () => {
    if (!user) return;
    setLoadingMedia(true);
    try {
      const res = await api.listMedia({
        project_id: activeProjectId || undefined,
        folder_id: activeFolderId || undefined,
        media_kind: mediaKindFilter,
        tag: tagFilter || undefined,
        search: searchQuery || undefined,
        page,
        page_size: 24,
      });
      setMedia(res.items);
      setTotalMedia(res.total);
    } catch (err: any) {
      showToast(err.message || "Failed to load media", "error");
    } finally {
      setLoadingMedia(false);
    }
  }, [user, activeProjectId, activeFolderId, mediaKindFilter, tagFilter, searchQuery, page, showToast]);

  useEffect(() => {
    if (user) refreshCore();
  }, [user, refreshCore]);

  useEffect(() => {
    if (user) refreshMedia();
  }, [user, refreshMedia]);

  const runQueueItem = useCallback(
    async (item: UploadQueueItem) => {
      setUploadQueue((prev) =>
        prev.map((q) => (q.id === item.id ? { ...q, status: "uploading", progress: 2, error: undefined } : q))
      );
      try {
        const uploaded = await uploadMediaWithProgress(
          item.file,
          item.projectId,
          item.folderId,
          item.tags,
          (pct) => {
            setUploadQueue((prev) => prev.map((q) => (q.id === item.id ? { ...q, progress: pct } : q)));
          }
        );
        setUploadQueue((prev) =>
          prev.map((q) => (q.id === item.id ? { ...q, status: "completed", progress: 100, result: uploaded } : q))
        );
        refreshCore();
        refreshMedia();
      } catch (err: any) {
        setUploadQueue((prev) =>
          prev.map((q) =>
            q.id === item.id ? { ...q, status: "error", error: err.message || "Upload failed" } : q
          )
        );
      }
    },
    [refreshCore, refreshMedia]
  );

  const handleEnqueueUploads = useCallback(
    (files: FileList | File[], projectId: string, folderId: string | null, tags: string) => {
      const list = Array.from(files);
      const items: UploadQueueItem[] = list.map((f) => ({
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file: f,
        projectId,
        folderId,
        tags,
        progress: 0,
        status: "queued",
      }));
      setUploadQueue((prev) => [...items, ...prev]);
      items.forEach((it) => runQueueItem(it));
      showToast(`Queued ${items.length} file${items.length > 1 ? "s" : ""} for upload`);
    },
    [runQueueItem, showToast]
  );

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    setToken(null);
    setUser(null);
    setSelectedMedia(null);
    setUploadQueue([]);
    setMedia([]);
    setFolders([]);
    setOverview(null);
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim() || !activeProjectId) return;
    try {
      await api.createFolder({ project_id: activeProjectId, name: newFolderName.trim() });
      setNewFolderName("");
      refreshCore();
      showToast("Folder created");
    } catch (err: any) {
      showToast(err.message || "Failed to create folder", "error");
    }
  };

  if (booting) {
    return (
      <div className="min-h-screen bg-[#F5F7FB] flex items-center justify-center text-sm text-slate-500">
        Connecting to FOMM-D Media Storage...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        needsSetup={needsSetup}
        onAuthenticated={(u) => {
          setNeedsSetup(false);
          setUser(u);
        }}
      />
    );
  }

  const canEdit = user.role === "admin" || user.role === "editor";
  const allTags = Array.from(new Set(media.flatMap((m) => m.tags))).sort();
  const activeUploadsCount = uploadQueue.filter((q) => q.status === "uploading" || q.status === "queued").length;

  const navItems: { key: NavKey; label: string; icon: React.ReactNode; badge?: number }[] = [
    { key: "overview", label: "Overview", icon: <Home className="w-4 h-4" /> },
    { key: "library", label: "Media Library", icon: <ImageIcon className="w-4 h-4" /> },
    { key: "uploads", label: "Uploads", icon: <CloudUpload className="w-4 h-4" />, badge: activeUploadsCount || undefined },
    { key: "api-keys", label: "API Keys", icon: <KeyRound className="w-4 h-4" /> },
    { key: "users", label: "Users & Projects", icon: <Users className="w-4 h-4" /> },
    { key: "audit", label: "Audit Logs", icon: <Activity className="w-4 h-4" /> },
    { key: "vpn", label: "VPN", icon: <Wifi className="w-4 h-4" /> },
    { key: "settings", label: "Settings", icon: <Settings className="w-4 h-4" /> },
  ];

  const renderMediaGridSection = () => (
    <div className="space-y-4">
      {/* Filter & Upload Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 pb-3">
        <div className="flex items-center gap-1">
          {[
            { id: "all", label: "All Media" },
            { id: "image", label: "Images" },
            { id: "video", label: "Videos" },
            { id: "audio", label: "Audio" },
            { id: "document", label: "Docs" },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => {
                setMediaKindFilter(tab.id);
                setPage(1);
              }}
              className={`px-3 py-1.5 text-sm font-medium rounded-lg transition-colors ${
                mediaKindFilter === tab.id
                  ? "text-blue-600 bg-blue-50/80"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search files, tags, ID..."
              className="rounded-xl border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs w-48 focus:border-blue-500 focus:outline-none"
            />
          </div>

          <select
            value={tagFilter}
            onChange={(e) => {
              setTagFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by tag"
            className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="">All Tags</option>
            {allTags.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          {canEdit && (
            <>
              <input
                ref={quickUploadRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length && activeProjectId) {
                    handleEnqueueUploads(e.target.files, activeProjectId, activeFolderId || null, "");
                  }
                  e.target.value = "";
                }}
              />
              <button
                onClick={() => quickUploadRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium px-3.5 py-2 shadow-sm transition-colors"
              >
                <Upload className="w-3.5 h-3.5" /> Upload
              </button>
            </>
          )}
        </div>
      </div>

      {/* Media Grid */}
      {loadingMedia ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="rounded-2xl bg-white border border-slate-200/80 overflow-hidden animate-pulse">
              <div className="aspect-[16/10] bg-slate-200/70" />
              <div className="p-3 space-y-2">
                <div className="h-3.5 bg-slate-200/80 rounded w-3/4" />
                <div className="h-2.5 bg-slate-100 rounded w-1/2" />
              </div>
            </div>
          ))}
        </div>
      ) : media.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-12 text-center">
          <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto mb-3">
            <CloudUpload className="w-6 h-6" />
          </div>
          <h3 className="text-sm font-semibold text-slate-900">No media files found</h3>
          <p className="text-xs text-slate-500 mt-1">
            {searchQuery || tagFilter
              ? "Try clearing your search or tag filters."
              : "Upload your first image, video, audio track, or document to get started."}
          </p>
          {canEdit && (
            <button
              onClick={() => setNav("uploads")}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium px-4 py-2"
            >
              <Upload className="w-3.5 h-3.5" /> Go to Uploads
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {media.map((item) => (
              <MediaCard
                key={item.id}
                item={item}
                selected={selectedMedia?.id === item.id}
                onSelect={setSelectedMedia}
              />
            ))}
          </div>

          {totalMedia > 24 && (
            <div className="flex items-center justify-between pt-2 text-xs text-slate-600">
              <span>
                Showing {(page - 1) * 24 + 1}–{Math.min(page * 24, totalMedia)} of {totalMedia} files
              </span>
              <div className="flex gap-2">
                <button
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  disabled={page * 24 >= totalMedia}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F5F7FB] flex flex-col">
      {/* Top Bar */}
      <header className="h-16 bg-white border-b border-slate-200/80 px-4 lg:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Toggle navigation"
            className="lg:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
          <div className="flex items-center gap-2.5 w-52">
            <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shadow-sm">
              <CloudUpload className="w-4 h-4" />
            </div>
            <span className="font-bold text-slate-900 tracking-tight">Media Storage</span>
          </div>
        </div>

        {/* Global Search */}
        <div className="hidden md:flex flex-1 max-w-md relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            ref={searchInputRef}
            type="search"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (nav !== "overview" && nav !== "library") setNav("library");
            }}
            placeholder="Search media files, folders, or tags..."
            className="w-full rounded-xl bg-slate-100/80 border border-slate-200/70 pl-10 pr-14 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:bg-white focus:border-blue-500 focus:outline-none"
          />
          <kbd className="absolute right-3 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-medium text-slate-400">
            Ctrl K
          </kbd>
        </div>

        {/* Right Status & User */}
        <div className="flex items-center gap-3">
          <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200/70">
            <Cloud className="w-4 h-4 text-blue-600" />
            <div className="leading-tight">
              <div className="text-[11px] font-semibold text-slate-800">Local Storage</div>
              <div className="flex items-center gap-1 text-[10px] text-slate-500">
                <span className={`w-1.5 h-1.5 rounded-full ${healthOnline ? "bg-emerald-500" : "bg-red-500"}`} />
                {healthOnline ? "Online" : "Degraded"}
              </div>
            </div>
          </div>

          <a
            href="/api/docs"
            target="_blank"
            rel="noreferrer"
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium text-slate-600 hover:bg-slate-100"
            title="Open interactive OpenAPI documentation"
          >
            <Code2 className="w-4 h-4" /> API v1
          </a>

          <button
            onClick={() => setNav("audit")}
            aria-label="Recent activity"
            className="p-2 rounded-xl text-slate-500 hover:bg-slate-100"
          >
            <Bell className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-2 pl-2 border-l border-slate-200">
            <div
              className="w-8 h-8 rounded-full bg-slate-800 text-white text-xs font-semibold flex items-center justify-center"
              title={`${user.full_name} (${user.role})`}
            >
              {user.full_name.slice(0, 2).toUpperCase()}
            </div>
            <button
              onClick={handleLogout}
              title="Sign out"
              aria-label="Sign out"
              className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Body */}
      <div className="flex-1 flex min-h-0">
        {/* Left Sidebar */}
        <aside
          className={`${
            mobileMenuOpen ? "fixed inset-y-16 left-0 z-40 block" : "hidden"
          } lg:static lg:block w-60 shrink-0 bg-white border-r border-slate-200/80 flex flex-col justify-between p-4`}
        >
          <nav aria-label="Primary" className="space-y-1">
            {navItems.map((item) => {
              const active = nav === item.key;
              return (
                <button
                  key={item.key}
                  onClick={() => {
                    setNav(item.key);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                    active
                      ? "bg-blue-50 text-blue-600"
                      : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                  }`}
                >
                  <span className="flex items-center gap-3">
                    {item.icon}
                    {item.label}
                  </span>
                  {item.badge && (
                    <span className="px-2 py-0.5 rounded-full bg-blue-600 text-white text-[10px] font-semibold">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Bottom Sidebar Info Card */}
          <div className="mt-8 rounded-2xl bg-gradient-to-br from-blue-50 to-sky-50 border border-blue-100/80 p-4">
            <div className="w-9 h-9 rounded-xl bg-blue-600/10 text-blue-600 flex items-center justify-center mb-2.5">
              <Database className="w-5 h-5" />
            </div>
            <h3 className="text-xs font-semibold text-slate-800">Self-hosted media storage</h3>
            <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
              Store, organize, and deliver media locally via REST &amp; S3 APIs with zero cloud lock-in.
            </p>
          </div>
        </aside>

        {/* Center Main Workspace */}
        <main className="flex-1 min-w-0 p-5 lg:p-7 overflow-y-auto">
          {nav === "overview" && (
            <div className="space-y-6">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Overview</h1>
                <p className="text-sm text-slate-500 mt-0.5">
                  Manage your media assets, track usage, and access your files via our self-hosted API.
                </p>
              </div>

              {overview?.low_storage_warning && (
                <div className="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3 flex items-center gap-3 text-sm text-amber-800">
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
                  <span>
                    Storage usage is at <strong>{overview.storage_percent}%</strong> of your project quota. Consider freeing space or increasing quotas.
                  </span>
                </div>
              )}

              {/* 4 KPI Cards matching the screenshot */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                      <HardDrive className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Total Storage Used</div>
                      <div className="text-lg font-bold text-slate-900">
                        {formatBytes(overview?.total_used_bytes || 0)}{" "}
                        <span className="text-xs font-normal text-slate-400">
                          / {formatBytes(overview?.total_quota_bytes || 0)}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="mt-3.5 flex items-center gap-2.5">
                    <div className="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          overview?.low_storage_warning ? "bg-amber-500" : "bg-emerald-500"
                        }`}
                        style={{ width: `${Math.min(100, Math.max(2, overview?.storage_percent || 0))}%` }}
                      />
                    </div>
                    <span className="text-xs text-slate-500 font-medium">{overview?.storage_percent || 0}%</span>
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center">
                      <ImageIcon className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Images</div>
                      <div className="text-lg font-bold text-slate-900">
                        {overview?.images_count || 0}{" "}
                        <span className="text-xs font-normal text-slate-400">files</span>
                      </div>
                      <div className="text-xs text-slate-500">{formatBytes(overview?.images_bytes || 0)}</div>
                    </div>
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                      <Film className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Videos</div>
                      <div className="text-lg font-bold text-slate-900">
                        {overview?.videos_count || 0}{" "}
                        <span className="text-xs font-normal text-slate-400">files</span>
                      </div>
                      <div className="text-xs text-slate-500">{formatBytes(overview?.videos_bytes || 0)}</div>
                    </div>
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                      <Users className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Projects &amp; Activity</div>
                      <div className="text-lg font-bold text-slate-900">
                        {overview?.projects_count || 0}{" "}
                        <span className="text-xs font-normal text-slate-400">projects</span>
                      </div>
                      <div className="text-xs text-emerald-600 font-medium">
                        {overview?.total_downloads || 0} total downloads &middot; {overview?.users_count || 1} users
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Media Grid */}
              {renderMediaGridSection()}

              {/* Bottom Activity & Local Architecture Cards */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2">
                <div className="bg-white rounded-2xl border border-slate-200/80 p-5">
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                      <Activity className="w-4 h-4 text-slate-500" /> Recent Activity
                    </h2>
                    <button
                      onClick={() => setNav("audit")}
                      className="text-xs text-blue-600 hover:text-blue-700 font-medium"
                    >
                      View all &rarr;
                    </button>
                  </div>
                  <ul className="divide-y divide-slate-100 text-xs">
                    {(overview?.recent_activity || []).slice(0, 5).map((act) => (
                      <li key={act.id} className="py-2.5 flex items-center justify-between gap-2">
                        <span className="text-slate-700 truncate">
                          <span className="font-mono text-blue-700">{act.action}</span>
                          {act.actor_email ? ` by ${act.actor_email}` : ""}
                        </span>
                        <span className="text-slate-400 shrink-0">{formatRelative(act.created_at)}</span>
                      </li>
                    ))}
                    {(!overview || overview.recent_activity.length === 0) && (
                      <li className="py-4 text-slate-400">No recent activity yet.</li>
                    )}
                  </ul>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200/80 p-5 flex items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                      <Shield className="w-4 h-4 text-blue-600" /> Private Local Network &amp; S3 BaaS
                    </div>
                    <p className="text-xs text-slate-500 mt-1.5 leading-relaxed max-w-sm">
                      All media blobs are stored in local S3-compatible object storage while metadata, RBAC, and audit trails live in PostgreSQL. Zero external internet dependencies.
                    </p>
                  </div>
                  <div className="hidden sm:flex w-16 h-16 rounded-2xl bg-blue-50 text-blue-600 items-center justify-center shrink-0">
                    <Cloud className="w-8 h-8" />
                  </div>
                </div>
              </div>
            </div>
          )}

          {nav === "library" && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-2xl font-bold text-slate-900">Media Library</h1>
                  <p className="text-sm text-slate-500 mt-0.5">
                    Browse collections, organize folders, and manage file permissions.
                  </p>
                </div>
                <select
                  value={activeProjectId}
                  onChange={(e) => {
                    setActiveProjectId(e.target.value);
                    setActiveFolderId("");
                    setPage(1);
                  }}
                  className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-800"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      Project: {p.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Folder Chips */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => {
                    setActiveFolderId("");
                    setPage(1);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border ${
                    activeFolderId === ""
                      ? "bg-blue-600 text-white border-blue-600"
                      : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <FolderIcon className="w-3.5 h-3.5" /> All Folders
                </button>
                {folders
                  .filter((f) => !activeProjectId || f.project_id === activeProjectId)
                  .map((f) => (
                    <button
                      key={f.id}
                      onClick={() => {
                        setActiveFolderId(f.id);
                        setPage(1);
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border ${
                        activeFolderId === f.id
                          ? "bg-blue-600 text-white border-blue-600"
                          : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      <FolderIcon className="w-3.5 h-3.5" /> {f.name}
                      <span className="opacity-70">({f.file_count})</span>
                    </button>
                  ))}

                {canEdit && (
                  <form onSubmit={handleCreateFolder} className="inline-flex items-center gap-1.5 ml-auto">
                    <input
                      type="text"
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      placeholder="New folder..."
                      className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs w-36"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-medium"
                    >
                      <FolderPlus className="w-3.5 h-3.5" /> Add
                    </button>
                  </form>
                )}
              </div>

              {renderMediaGridSection()}
            </div>
          )}

          {nav === "uploads" && (
            <UploadQueueView
              projects={projects}
              folders={folders}
              activeProjectId={activeProjectId}
              queue={uploadQueue}
              maxUploadBytes={maxUploadBytes}
              onEnqueue={handleEnqueueUploads}
              onRetry={(id) => {
                const target = uploadQueue.find((q) => q.id === id);
                if (target) runQueueItem(target);
              }}
              onRemoveQueueItem={(id) => setUploadQueue((prev) => prev.filter((q) => q.id !== id))}
              onClearCompleted={() => setUploadQueue((prev) => prev.filter((q) => q.status !== "completed"))}
            />
          )}

          {nav === "api-keys" && (
            <ApiKeysView projects={projects} isAdmin={user.role === "admin"} onToast={showToast} />
          )}

          {nav === "users" && (
            <UsersProjectsView
              isAdmin={user.role === "admin"}
              projects={projects}
              onRefreshProjects={refreshCore}
              onToast={showToast}
            />
          )}

          {nav === "audit" && <AuditLogsView />}

          {nav === "vpn" && <VpnView isAdmin={user.role === "admin"} onToast={showToast} />}

          {nav === "settings" && <SettingsView />}
        </main>

        {/* Right File Details Inspector */}
        {selectedMedia && (nav === "overview" || nav === "library") && (
          <DetailsInspector
            item={selectedMedia}
            folders={folders}
            canEdit={canEdit}
            onClose={() => setSelectedMedia(null)}
            onUpdated={(updated) => {
              setSelectedMedia(updated);
              setMedia((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
              refreshCore();
            }}
            onDeleted={(mediaId) => {
              setSelectedMedia(null);
              setMedia((prev) => prev.filter((m) => m.id !== mediaId));
              refreshCore();
            }}
            onToast={showToast}
          />
        )}
      </div>

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl text-xs font-medium shadow-lg border ${
            toast.tone === "error"
              ? "bg-red-600 text-white border-red-700"
              : "bg-slate-900 text-white border-slate-800"
          }`}
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
}
