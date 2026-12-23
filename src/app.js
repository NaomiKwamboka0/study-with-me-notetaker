import { Whisper, startLive, decodeFile, chunks, rms } from './audio.js';
import { CALL_APPS, callTarget } from './calls.js';

const api = window.api;
const WEB = api.platform === 'web';
const NO_AUDIO_HELP = WEB
  ? 'No sound came through. When Chrome asks what to share, pick the Chrome tab with your class and turn on "Also share tab audio".'
  : api.platform === 'darwin'
    ? 'No computer sound came through. Allow Screen & System Audio Recording for Study Notes in System Settings > Privacy & Security, then restart the app.'
    : 'No computer sound came through. Check that something is playing through your speakers or headphones.';
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const main = $('#main');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = (sec) => {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};
const fmtDate = (ms) => new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

const PALETTE = [
  ['#ff8fb8', '#b0336a'], ['#b79cff', '#5b3fc4'], ['#6fd6b5', '#18866a'],
  ['#7cc4ff', '#1f6fb4'], ['#ffb38a', '#b4541f'], ['#ffd166', '#9a6b00'],
];
const colorFor = (text) => {
  let h = 0;
  for (const c of String(text || 'x')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
};

// Whisper sometimes "hears" these in silence. Drop them.
const JUNK = /^(\[.*\]|\(.*\)|thank you\.?|thanks for watching!?|you|\.+|subtitles by .*)$/i;
const cleanText = (t) => (JUNK.test(t.trim()) ? '' : t.trim());

let settings = await api.getSettings();
const toast = (msg, ms = 4000) => {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.add('hidden'), ms);
};

// ---------- status pills ----------
function setPill(id, cls, text) {
  const el = $(id);
  el.className = `pill ${cls}`;
  $('span', el).textContent = text;
}
const whisper = new Whisper(() => settings, (st) => {
  if (st.kind === 'download') setPill('#pill-whisper', 'warn', `Downloading model ${Math.round(st.progress)}%`);
  if (st.kind === 'device') setPill('#pill-whisper', 'ok', `Whisper ready (${st.device === 'webgpu' ? 'GPU' : 'CPU'})`);
});
async function refreshOllama() {
  const r = await api.checkOllama();
  if (!r.ok) return setPill('#pill-ollama', 'bad', 'Ollama not running');
  const models = await api.listModels();
  const has = models.some((m) => m === settings.ollamaModel || m.startsWith(`${settings.ollamaModel}:`));
  setPill('#pill-ollama', has ? 'ok' : 'warn', has ? `Ollama: ${settings.ollamaModel}` : `Pull ${settings.ollamaModel}`);
}
refreshOllama();
setInterval(refreshOllama, 20000);

// ---------- router ----------
let view = 'dashboard';
let live = null; // { session, recorder, startedAt, timer, pending }

function go(v, arg) {
  view = v;
  $$('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  main.scrollTop = 0;
  if (v === 'dashboard') return renderDashboard();
  if (v === 'new') return live?.recorder ? renderLive() : renderNew();
  if (v === 'settings') return renderSettings();
  if (v === 'session') return renderSession(arg);
}
$$('.nav-btn').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));

// ---------- dashboard ----------
let filterTag = '';
let search = '';
async function renderDashboard() {
  const all = await api.listSessions();
  const hours = all.reduce((n, s) => n + (s.duration || 0), 0) / 3600;
  const cards = all.reduce((n, s) => n + (s.notes?.flashcards?.length || 0), 0);
  const todos = all.reduce((n, s) => n + (s.notes?.to_do || []).filter((_, i) => !s.todoDone?.[i]).length, 0);
  const tags = [...new Set(all.flatMap((s) => [s.notes?.subject, ...(s.notes?.tags || [])]).filter(Boolean).map((t) => t.toLowerCase()))].slice(0, 14);

  const q = search.toLowerCase();
  const shown = all.filter((s) => {
    const hay = [s.title, s.notes?.title, s.notes?.summary, s.notes?.subject, ...(s.notes?.tags || [])].join(' ').toLowerCase();
    return (!q || hay.includes(q)) && (!filterTag || hay.includes(filterTag));
  });

  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  main.innerHTML = `
    <div class="page-head">
      <div>
        <h1>${hello}${settings.name ? `, ${esc(settings.name)}` : ''} ✿</h1>
        <div class="sub">${WEB ? 'Your sessions are saved in this browser, on this computer.' : 'Everything here stays on this computer.'}</div>
      </div>
      <button class="btn primary big" id="go-new">🎧 New session</button>
    </div>
    <div class="grid stats">
      <div class="stat pink"><div class="n">${all.length}</div><div class="l">sessions</div></div>
      <div class="stat lilac"><div class="n">${hours.toFixed(1)}</div><div class="l">hours of learning</div></div>
      <div class="stat mint"><div class="n">${cards}</div><div class="l">flashcards</div></div>
      <div class="stat sun"><div class="n">${todos}</div><div class="l">open to-dos</div></div>
    </div>
    <div class="toolbar">
      <input type="search" id="search" placeholder="Search notes, topics, tags" value="${esc(search)}" />
      <div class="chips">
        <span class="chip ${!filterTag ? 'on' : ''}" data-tag="">all</span>
        ${tags.map((t) => `<span class="chip ${filterTag === t ? 'on' : ''}" data-tag="${esc(t)}">${esc(t)}</span>`).join('')}
      </div>
    </div>
    ${shown.length ? `<div class="grid sessions">${shown.map(sessionCard).join('')}</div>` : `
      <div class="card empty"><div class="big">📚</div>
        <p>${all.length ? 'Nothing matches that search.' : 'No sessions yet. Start one while you watch a class or a recorded video, or import a recording.'}</p>
      </div>`}
  `;
  $('#go-new').onclick = () => go('new');
  const si = $('#search');
  si.oninput = () => { search = si.value; clearTimeout(si.t); si.t = setTimeout(() => { renderDashboard().then(() => { const n = $('#search'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }); }, 250); };
  $$('.chip').forEach((c) => (c.onclick = () => { filterTag = c.dataset.tag; renderDashboard(); }));
  $$('.s-card').forEach((c) => (c.onclick = () => go('session', c.dataset.id)));
}

function sessionCard(s) {
  const n = s.notes || {};
  const [c1, c2] = colorFor(n.subject || s.title);
  const status = { recording: '● recording', transcribing: 'transcribing…', notes: 'writing notes…', error: 'needs a retry' }[s.status] || '';
  return `
    <div class="s-card" data-id="${esc(s.id)}">
      <div class="band" style="background:${c1}"></div>
      <div class="subject" style="color:${c2}">${esc(n.subject || (s.source === 'file' ? 'recording' : s.source === 'briefing' ? 'briefing' : s.kind === 'call' ? 'call' : 'live session'))}</div>
      <div class="title">${esc(n.title || s.title || 'Untitled session')}</div>
      <div class="snip">${esc(n.summary || status || 'No notes yet.')}</div>
      <div class="row">${(n.tags || []).slice(0, 3).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
      <div class="meta"><span>${fmtDate(s.createdAt)}</span><span>${fmtTime(s.duration || 0)}</span>${status ? `<span>${status}</span>` : ''}</div>
    </div>`;
}

// ---------- new session ----------
function renderNew() {
  main.innerHTML = `
    <div class="page-head"><div><h1>New session</h1><div class="sub">Listen live while you study, sit in on a call, or give me a recording.</div></div></div>
    <div class="card" style="margin-bottom:16px">
      <div class="two">
        <label class="field">Session name (optional)<input type="text" id="s-title" placeholder="e.g. Building with LLMs, unit 1" /></label>
        <label class="field">What do you want from it? (optional)<input type="text" id="s-focus" placeholder="e.g. exam prep, definitions, code steps" /></label>
      </div>
    </div>
    <div class="grid choose">
      <div class="option live">
        <h2>🎙️ Listen live</h2>
        <div class="hint">Play your class, meeting or recorded video, then press start. I transcribe every 30 seconds while it plays.</div>
        <label class="toggle"><input type="checkbox" id="src-system" checked /> ${WEB ? 'A Chrome tab (your course, YouTube, Google Meet)' : 'Computer sound (videos, Zoom, Meet, Teams)'}</label>
        <label class="toggle"><input type="checkbox" id="src-mic" /> My microphone (my own voice)</label>
        <button class="btn primary big" id="start-live">Start listening</button>
        <div class="hint">${WEB
          ? 'Chrome asks what to share: pick the tab with your class and turn on "Also share tab audio". Only the sound is kept. For Zoom or other desktop apps, use the desktop version.'
          : api.platform === 'darwin'
          ? 'First time on a Mac: macOS asks for Screen &amp; System Audio Recording. Allow it, then restart the app. Only the sound is kept, never the picture.'
          : 'Windows picks up whatever is playing through your speakers or headphones. Only the sound is kept, never the picture.'}</div>
      </div>
      <div class="option file">
        <h2>📼 Import a recording</h2>
        <div class="hint">Audio or video files work: mp3, m4a, wav, mp4, mov, webm.</div>
        <div class="drop" id="drop">Drop a file here or click to pick one<input type="file" id="file" accept="audio/*,video/*" hidden /></div>
        <div id="file-progress" class="hidden">
          <div class="busy"><div class="spinner"></div><b id="fp-label">Reading the file…</b></div>
          <div class="progress" style="margin-top:10px"><div id="fp-bar"></div></div>
        </div>
      </div>
      <div class="option call">
        <h2>📞 WhatsApp or Instagram call</h2>
        <div class="hint">Join the call on this computer, then press start. I hear both sides, write down who said what (you or them), and give you a summary, decisions and to-dos when you stop.</div>
        <div class="two">
          <label class="field">Where is the call?<select id="call-app">${Object.entries(CALL_APPS).map(([id, a]) => `<option value="${id}">${a.name}</option>`).join('')}</select></label>
          <label class="field">Call link (optional)<input type="text" id="call-link" placeholder="Paste the invite link if you have one" /></label>
        </div>
        <div class="row">
          <button class="btn big" id="call-open"></button>
          <button class="btn primary big" id="call-start">2. Start listening</button>
        </div>
        <div class="hint" id="call-hint"></div>
        <div class="hint"><b>Tell the others you are taking notes before you start.</b> In many places you need their permission to record or transcribe a call. Wear headphones, or your microphone will also pick up their voices.</div>
      </div>
    </div>`;

  const callApp = $('#call-app');
  const showCallApp = () => {
    $('#call-open').textContent = `1. Open ${CALL_APPS[callApp.value].name}`;
    $('#call-hint').textContent = !WEB
      ? 'I cannot join by myself: WhatsApp and Instagram do not let other apps into a call. You join, I listen.'
      : callApp.value === 'whatsapp'
        ? 'This only works if the call runs in a Chrome tab. For calls in the WhatsApp app, use the desktop version of Study Notes.'
        : 'Take the call in Chrome. When Chrome asks what to share, pick the call and turn on "Also share tab audio".';
  };
  callApp.onchange = showCallApp;
  showCallApp();
  $('#call-open').onclick = () => {
    const target = callTarget(callApp.value, $('#call-link').value, WEB);
    if (!target) return toast(`That does not look like a ${CALL_APPS[callApp.value].name} link.`);
    api.openExternal(target);
  };
  $('#call-start').onclick = () => beginLive({
    system: true, mic: true, kind: 'call',
    title: $('#s-title').value || `${CALL_APPS[callApp.value].name} call, ${new Date().toLocaleString()}`,
    focus: $('#s-focus').value,
  });

  $('#start-live').onclick = () => beginLive({ system: $('#src-system').checked, mic: $('#src-mic').checked, title: $('#s-title').value, focus: $('#s-focus').value });

  const drop = $('#drop');
  const fileIn = $('#file');
  drop.onclick = () => fileIn.click();
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) importFile(e.dataTransfer.files[0]); };
  fileIn.onchange = () => fileIn.files[0] && importFile(fileIn.files[0]);
}

function blankSession(extra) {
  return { id: newId(), createdAt: Date.now(), duration: 0, transcript: [], notes: null, todoDone: {}, myNotes: '', status: 'recording', ...extra };
}

async function importFile(file) {
  const title = $('#s-title')?.value || file.name.replace(/\.[^.]+$/, '');
  const focus = $('#s-focus')?.value || '';
  $('#drop').classList.add('hidden');
  $('#file-progress').classList.remove('hidden');
  const label = $('#fp-label'), bar = $('#fp-bar');
  const s = blankSession({ title, focus, source: 'file', fileName: file.name, status: 'transcribing' });
  try {
    const audio = await decodeFile(file);
    s.duration = audio.length / 16000;
    await api.saveSession(s);
    const parts = [...chunks(audio)];
    label.textContent = 'Loading Whisper (the first time downloads the model)…';
    await whisper.warmUp();
    for (let i = 0; i < parts.length; i++) {
      label.textContent = `Transcribing ${fmtTime(parts[i].start)} of ${fmtTime(s.duration)}`;
      bar.style.width = `${(i / parts.length) * 100}%`;
      if (rms(parts[i].audio) < 0.002) continue;
      const text = cleanText(await whisper.transcribe(parts[i].audio));
      if (text) s.transcript.push({ t: parts[i].start, text });
      if (i % 4 === 3) await api.saveSession(s);
    }
    bar.style.width = '100%';
    await api.saveSession(s);
    go('session', s.id);
    makeNotes(s.id);
  } catch (err) {
    console.error(err);
    s.status = 'error';
    await api.saveSession(s);
    toast(`Could not read that file: ${err.message}`, 7000);
    renderNew();
  }
}

// ---------- live recording ----------
async function beginLive({ system, mic, title, focus, kind = 'study' }) {
  const s = blankSession({ title: title || `Session ${new Date().toLocaleString()}`, focus, kind, source: 'live' });
  const call = kind === 'call';
  try {
    whisper.warmUp().catch((e) => toast(`Whisper failed to load: ${e.message}`, 7000));
    const recorder = await startLive({
      system, mic, separate: call,
      ...(call ? { chunkSeconds: 20 } : {}), // shorter turns keep a conversation in order
      onLevel: (v, who) => { const m = $(who === 'Me' ? '#meter-me' : '#meter'); if (m) m.style.width = `${v * 100}%`; },
      onChunk: (audio, start, who) => {
        if (rms(audio) < 0.002) return;
        live && live.pending++;
        updateLiveStatus();
        whisper.transcribe(audio)
          .then((t) => {
            const text = cleanText(t);
            if (!text) return;
            const line = { t: start, text, ...(who ? { who } : {}) };
            s.transcript.push(line);
            s.transcript.sort((a, b) => a.t - b.t);
            api.saveSession(s);
            appendLine(line);
          })
          .catch((e) => toast(`Transcription hiccup: ${e.message}`))
          .finally(() => { if (live) live.pending--; updateLiveStatus(); });
      },
      onEnded: () => { if (live) stopLive(); },
    });
    await api.saveSession(s);
    live = { session: s, recorder, startedAt: Date.now(), pausedFor: 0, pausedAt: 0, pending: 0 };
    live.timer = setInterval(() => {
      const t = $('#timer');
      if (t) t.textContent = fmtTime(elapsed());
    }, 500);
    $('#pill-rec').classList.remove('hidden');
    renderLive();
  } catch (err) {
    console.error(err);
    if (err.message === 'NO_SYSTEM_AUDIO') return toast(NO_AUDIO_HELP, 9000);
    if (err.message === 'NO_MIC') return toast('I could not use your microphone. Allow it for Study Notes in your system or browser privacy settings, then try again.', 9000);
    if (err.name === 'NotAllowedError') return toast('Sharing was cancelled, so there is nothing to listen to.', 6000);
    toast(err.message || String(err), 8000);
  }
}

const elapsed = () => live ? (Date.now() - live.startedAt - live.pausedFor - (live.pausedAt ? Date.now() - live.pausedAt : 0)) / 1000 : 0;

function renderLive() {
  const s = live.session;
  const call = s.kind === 'call';
  main.innerHTML = `
    <div class="page-head"><div><h1>${esc(s.title)}</h1><div class="sub">${call ? 'Listening to both sides of your call.' : 'Listening. Keep your class or video playing.'}</div></div></div>
    <div class="live-wrap">
      <div class="card grid" style="gap:14px">
        <div class="timer" id="timer">${fmtTime(elapsed())}</div>
        ${call ? '<div class="hint">Them</div>' : ''}<div class="meter"><div id="meter"></div></div>
        ${call ? '<div class="hint">Me</div><div class="meter"><div id="meter-me"></div></div>' : ''}
        <div class="hint" id="live-status"></div>
        <div class="row">
          <button class="btn" id="pause">${live.recorder.paused ? '▶ Resume' : '❚❚ Pause'}</button>
          <button class="btn primary" id="stop">■ Stop and write ${call ? 'summary' : 'notes'}</button>
        </div>
      </div>
      <div class="card">
        <h2>Live transcript</h2>
        <div class="transcript" id="live-lines">${s.transcript.map(lineHtml).join('') || `<div class="hint" id="live-empty">The first lines show up about ${call ? 20 : 30} seconds after the sound starts.</div>`}</div>
      </div>
    </div>`;
  $('#pause').onclick = () => {
    if (live.recorder.paused) { live.recorder.resume(); live.pausedFor += Date.now() - live.pausedAt; live.pausedAt = 0; }
    else { live.recorder.pause(); live.pausedAt = Date.now(); }
    renderLive();
  };
  $('#stop').onclick = stopLive;
  updateLiveStatus();
}

function updateLiveStatus() {
  const el = $('#live-status');
  if (!el || !live) return;
  el.textContent = live.pending ? `Transcribing ${live.pending} chunk${live.pending > 1 ? 's' : ''}…` : 'Up to date.';
}

const tsHtml = (l) => `<div class="ts">${fmtTime(l.t)}${l.who ? `<br><span class="who ${l.who === 'Me' ? 'me' : ''}">${esc(l.who)}</span>` : ''}</div>`;
const lineText = (l) => `[${fmtTime(l.t)}] ${l.who ? `${l.who}: ` : ''}${l.text}`;
const lineHtml = (l) => `<div class="line">${tsHtml(l)}<div>${esc(l.text)}</div></div>`;
function appendLine(l) {
  const box = $('#live-lines');
  if (!box) return;
  $('#live-empty')?.remove();
  box.insertAdjacentHTML('beforeend', lineHtml(l));
  box.scrollTop = box.scrollHeight;
}

async function stopLive() {
  if (!live) return;
  const cur = live;
  live = null;
  clearInterval(cur.timer);
  $('#pill-rec').classList.add('hidden');
  const s = cur.session;
  s.duration = (Date.now() - cur.startedAt - cur.pausedFor - (cur.pausedAt ? Date.now() - cur.pausedAt : 0)) / 1000;
  s.status = 'transcribing';
  live = null;
  main.innerHTML = `<div class="card busy"><div class="spinner"></div><b>Finishing the last bit of transcript…</b></div>`;
  live = { pending: cur.pending, session: s }; // keep counting the jobs still running
  await cur.recorder.stop();
  // Wait for queued chunks to finish.
  await new Promise((resolve) => {
    const tick = () => (live.pending <= 0 ? resolve() : setTimeout(tick, 300));
    tick();
  });
  live = null;
  await api.saveSession(s);
  go('session', s.id);
  makeNotes(s.id);
}

// ---------- notes ----------
const writing = new Set();
api.onNotesProgress((msg) => { const el = $('#notes-progress'); if (el) el.textContent = msg; });

async function makeNotes(id) {
  if (writing.has(id)) return;
  const s = await api.getSession(id);
  if (!s.transcript.length) {
    s.status = 'done';
    await api.saveSession(s);
    toast('No speech was picked up, so there is nothing to write notes from.', 6000);
    if (view === 'session') renderSession(id);
    return;
  }
  writing.add(id);
  s.status = 'notes';
  await api.saveSession(s);
  if (view === 'session') renderSession(id);
  try {
    const text = s.transcript.map(lineText).join('\n');
    const notes = await api.writeNotes({ transcript: text, title: s.title, focus: s.focus, kind: s.kind });
    const fresh = await api.getSession(id);
    fresh.notes = notes;
    fresh.todoDone = {};
    fresh.status = 'done';
    await api.saveSession(fresh);
  } catch (err) {
    const fresh = await api.getSession(id);
    fresh.status = 'error';
    fresh.error = err.message;
    await api.saveSession(fresh);
    toast(`Notes failed: ${err.message}. Is Ollama open, with ${settings.ollamaModel} pulled?`, 9000);
  } finally {
    writing.delete(id);
    if (view === 'session' && currentSessionId === id) renderSession(id);
  }
}

// ---------- session view ----------
let currentSessionId = null;
let tab = 'notes';
async function renderSession(id) {
  if (currentSessionId !== id) tab = 'notes';
  currentSessionId = id;
  const s = await api.getSession(id);
  if (!s) return go('dashboard');
  const n = s.notes;
  const [c1, c2] = colorFor(n?.subject || s.title);

  main.innerHTML = `
    <div class="page-head">
      <div>
        <div class="subject" style="color:${c2};font-weight:800;font-size:13px;text-transform:uppercase;letter-spacing:.6px">${esc(n?.subject || '')}</div>
        <h1>${esc(n?.title || s.title)}</h1>
        <div class="sub">${fmtDate(s.createdAt)} · ${fmtTime(s.duration)} · ${s.transcript.length} transcript lines ${(n?.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join(' ')}</div>
      </div>
      <div class="row">
        <button class="btn mint" id="export">⬇ Export .md</button>
        <button class="btn" id="copy">Copy notes</button>
        <button class="btn" id="regen" ${writing.has(id) ? 'disabled' : ''}>↻ Rewrite notes</button>
        <button class="btn danger" id="del">Delete</button>
      </div>
    </div>
    <div class="tabs">
      ${['notes', 'flashcards', 'transcript', 'mine'].filter((t) => t !== 'flashcards' || s.kind !== 'call').map((t) => `<button class="tab ${tab === t ? 'on' : ''}" data-tab="${t}">${{ notes: s.kind === 'call' ? '📝 Summary' : '📝 Notes', flashcards: '🃏 Flashcards', transcript: '🗒️ Transcript', mine: '✏️ My notes' }[t]}</button>`).join('')}
    </div>
    <div id="tab-body"></div>`;

  const body = $('#tab-body');
  if (tab === 'notes') body.innerHTML = notesHtml(s, c1);
  if (tab === 'flashcards') body.innerHTML = flashHtml(s);
  if (tab === 'transcript') body.innerHTML = transcriptHtml(s);
  if (tab === 'mine') body.innerHTML = `<div class="card"><h2>My own notes</h2><textarea id="mine" rows="18" placeholder="Anything you want to add in your own words. Saved as you type.">${esc(s.myNotes)}</textarea></div>`;

  $$('.tab').forEach((b) => (b.onclick = () => { tab = b.dataset.tab; renderSession(id); }));
  $$('a[data-ext]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); api.openExternal(a.href); }));
  $('#regen').onclick = () => makeNotes(id);
  $('#retry')?.addEventListener('click', () => makeNotes(id));
  $('#del').onclick = async () => {
    if (!confirm('Delete this session and its notes? This cannot be undone.')) return;
    await api.deleteSession(id);
    go('dashboard');
  };
  $('#export').onclick = async () => {
    const p = await api.exportMarkdown(`${(n?.title || s.title).replace(/[^\w\- ]+/g, '').trim() || 'notes'}.md`, toMarkdown(s));
    if (p) toast(`Saved to ${p}`);
  };
  $('#copy').onclick = async () => { await navigator.clipboard.writeText(toMarkdown(s)); toast('Notes copied'); };
  $$('.todo input').forEach((cb) => (cb.onchange = async () => {
    const fresh = await api.getSession(id);
    fresh.todoDone = { ...fresh.todoDone, [cb.dataset.i]: cb.checked };
    await api.saveSession(fresh);
    cb.nextElementSibling.classList.toggle('done', cb.checked);
  }));
  $$('.flash').forEach((f) => (f.onclick = () => f.classList.toggle('flipped')));
  $('#shuffle')?.addEventListener('click', () => {
    const grid = $('.flash-grid');
    [...grid.children].sort(() => Math.random() - 0.5).forEach((c) => { c.classList.remove('flipped'); grid.appendChild(c); });
  });
  const ts = $('#t-search');
  if (ts) ts.oninput = () => {
    const q = ts.value.trim().toLowerCase();
    $$('.line', body).forEach((l) => {
      const txt = l.dataset.text;
      l.classList.toggle('hidden', q && !txt.toLowerCase().includes(q));
      const div = l.lastElementChild;
      div.innerHTML = q ? esc(txt).replace(new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), (m) => `<mark>${m}</mark>`) : esc(txt);
    });
  };
  const mine = $('#mine');
  if (mine) mine.oninput = () => {
    clearTimeout(mine.t);
    mine.t = setTimeout(async () => { const fresh = await api.getSession(id); fresh.myNotes = mine.value; await api.saveSession(fresh); }, 400);
  };
}

function notesHtml(s, c1) {
  const n = s.notes;
  if (writing.has(s.id) || s.status === 'notes') {
    return `<div class="card busy"><div class="spinner"></div><div><b>Writing your notes with ${esc(settings.ollamaModel)}…</b><div class="hint" id="notes-progress">Starting</div></div></div>`;
  }
  if (!n) {
    return `<div class="card empty"><div class="big">🌱</div><p>${s.status === 'error' ? `The notes did not finish${s.error ? `: ${esc(s.error)}` : ''}.` : 'No notes yet.'}</p><button class="btn primary" id="retry">Write notes now</button></div>`;
  }
  const call = s.kind === 'call';
  const list = (arr) => `<ul class="points">${arr.map((p) => `<li><span>${esc(p)}</span></li>`).join('')}</ul>`;
  return `
    <div class="grid notes-grid">
      <div class="grid">
        <div class="card summary" style="border-left:6px solid ${c1}">${esc(n.summary)}</div>
        <div class="card"><h2>${call ? 'What was said' : 'Things to remember'}</h2>${list(n.key_points || [])}</div>
        ${n.decisions?.length ? `<div class="card"><h2>🤝 What we agreed</h2>${list(n.decisions)}</div>` : ''}
        ${n.concepts?.length ? `<div class="card"><h2>Words and ideas</h2><div class="grid concepts">${n.concepts.map((c) => `<div class="concept"><b>${esc(c.term)}</b>${esc(c.meaning)}</div>`).join('')}</div></div>` : ''}
        ${n.examples?.length ? `<div class="card"><h2>${s.source === 'briefing' ? 'Examples' : 'Examples they used'}</h2>${list(n.examples)}</div>` : ''}
        ${n.links?.length ? `<div class="card"><h2>🔗 Sources</h2><ul class="points">${n.links.filter((l) => /^https:\/\//.test(l.url)).map((l) => `<li><span><a href="${esc(l.url)}" data-ext="1">${esc(l.title || l.url)}</a></span></li>`).join('')}</ul></div>` : ''}
      </div>
      <div class="grid">
        <div class="card side-card todo"><h2>✅ To do</h2>${n.to_do?.length ? n.to_do.map((t, i) => `<label><input type="checkbox" data-i="${i}" ${s.todoDone?.[i] ? 'checked' : ''}/><span class="${s.todoDone?.[i] ? 'done' : ''}">${esc(t)}</span></label>`).join('') : `<div class="hint">${call ? 'Nobody took on a task.' : 'Nothing was assigned.'}</div>`}</div>
        <div class="card side-card confused"><h2>🤔 ${call ? 'Still open' : 'Look up later'}</h2>${n.still_confused?.length ? list(n.still_confused) : '<div class="hint">Nothing flagged.</div>'}</div>
        ${call ? '' : `<div class="card side-card"><h2>🃏 Quick quiz</h2><div class="hint">${n.flashcards?.length || 0} flashcards ready in the Flashcards tab.</div></div>`}
      </div>
    </div>`;
}

function flashHtml(s) {
  const cards = s.notes?.flashcards || [];
  if (!cards.length) return `<div class="card empty"><div class="big">🃏</div><p>No flashcards yet.</p></div>`;
  return `<div class="row" style="margin-bottom:12px"><span class="hint">Click a card to flip it.</span><button class="btn ghost" id="shuffle">🔀 Shuffle</button></div>
    <div class="grid flash-grid">${cards.map((c) => `<div class="flash"><div class="inner"><div class="face front">${esc(c.q)}</div><div class="face back">${esc(c.a)}</div></div></div>`).join('')}</div>`;
}

function transcriptHtml(s) {
  if (!s.transcript.length) return `<div class="card empty"><div class="big">🔇</div><p>No speech was picked up.</p></div>`;
  return `<div class="card"><input type="search" id="t-search" placeholder="Find a word in the transcript" style="margin-bottom:14px" />
    <div class="transcript" style="max-height:none">${s.transcript.map((l) => `<div class="line" data-text="${esc(l.text)}">${tsHtml(l)}<div>${esc(l.text)}</div></div>`).join('')}</div></div>`;
}

function toMarkdown(s) {
  const n = s.notes || {};
  const out = [`# ${n.title || s.title}`, '', `${n.subject ? `${n.subject} · ` : ''}${fmtDate(s.createdAt)} · ${fmtTime(s.duration)}`, ''];
  if (n.tags?.length) out.push(n.tags.map((t) => `#${t.replace(/\s+/g, '-')}`).join(' '), '');
  if (n.summary) out.push('## Summary', '', n.summary, '');
  if (n.key_points?.length) out.push(s.kind === 'call' ? '## What was said' : '## Things to remember', '', ...n.key_points.map((p) => `- ${p}`), '');
  if (n.decisions?.length) out.push('## What we agreed', '', ...n.decisions.map((p) => `- ${p}`), '');
  if (n.concepts?.length) out.push('## Words and ideas', '', ...n.concepts.map((c) => `- **${c.term}**: ${c.meaning}`), '');
  if (n.examples?.length) out.push('## Examples', '', ...n.examples.map((p) => `- ${p}`), '');
  if (n.to_do?.length) out.push('## To do', '', ...n.to_do.map((t, i) => `- [${s.todoDone?.[i] ? 'x' : ' '}] ${t}`), '');
  if (n.still_confused?.length) out.push(s.kind === 'call' ? '## Still open' : '## Look up later', '', ...n.still_confused.map((p) => `- ${p}`), '');
  if (n.flashcards?.length) out.push('## Flashcards', '', ...n.flashcards.flatMap((c) => [`**Q:** ${c.q}`, `**A:** ${c.a}`, '']));
  if (n.links?.length) out.push('## Sources', '', ...n.links.map((l) => `- [${l.title || l.url}](${l.url})`), '');
  if (s.myNotes) out.push('## My notes', '', s.myNotes, '');
  out.push('## Transcript', '', ...s.transcript.map(lineText));
  return out.join('\n');
}

// ---------- settings ----------
async function renderSettings() {
  const models = await api.listModels();
  const ok = (await api.checkOllama()).ok;
  const whisperModels = [
    ['onnx-community/whisper-tiny', 'Tiny: fastest, rougher (about 40 MB)'],
    ['onnx-community/whisper-base', 'Base: good balance (about 80 MB)'],
    ['onnx-community/whisper-small', 'Small: most accurate, slower (about 250 MB)'],
    ['onnx-community/whisper-base.en', 'Base, English only'],
  ];
  main.innerHTML = `
    <div class="page-head"><div><h1>Settings</h1><div class="sub">Two local engines do the work: Whisper hears, Ollama writes.</div></div></div>
    <div class="settings">
      <div class="card grid" style="gap:14px">
        <h2>You</h2>
        <label class="field">Name for the greeting<input type="text" id="name" value="${esc(settings.name || '')}" placeholder="Naomi" /></label>
      </div>
      <div class="card grid" style="gap:14px">
        <h2>🎧 Transcription (Whisper)</h2>
        <div class="two">
          <label class="field">Model<select id="wmodel">${whisperModels.map(([v, l]) => `<option value="${v}" ${settings.whisperModel === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label class="field">Language spoken<input type="text" id="lang" value="${esc(settings.language)}" placeholder="english, swahili, french…" /></label>
        </div>
        <label class="field">Run on<select id="device">
          <option value="auto" ${settings.device === 'auto' ? 'selected' : ''}>Graphics chip if available, else CPU</option>
          <option value="wasm" ${settings.device === 'wasm' ? 'selected' : ''}>CPU only</option>
        </select></label>
        <div class="hint">The model downloads once from Hugging Face the first time, then works offline.</div>
      </div>
      <div class="card grid" style="gap:14px">
        <h2>✍️ Notes writer (Ollama) ${ok ? '<span class="tag" style="background:var(--mint-soft);color:#18866a">connected</span>' : '<span class="tag" style="background:#ffe4ea;color:#c2304f">not running</span>'}</h2>
        <div class="two">
          <label class="field">Ollama address<input type="text" id="ourl" value="${esc(settings.ollamaUrl)}" /></label>
          <label class="field">Model
            ${models.length ? `<select id="omodel">${models.map((m) => `<option ${m === settings.ollamaModel || m.startsWith(`${settings.ollamaModel}:`) ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select>`
              : `<input type="text" id="omodel" value="${esc(settings.ollamaModel)}" />`}
          </label>
        </div>
        <div class="hint">${ok ? 'Pick any model you have pulled. llama3.2 (3B) is quick on 8 GB machines. qwen2.5:7b or llama3.1:8b write better notes if you have 16 GB.'
          : 'Install Ollama, open it, then run <code>ollama pull llama3.2</code> in Terminal (Mac) or PowerShell (Windows).'}</div>
        ${WEB ? `<div class="hint">The web version talks to Ollama on your computer, so Ollama has to allow this site once. Mac: <code>launchctl setenv OLLAMA_ORIGINS "${esc(location.origin)}"</code> then quit and reopen Ollama. Windows: <code>setx OLLAMA_ORIGINS "${esc(location.origin)}"</code> then quit and reopen Ollama. If Chrome asks to let this site reach devices on your local network, say Allow.</div>` : ''}
        ${ok ? '' : '<div><button class="btn" id="get-ollama">Get Ollama</button></div>'}
      </div>
      <div class="row">
        <button class="btn primary" id="save">Save settings</button>
        ${WEB ? '' : '<button class="btn ghost" id="data">Open my data folder</button>'}
      </div>
    </div>`;
  $('#get-ollama')?.addEventListener('click', () => api.openExternal('https://ollama.com/download'));
  $('#data')?.addEventListener('click', () => api.openDataFolder());
  $('#save').onclick = async () => {
    settings = await api.setSettings({
      name: $('#name').value.trim(),
      whisperModel: $('#wmodel').value,
      language: $('#lang').value.trim().toLowerCase() || 'english',
      device: $('#device').value,
      ollamaUrl: $('#ourl').value.trim().replace(/\/$/, ''),
      ollamaModel: $('#omodel').value.trim(),
    });
    toast('Saved');
    refreshOllama();
  };
}

// Finish sessions that were cut off (app closed mid-way).
for (const s of await api.listSessions()) {
  if (s.status === 'recording' || s.status === 'transcribing' || s.status === 'notes') {
    const full = await api.getSession(s.id);
    full.status = full.notes ? 'done' : 'error';
    await api.saveSession(full);
  }
}

go('dashboard');
