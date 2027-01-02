const { contextBridge, ipcRenderer } = require('electron'); contextBridge.exposeInMainWorld('eduTimeAPI', { labWindowButton: (a) => ipcRenderer.invoke('B', a) });
