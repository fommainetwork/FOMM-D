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
  if (window.fommDesktop && window.fommDesktop.apiRequest) {
    const res = await window.fommDesktop.apiRequest({
      apiPath: path,
      method: init.method || "GET",
      headers,
      body: init.body,
    });
    if (res.status === 204) return null;
    if (!res.ok) throw new Error(res.data?.error?.message || res.data?.detail || `HTTP ${res.status}`);
    return res.data;
  }
  const url = `${serverUrl.replace(/\/$/, "")}${path}`;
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
  grid.replaceChildren();
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "card";
    empty.style.gridColumn = "1/-1";
    empty.style.textAlign = "center";
    empty.style.color = "#64748b";
    empty.textContent = "No media files found.";
    grid.appendChild(empty);
    return;
  }
  const base = serverUrl.replace(/\/$/, "");
  items.forEach((m) => {
    const card = document.createElement("div");
    card.className = "media-card";
    card.dataset.id = m.id;

    if (m.thumbnail_url && String(m.thumbnail_url).startsWith("/api/v1/")) {
      const img = document.createElement("img");
      img.src = `${base}${m.thumbnail_url}?access_token=${encodeURIComponent(accessToken)}`;
      img.alt = m.filename || "";
      card.appendChild(img);
    } else {
      const ph = document.createElement("div");
      ph.className = "placeholder";
      ph.textContent = String(m.extension || "").replace(".", "").toUpperCase() || "FILE";
      card.appendChild(ph);
    }

    const meta = document.createElement("div");
    meta.className = "meta";
    const nameEl = document.createElement("div");
    nameEl.className = "name";
    nameEl.textContent = m.filename || "";
    const subEl = document.createElement("div");
    subEl.className = "sub";
    subEl.textContent = `${(Number(m.size_bytes || 0) / 1024).toFixed(1)} KB \u00b7 ${m.media_kind || ""}`;
    meta.appendChild(nameEl);
    meta.appendChild(subEl);
    card.appendChild(meta);

    card.addEventListener("click", () => openPreview(m));
    grid.appendChild(card);
  });
}

function openPreview(item) {
  selectedItem = item;
  const base = serverUrl.replace(/\/$/, "");
  const stream = `${base}${item.stream_url}?access_token=${encodeURIComponent(accessToken)}`;
  $("previewTitle").textContent = item.filename;
  $("previewInfo").textContent = `${item.content_type} • ${item.size_bytes} bytes • ${item.is_public ? "Public" : "Private"}`;
  const container = $("previewMedia");
  container.replaceChildren();
  if (item.media_kind === "image") {
    const img = document.createElement("img");
    img.src = stream;
    img.alt = item.filename || "";
    container.appendChild(img);
  } else if (item.media_kind === "video") {
    const vid = document.createElement("video");
    vid.src = stream;
    vid.controls = true;
    container.appendChild(vid);
  } else if (item.media_kind === "audio") {
    const aud = document.createElement("audio");
    aud.src = stream;
    aud.controls = true;
    aud.style.width = "100%";
    container.appendChild(aud);
  } else {
    const box = document.createElement("div");
    box.style.padding = "20px";
    box.style.background = "#f8fafc";
    box.style.borderRadius = "10px";
    box.style.textAlign = "center";
    box.textContent = `Preview not available for ${item.extension || ""}`;
    container.appendChild(box);
  }
  $("previewModal").classList.remove("hidden");
}

$("btnSettings").addEventListener("click", () => $("settingsView").classList.toggle("hidden"));
$("btnSaveServer").addEventListener("click", async () => {
  const val = $("serverUrlInput").value.trim().replace(/\/$/, "");
  if (!val) return;
  try {
    if (window.fommDesktop && window.fommDesktop.setServerUrl) {
      await window.fommDesktop.setServerUrl(val);
    }
  } catch (err) {
    showError(err.message || "Invalid server URL.");
    return;
  }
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
          apiPath: "/api/v1/media/upload",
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
      apiPath: selectedItem.download_url,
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
(async () => {
  if (window.fommDesktop && window.fommDesktop.setServerUrl) {
    await window.fommDesktop.setServerUrl(serverUrl).catch(() => {});
  }
  if (accessToken) loadMedia();
})();
