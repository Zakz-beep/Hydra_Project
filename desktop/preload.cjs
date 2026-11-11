const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vrpDesktop', Object.freeze({
  platform: 'windows',
  minimize: () => ipcRenderer.invoke('vrp-window', 'minimize'),
  toggleMaximize: () => ipcRenderer.invoke('vrp-window', 'maximize'),
  close: () => ipcRenderer.invoke('vrp-window', 'close'),
}));
