// Drives a whole call in the real app with fake sound: Them = a tone, Me = Chromium's fake mic.
// Whisper is replaced by a stub (no model download). Start test/mock-ollama.js first.
const { app } = require('electron');
const fs = require('fs'), path = require('path'), os = require('os');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'study-notes-')));
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
require('../main.js');
const out = process.env.SHOT_DIR || '/tmp/shots';
fs.mkdirSync(out, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
app.on('browser-window-created', (_e, win) => {
  win.webContents.on('console-message', (e) => console.log('[page]', e.message));
  win.webContents.once('did-finish-load', async () => {
    const run = (js) => win.webContents.executeJavaScript(js, true);
    const snap = async (n) => { await wait(700); fs.writeFileSync(path.join(out, `${n}.png`), (await win.webContents.capturePage()).toPNG()); };
    let code = 1;
    try {
      await wait(1500);
      await run(`(async () => {
        const { Whisper } = await import('app://local/src/audio.js');
        Whisper.prototype.warmUp = async () => true;
        Whisper.prototype.transcribe = async (a) => 'heard ' + (a.length / 16000).toFixed(1) + ' seconds';
        navigator.mediaDevices.getDisplayMedia = async () => {
          const c = new AudioContext(), o = c.createOscillator(), d = c.createMediaStreamDestination();
          o.connect(d); o.start(); return d.stream;
        };
        document.querySelector('[data-view=new]').click();
      })()`);
      await snap('call-1-new');
      await run(`document.querySelector('#call-start').click()`);
      await wait(23000);
      await snap('call-2-live');
      await run(`document.querySelector('#stop').click()`);
      await wait(3000);
      await snap('call-3-summary');
      const s = await run(`window.api.listSessions().then((l) => window.api.getSession(l.find((x) => x.kind === 'call').id))`);
      console.log(JSON.stringify(s.transcript), s.status);
      const at = (who) => s.transcript.filter((l) => l.who === who).length;
      if (at('Me') !== 2 || at('Them') !== 2 || s.status !== 'done' || !s.notes) throw new Error('call session is wrong');
      console.log('CALL OK');
      code = 0;
    } catch (e) { console.error('FAIL', e); }
    app.exit(code);
  });
});
