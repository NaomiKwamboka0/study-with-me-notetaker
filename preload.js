const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  listSessions: () => ipcRenderer.invoke('sessions:list'),
  getSession: (id) => ipcRenderer.invoke('sessions:get', id),
  saveSession: (s) => ipcRenderer.invoke('sessions:save', s),
  deleteSession: (id) => ipcRenderer.invoke('sessions:delete', id),
  checkOllama: () => ipcRenderer.invoke('ollama:check'),
  listModels: () => ipcRenderer.invoke('ollama:models'),
  writeNotes: (args) => ipcRenderer.invoke('ollama:notes', args),
  onNotesProgress: (fn) => ipcRenderer.on('notes:progress', (_e, msg) => fn(msg)),
  exportMarkdown: (filename, content) => ipcRenderer.invoke('export:markdown', { filename, content }),
  openDataFolder: () => ipcRenderer.invoke('open:dataFolder'),
  openExternal: (url) => ipcRenderer.invoke('open:external', url),
});
