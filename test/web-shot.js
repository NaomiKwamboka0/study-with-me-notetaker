// Serves web-dist like Vercel would and drives the web version in Electron (no preload, so the web api is used).
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'web-dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.wasm': 'application/wasm' };
http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(root, p);
  if (!fs.existsSync(f)) { res.statusCode = 404; return res.end(); }
  if (p.startsWith('/app/')) { res.setHeader('Cross-Origin-Opener-Policy', 'same-origin'); res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless'); }
  res.setHeader('Content-Type', types[path.extname(f)] || 'application/octet-stream');
  fs.createReadStream(f).pipe(res);
}).listen(8080);
const out = '/tmp/webshots'; fs.mkdirSync(out, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 820, show: false });
  win.webContents.on('console-message', (e) => console.log('[page]', e.message));
  const snap = async (n) => { await wait(900); fs.writeFileSync(`${out}/${n}.png`, (await win.webContents.capturePage()).toPNG()); };
  const run = (js) => win.webContents.executeJavaScript(js);
  try {
    await win.loadURL('http://localhost:8080/'); await wait(800); await snap('landing');
    await win.loadURL('http://localhost:8080/app/'); await wait(2000);
    console.log('platform', await run('window.api.platform'), 'isolated', await run('crossOriginIsolated'));
    const transcript = Array.from({ length: 10 }, (_, i) => ({ t: i * 30, text: `Line ${i} about softmax.` }));
    await run(`window.api.saveSession(${JSON.stringify({ id: 'w1', title: 'Web test', createdAt: Date.now(), duration: 300, transcript, notes: null, todoDone: {}, myNotes: '', status: 'done' })})`);
    await run('location.reload()'); await wait(2000);
    await run(`document.querySelector('.s-card').click()`); await wait(700);
    await run(`document.querySelector('#retry').click()`); await wait(3000);
    const s = await run(`window.api.getSession('w1')`);
    console.log('WEB NOTES:', !!s.notes, s.status);
    await snap('web-notes');
    await run(`document.querySelector('[data-view=settings]').click()`); await snap('web-settings');
    const w = await run(`new Promise(r=>{const w=new Worker('/app/whisper-worker.js',{type:'module'});w.onerror=e=>r('worker error '+e.message);w.onmessage=e=>r(JSON.stringify(e.data));w.postMessage({id:1,type:'load',model:'onnx-community/whisper-tiny',device:'wasm'});setTimeout(()=>r('timeout'),15000)})`);
    console.log('WORKER:', w);
  } catch (e) { console.error('FAIL', e); }
  app.exit(0);
});
