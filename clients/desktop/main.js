const { app, BrowserWindow, ipcMain, dialog } = require("electron");
const path = require("path");
const fs = require("fs");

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

ipcMain.handle("api-request", async (_event, { url, method, headers, body }) => {
  const res = await fetch(url, {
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

ipcMain.handle("api-upload", async (_event, { url, headers, filename, mimeType, buffer }) => {
  const form = new FormData();
  const blob = new Blob([Buffer.from(buffer)], { type: mimeType || "application/octet-stream" });
  form.append("file", blob, filename);
  const res = await fetch(url, {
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

ipcMain.handle("api-download", async (_event, { url, headers, filename }) => {
  const res = await fetch(url, { headers: headers || {} });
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
