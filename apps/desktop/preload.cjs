const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('zenoDesktop', {
  isElectron: true,
  platform: process.platform,
  minimize: () => ipcRenderer.invoke('window:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
  close: () => ipcRenderer.invoke('window:close'),
  isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
  onMaximizedChange: (cb) => {
    const listener = (_ev, val) => cb(Boolean(val));
    ipcRenderer.on('window:maximized', listener);
    return () => ipcRenderer.removeListener('window:maximized', listener);
  },
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  openGitHubLogin: () => ipcRenderer.invoke('github:openLogin'),
  fetchWithSession: (url, options) => ipcRenderer.invoke('session:fetch', url, options),
  popOutPhone: (opts) => ipcRenderer.invoke('phone:popout', opts),
});

