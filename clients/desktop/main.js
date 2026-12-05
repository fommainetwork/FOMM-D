const { app, BrowserWindow, ipcMain, dialog, net } = require("electron");
const path = require("path");
const fs = require("fs");

let configuredServerUrl = "http://127.0.0.1:8000";

function normalizeServerUrl(raw) {
  const parsed = new URL(String(raw || "").trim());
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Server URL must use http:// or https://");
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, "");
}

function buildApiUrl(apiPath) {
  if (typeof apiPath !== "string" || !apiPath.startsWith("/api/v1/") || apiPath.startsWith("//")) {
    throw new Error("Only relative /api/v1/ paths are allowed.");
  }
  return `${configuredServerUrl}${apiPath}`;
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 800,
    minHeight: 560,
    title: "FOMM-D Media Client",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
}

ipcMain.handle("set-server-url", (_event, rawUrl) => {
  configuredServerUrl = normalizeServerUrl(rawUrl);
  return configuredServerUrl;
});

ipcMain.handle("api-request", async (_event, { apiPath, method, headers, body }) => {
  const url = buildApiUrl(apiPath);
  // net.fetch uses Chromium's network stack and trusts the OS certificate store (e.g. Caddy local CA)
  const res = await net.fetch(url, {
    method: method || "GET",
    headers: headers || {},
    body: body ?? undefined,
  });
  if (res.status === 204) {
    return { ok: true, status: 204, data: null };
  }
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { detail: text };
  }
  return { ok: res.ok, status: res.status, data };
});

ipcMain.handle("api-upload", async (_event, { apiPath, headers, filename, mimeType, buffer }) => {
  const url = buildApiUrl(apiPath || "/api/v1/media/upload");
  const form = new FormData();
  const blob = new Blob([Buffer.from(buffer)], { type: mimeType || "application/octet-stream" });
  form.append("file", blob, filename);
  const res = await net.fetch(url, {
    method: "POST",
    headers: headers || {},
    body: form,
  });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { detail: text };
  }
  return { ok: res.ok, status: res.status, data };
});

ipcMain.handle("api-download", async (_event, { apiPath, headers, filename }) => {
  const url = buildApiUrl(apiPath);
  const res = await net.fetch(url, { headers: headers || {} });
  if (!res.ok) {
    return { saved: false, error: `HTTP ${res.status}` };
  }
  const arrayBuffer = await res.arrayBuffer();
  const { canceled, filePath } = await dialog.showSaveDialog({ defaultPath: filename });
  if (canceled || !filePath) return { saved: false };
  fs.writeFileSync(filePath, Buffer.from(arrayBuffer));
  return { saved: true, filePath };
});

ipcMain.handle("save-file", async (_event, { filename, buffer }) => {
  const { canceled, filePath } = await dialog.showSaveDialog({
    defaultPath: filename,
  });
  if (canceled || !filePath) return { saved: false };
  fs.writeFileSync(filePath, Buffer.from(buffer));
  return { saved: true, filePath };
});

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
