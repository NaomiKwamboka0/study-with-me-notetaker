// Web version of window.api. The desktop app gets this from preload.js.
// Sessions and settings live in this browser (IndexedDB). Notes come from
// Ollama running on this computer, reached straight from the page.
import { writeNotes, listModels, checkOllama } from './notes-core.js';

const DEFAULT_SETTINGS = {
  whisperModel: 'onnx-community/whisper-base',
  language: 'english',
  ollamaUrl: 'http://localhost:11434',
  ollamaModel: 'llama3.2',
  device: 'auto',
};

const dbp = new Promise((resolve, reject) => {
  const req = indexedDB.open('study-notes', 1);
  req.onupgradeneeded = () => {
    req.result.createObjectStore('sessions', { keyPath: 'id' });
    req.result.createObjectStore('kv');
  };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

async function tx(store, mode, fn) {
  const db = await dbp;
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const r = fn(t.objectStore(store));
    t.oncomplete = () => resolve(r?.result);
    t.onerror = () => reject(t.error);
  });
}

const getSettings = async () => ({ ...DEFAULT_SETTINGS, ...((await tx('kv', 'readonly', (s) => s.get('settings'))) || {}) });
const progressListeners = [];

window.api = {
  platform: 'web',
  getSettings,
  async setSettings(patch) {
    const next = { ...(await getSettings()), ...patch };
    await tx('kv', 'readwrite', (s) => s.put(next, 'settings'));
    return next;
  },
  async listSessions() {
    const all = (await tx('sessions', 'readonly', (s) => s.getAll())) || [];
    return all
      .map(({ transcript, ...meta }) => ({ ...meta, words: (transcript || []).reduce((n, l) => n + l.text.split(/\s+/).length, 0) }))
      .sort((a, b) => b.createdAt - a.createdAt);
  },
  getSession: async (id) => (await tx('sessions', 'readonly', (s) => s.get(id))) || null,
  saveSession: async (s) => { await tx('sessions', 'readwrite', (st) => st.put(JSON.parse(JSON.stringify(s)))); return true; },
  deleteSession: async (id) => { await tx('sessions', 'readwrite', (s) => s.delete(id)); return true; },
  checkOllama: async () => checkOllama((await getSettings()).ollamaUrl),
  listModels: async () => listModels((await getSettings()).ollamaUrl),
  async writeNotes({ transcript, title, focus, kind }) {
    const s = await getSettings();
    return writeNotes({ url: s.ollamaUrl, model: s.ollamaModel, transcript, title, focus, kind, onProgress: (m) => progressListeners.forEach((fn) => fn(m)) });
  },
  onNotesProgress: (fn) => progressListeners.push(fn),
  async exportMarkdown(filename, content) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type: 'text/markdown' }));
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    return `your Downloads folder (${filename})`;
  },
  openDataFolder: async () => {},
  openExternal: async (url) => { window.open(url, '_blank', 'noopener'); },
};
