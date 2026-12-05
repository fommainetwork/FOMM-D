const $ = (id) => document.getElementById(id);

let serverUrl = localStorage.getItem("fomm_server_url") || "http://127.0.0.1:8000";
let accessToken = localStorage.getItem("fomm_desktop_token") || "";
let currentUser = null;
let selectedItem = null;

function showError(msg) {
  const el = $("errorBox");
  if (!msg) {
    el.classList.add("hidden");
    return;
  }
  el.textContent = msg;
  el.classList.remove("hidden");
}

function authHeaders() {
  return { Authorization: `Bearer ${accessToken}` };
}

function updateViews() {
  $("serverUrlInput").value = serverUrl;
  $("serverLabel").textContent = `Server: ${serverUrl}`;
  if (accessToken) {
    $("loginView").classList.add("hidden");
    $("libraryView").classList.remove("hidden");
    $("btnLogout").classList.remove("hidden");
  } else {
    $("loginView").classList.remove("hidden");
    $("libraryView").classList.add("hidden");
    $("btnLogout").classList.add("hidden");
  }
}

async function apiJson(path, init = {}) {
  const headers = { ...(init.headers || {}) };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const url = `${serverUrl.replace(/\/$/, "")}${path}`;
  if (window.fommDesktop && window.fommDesktop.apiRequest) {
    const res = await window.fommDesktop.apiRequest({
      url,
      method: init.method || "GET",
      headers,
      body: init.body,
    });
    if (res.status === 204) return null;
    if (!res.ok) throw new Error(res.data?.error?.message || res.data?.detail || `HTTP ${res.status}`);
    return res.data;
  }
  const res = await fetch(url, { ...init, headers });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || data?.detail || `HTTP ${res.status}`);
  return data;
}

async function loadMedia() {
  showError("");
  try {
    const q = new URLSearchParams();
    const search = $("searchInput").value.trim();
    const kind = $("kindFilter").value;
    if (search) q.set("search", search);
    if (kind !== "all") q.set("media_kind", kind);
    const data = await apiJson(`/api/v1/media?${q.toString()}`);
    renderGrid(data.items || []);
  } catch (err) {
    showError(err.message);
  }
}

function renderGrid(items) {
  const grid = $("mediaGrid");
  if (!items.length) {
    grid.innerHTML = `<div class="card" style="grid-column:1/-1;text-align:center;color:#64748b;">No media files found.</div>`;
    return;
  }
  const base = serverUrl.replace(/\/$/, "");
  grid.innerHTML = items
    .map((m) => {
      const thumb = m.thumbnail_url
        ? `<img src="${base}${m.thumbnail_url}?access_token=${encodeURIComponent(accessToken)}" alt="${m.filename}" />`
        : `<div class="placeholder">${m.extension.replace(".", "").toUpperCase()}</div>`;
      return `
        <div class="media-card" data-id="${m.id}">
          ${thumb}
          <div class="meta">
            <div class="name">${m.filename}</div>
            <div class="sub">${(m.size_bytes / 1024).toFixed(1)} KB &middot; ${m.media_kind}</div>
          </div>
        </div>
      `;
    })
    .join("");

  grid.querySelectorAll(".media-card").forEach((el) => {
    el.addEventListener("click", () => {
      const item = items.find((x) => x.id === el.dataset.id);
      if (item) openPreview(item);
    });
  });
}

function openPreview(item) {
  selectedItem = item;
  const base = serverUrl.replace(/\/$/, "");
  const stream = `${base}${item.stream_url}?access_token=${encodeURIComponent(accessToken)}`;
  $("previewTitle").textContent = item.filename;
  $("previewInfo").textContent = `${item.content_type} • ${item.size_bytes} bytes • ${item.is_public ? "Public" : "Private"}`;
  if (item.media_kind === "image") {
    $("previewMedia").innerHTML = `<img src="${stream}" alt="${item.filename}" />`;
  } else if (item.media_kind === "video") {
    $("previewMedia").innerHTML = `<video src="${stream}" controls></video>`;
  } else if (item.media_kind === "audio") {
    $("previewMedia").innerHTML = `<audio src="${stream}" controls style="width:100%"></audio>`;
  } else {
    $("previewMedia").innerHTML = `<div style="padding:20px;background:#f8fafc;border-radius:10px;text-align:center;">Preview not available for ${item.extension}</div>`;
  }
  $("previewModal").classList.remove("hidden");
}

$("btnSettings").addEventListener("click", () => $("settingsView").classList.toggle("hidden"));
$("btnSaveServer").addEventListener("click", () => {
  const val = $("serverUrlInput").value.trim().replace(/\/$/, "");
  if (!val) return;
  if (val !== serverUrl) {
    accessToken = "";
    currentUser = null;
    localStorage.removeItem("fomm_desktop_token");
  }
  serverUrl = val;
  localStorage.setItem("fomm_server_url", serverUrl);
  $("settingsView").classList.add("hidden");
  updateViews();
});

$("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  showError("");
  try {
    const res = await apiJson("/api/v1/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: $("emailInput").value.trim(),
        password: $("passwordInput").value,
      }),
    });
    accessToken = res.access_token;
    currentUser = res.user;
    localStorage.setItem("fomm_desktop_token", accessToken);
    updateViews();
    loadMedia();
  } catch (err) {
    showError(err.message);
  }
});

$("btnLogout").addEventListener("click", async () => {
  await apiJson("/api/v1/auth/logout", { method: "POST" }).catch(() => {});
  accessToken = "";
  currentUser = null;
  localStorage.removeItem("fomm_desktop_token");
  updateViews();
});

$("btnRefresh").addEventListener("click", loadMedia);
$("btnUpload").addEventListener("click", () => $("uploadInput").click());
$("uploadInput").addEventListener("change", async (e) => {
  const files = Array.from(e.target.files || []);
  showError("");
  for (const file of files) {
    try {
      if (window.fommDesktop && window.fommDesktop.apiUpload) {
        const buf = new Uint8Array(await file.arrayBuffer());
        const res = await window.fommDesktop.apiUpload({
          url: `${serverUrl.replace(/\/$/, "")}/api/v1/media/upload`,
          headers: authHeaders(),
          filename: file.name,
          mimeType: file.type || "application/octet-stream",
          buffer: buf,
        });
        if (!res.ok) {
          throw new Error(res.data?.error?.message || res.data?.detail || `HTTP ${res.status}`);
        }
      } else {
        const fd = new FormData();
        fd.append("file", file);
        await apiJson("/api/v1/media/upload", { method: "POST", body: fd });
      }
    } catch (err) {
      showError(`Upload failed for ${file.name}: ${err.message}`);
    }
  }
  e.target.value = "";
  loadMedia();
});

$("btnClosePreview").addEventListener("click", () => $("previewModal").classList.add("hidden"));
$("btnDownloadPreview").addEventListener("click", async () => {
  if (!selectedItem) return;
  const base = serverUrl.replace(/\/$/, "");
  if (window.fommDesktop && window.fommDesktop.apiDownload) {
    const result = await window.fommDesktop.apiDownload({
      url: `${base}${selectedItem.download_url}`,
      headers: authHeaders(),
      filename: selectedItem.filename,
    });
    if (result?.error) showError(`Download failed: ${result.error}`);
    return;
  }
  const res = await fetch(`${base}${selectedItem.download_url}`, { headers: authHeaders() });
  const buf = await res.arrayBuffer();
  if (window.fommDesktop) {
    await window.fommDesktop.saveFile(selectedItem.filename, buf);
  }
});

updateViews();
if (accessToken) loadMedia();
