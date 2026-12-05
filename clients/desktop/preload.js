const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("fommDesktop", {
  apiRequest: (payload) => ipcRenderer.invoke("api-request", payload),
  apiUpload: (payload) => ipcRenderer.invoke("api-upload", payload),
  apiDownload: (payload) => ipcRenderer.invoke("api-download", payload),
  saveFile: (filename, arrayBuffer) =>
    ipcRenderer.invoke("save-file", { filename, buffer: new Uint8Array(arrayBuffer) }),
});
