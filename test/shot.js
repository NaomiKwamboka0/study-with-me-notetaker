// Test driver: runs the real app, seeds a session, clicks through views and saves screenshots.
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
require('../main.js');
const out = process.env.SHOT_DIR || '/tmp/shots';
fs.mkdirSync(out, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
app.on('browser-window-created', (_e, win) => {
  win.webContents.on('console-message', (_e, _l, msg) => console.log('[page]', msg));
  win.webContents.once('did-finish-load', async () => {
    const run = (js) => win.webContents.executeJavaScript(js);
    const snap = async (name) => { await wait(900); fs.writeFileSync(path.join(out, name + '.png'), (await win.webContents.capturePage()).toPNG()); };
    try {
      await wait(1500);
      const transcript = Array.from({ length: 40 }, (_, i) => ({ t: i * 30, text: `Line ${i}: today we look at probability, softmax and how a neural network turns scores into guesses. Then digital twins.` }));
      await run(`window.api.setSettings({name:'Naomi'})`);
      await run(`window.api.saveSession(${JSON.stringify({ id: 'demo1', title: 'ATF explainer', createdAt: Date.now(), duration: 1200, transcript, notes: null, todoDone: {}, myNotes: '', status: 'done', source: 'file' })})`);
      await run(`location.reload()`); await wait(2000);
      await snap('1-dashboard-empty-notes');
      await run(`document.querySelector('.s-card').click()`); await wait(800);
      await run(`document.querySelector('#retry').click()`); await wait(4000);
      await snap('2-session-notes');
      const saved = await run(`window.api.getSession('demo1')`);
      console.log('NOTES SAVED:', !!saved.notes, 'emdash left:', JSON.stringify(saved.notes).includes('—'), 'status', saved.status);
      await run(`document.querySelector('[data-tab=flashcards]').click()`); await wait(500);
      await run(`document.querySelector('.flash').click()`);
      await snap('3-flashcards');
      await run(`document.querySelector('[data-tab=transcript]').click()`); await wait(500);
      await snap('4-transcript');
      await run(`document.querySelector('[data-view=dashboard]').click()`);
      await snap('5-dashboard');
      await run(`document.querySelector('[data-view=new]').click()`);
      await snap('6-new');
      await run(`document.querySelector('[data-view=settings]').click()`);
      await snap('7-settings');
      // Check the whisper worker module and wasm path load (model download is blocked here).
      const workerOk = await run(`new Promise(r=>{const w=new Worker('app://local/src/whisper-worker.js',{type:'module'});w.onerror=e=>r('worker error '+e.message);w.onmessage=e=>r(JSON.stringify(e.data));w.postMessage({id:1,type:'load',model:'onnx-community/whisper-tiny',device:'wasm'});setTimeout(()=>r('timeout'),15000)})`);
      console.log('WORKER:', workerOk);
      const wasm = await run(`fetch('app://local/node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm').then(r=>r.status+' '+r.headers.get('content-type'))`);
      console.log('WASM FETCH:', wasm);
      // Decode test: audio file through the real decode path
      const dec = await run(`(async()=>{const {decodeFile}=await import('app://local/src/audio.js');const b=await (await fetch('app://local/test/sample.wav')).blob();const a=await decodeFile(new File([b],'s.wav'));return a.length+' samples'})()`);
      console.log('DECODE:', dec);
    } catch (e) { console.error('TEST FAIL', e); }
    app.exit(0);
  });
});
