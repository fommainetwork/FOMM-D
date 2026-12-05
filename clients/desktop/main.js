const { app, BrowserWindow, ipcMain, dialog, session } = require("electron");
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

ipcMain.handle("save-file", async (_event, { filename, buffer }) => {
  const { canceled, filePath } = await dialog.showSaveDialog({
    defaultPath: filename,
  });
  if (canceled || !filePath) return { saved: false };
  fs.writeFileSync(filePath, Buffer.from(buffer));
  return { saved: true, filePath };
});

app.whenReady().then(() => {
  // Desktop app loads local file:// UI; omit browser Origin header on API calls
  // so servers do not need to weaken CORS to allow "Origin: null".
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ["http://*/*", "https://*/*"] },
    (details, callback) => {
      const headers = { ...details.requestHeaders };
      if (headers.Origin === "null" || headers.origin === "null") {
        delete headers.Origin;
        delete headers.origin;
      }
      callback({ requestHeaders: headers });
    }
  );
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
