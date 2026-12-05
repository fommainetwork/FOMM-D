const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("fommDesktop", {
  saveFile: (filename, arrayBuffer) =>
    ipcRenderer.invoke("save-file", { filename, buffer: new Uint8Array(arrayBuffer) }),
});
