// Study Notes: main process.
// Serves the UI over app://, captures system audio, stores sessions as JSON,
// and talks to the local Ollama server to write notes.
const { app, BrowserWindow, ipcMain, protocol, net, session, desktopCapturer, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { writeNotes, listModels, checkOllama } = require('./notes');
const { importBriefings } = require('./briefings');

// System audio on macOS goes through ScreenCaptureKit. These flags turn on
// loopback audio for screen share (macOS 13+). Windows supports loopback natively.
if (process.platform === 'darwin') {
  app.commandLine.appendSwitch('enable-features', 'MacLoopbackAudioForScreenShare,MacSckSystemAudioLoopbackOverride');
}

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const dataDir = () => path.join(app.getPath('userData'), 'data');
const sessionsDir = () => path.join(dataDir(), 'sessions');
const settingsFile = () => path.join(dataDir(), 'settings.json');

const DEFAULT_SETTINGS = {
  whisperModel: 'onnx-community/whisper-base',
  language: 'english',
  ollamaUrl: 'http://127.0.0.1:11434',
  ollamaModel: 'llama3.2',
  device: 'auto',
};

function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJSON(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2));
}
const getSettings = () => ({ ...DEFAULT_SETTINGS, ...readJSON(settingsFile(), {}) });
const safeId = (id) => String(id).replace(/[^a-zA-Z0-9_-]/g, '');

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    title: 'Study Notes',
    backgroundColor: '#fff7fb',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadURL('app://local/src/index.html');
  return win;
}

app.whenReady().then(() => {
  // Serve only files inside the app folder.
  protocol.handle('app', (req) => {
    const { pathname } = new URL(req.url);
    const filePath = path.normalize(path.join(__dirname, decodeURIComponent(pathname)));
    if (!filePath.startsWith(__dirname)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(filePath).toString());
  });

  // "Listen to my computer": hand the renderer the whole screen with loopback audio.
  // We only keep the audio track; the video track is stopped straight away.
  session.defaultSession.setDisplayMediaRequestHandler(async (_req, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'] });
      callback({ video: sources[0], audio: 'loopback' });
    } catch (e) {
      console.error('display media failed', e);
      callback({});
    }
  });

  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(['media', 'display-capture', 'clipboard-sanitized-write'].includes(permission));
  });

  fs.mkdirSync(sessionsDir(), { recursive: true });
  importBriefings(path.join(__dirname, 'briefings'), sessionsDir());
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

// ---------- IPC ----------
ipcMain.handle('settings:get', () => getSettings());
ipcMain.handle('settings:set', (_e, patch) => {
  const next = { ...getSettings(), ...patch };
  writeJSON(settingsFile(), next);
  return next;
});

ipcMain.handle('sessions:list', () => {
  const dir = sessionsDir();
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => readJSON(path.join(dir, f), null))
    .filter(Boolean)
    .map(({ transcript, ...meta }) => ({ ...meta, words: (transcript || []).reduce((n, s) => n + s.text.split(/\s+/).length, 0) }))
    .sort((a, b) => b.createdAt - a.createdAt);
});
ipcMain.handle('sessions:get', (_e, id) => readJSON(path.join(sessionsDir(), `${safeId(id)}.json`), null));
ipcMain.handle('sessions:save', (_e, s) => { writeJSON(path.join(sessionsDir(), `${safeId(s.id)}.json`), s); return true; });
ipcMain.handle('sessions:delete', (_e, id) => { fs.rmSync(path.join(sessionsDir(), `${safeId(id)}.json`), { force: true }); return true; });

ipcMain.handle('ollama:check', () => checkOllama(getSettings().ollamaUrl));
ipcMain.handle('ollama:models', () => listModels(getSettings().ollamaUrl));
ipcMain.handle('ollama:notes', async (e, { transcript, title, focus, kind }) => {
  const s = getSettings();
  return writeNotes({
    url: s.ollamaUrl,
    model: s.ollamaModel,
    transcript,
    title,
    focus,
    kind,
    onProgress: (msg) => e.sender.send('notes:progress', msg),
  });
});

ipcMain.handle('export:markdown', async (_e, { filename, content }) => {
  const { canceled, filePath } = await dialog.showSaveDialog({
    defaultPath: path.join(app.getPath('documents'), filename),
    filters: [{ name: 'Markdown', extensions: ['md'] }],
  });
  if (canceled || !filePath) return null;
  fs.writeFileSync(filePath, content);
  return filePath;
});
ipcMain.handle('open:dataFolder', () => shell.openPath(dataDir()));
ipcMain.handle('open:external', (_e, url) => {
  // https only: the links come from the app itself or from briefings in the briefings folder.
  // The one exception is the WhatsApp app itself.
  if (url === 'whatsapp://') return shell.openExternal(url).catch(() => shell.openExternal('https://www.whatsapp.com/download'));
  if (/^https:\/\//.test(url)) return shell.openExternal(url);
});
