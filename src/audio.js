// Audio in: live capture (computer sound + mic) and imported recordings.
// Everything is turned into 16 kHz mono Float32 audio, which is what Whisper wants.

export const SAMPLE_RATE = 16000;
const CHUNK_SECONDS = 30;

// ---- Whisper worker wrapper: one job at a time, in order ----
export class Whisper {
  constructor(getSettings, onStatus) {
    this.getSettings = getSettings;
    this.onStatus = onStatus || (() => {});
    this.worker = new Worker(new URL('./whisper-worker.js', import.meta.url), { type: 'module' });
    this.jobs = new Map();
    this.nextId = 1;
    this.queue = Promise.resolve();
    this.worker.onmessage = ({ data }) => {
      if (data.type === 'download') return this.onStatus({ kind: 'download', file: data.file, progress: data.progress });
      if (data.type === 'device') return this.onStatus({ kind: 'device', device: data.device });
      const job = this.jobs.get(data.id);
      if (!job) return;
      this.jobs.delete(data.id);
      if (data.type === 'error') job.reject(new Error(data.error));
      else job.resolve(data.text ?? true);
    };
  }

  send(msg, transfer = []) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.jobs.set(id, { resolve, reject });
      this.worker.postMessage({ ...msg, id }, transfer);
    });
  }

  async warmUp() {
    const s = await this.getSettings();
    return this.send({ type: 'load', model: s.whisperModel, device: s.device });
  }

  transcribe(audio) {
    const run = async () => {
      const s = await this.getSettings();
      return this.send({ type: 'transcribe', audio, model: s.whisperModel, device: s.device, language: s.language }, [audio.buffer]);
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }
}

export function rms(audio) {
  let sum = 0;
  for (let i = 0; i < audio.length; i++) sum += audio[i] * audio[i];
  return Math.sqrt(sum / Math.max(1, audio.length));
}

// ---- Live capture ----
// onChunk(audio, startSeconds) fires every 30 s of audio; onLevel(0..1) drives the meter.
export async function startLive({ system, mic, onChunk, onLevel, onEnded }) {
  const streams = [];
  if (system) {
    const display = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: { width: 320, height: 180, frameRate: 1 } });
    display.getVideoTracks().forEach((t) => t.stop());
    if (!display.getAudioTracks().length) {
      display.getTracks().forEach((t) => t.stop());
      throw new Error('NO_SYSTEM_AUDIO');
    }
    streams.push(display);
  }
  if (mic) {
    streams.push(await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }));
  }
  if (!streams.length) throw new Error('Pick at least one sound source.');

  const ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
  await ctx.audioWorklet.addModule(new URL('./pcm-worklet.js', import.meta.url));
  const node = new AudioWorkletNode(ctx, 'pcm-collector');
  for (const s of streams) {
    ctx.createMediaStreamSource(s).connect(node);
    s.getAudioTracks().forEach((t) => t.addEventListener('ended', () => onEnded?.()));
  }
  // The worklet must reach the destination to run; a muted gain keeps it silent.
  const mute = ctx.createGain();
  mute.gain.value = 0;
  node.connect(mute).connect(ctx.destination);

  let paused = false;
  let frames = [];
  let frameLen = 0;
  let emitted = 0; // seconds already sent
  const target = CHUNK_SECONDS * SAMPLE_RATE;

  const flush = () => {
    if (!frameLen) return;
    const out = new Float32Array(frameLen);
    let o = 0;
    for (const f of frames) { out.set(f, o); o += f.length; }
    frames = [];
    frameLen = 0;
    const start = emitted;
    emitted += out.length / SAMPLE_RATE;
    onChunk(out, start);
  };

  node.port.onmessage = ({ data }) => {
    if (paused) return;
    frames.push(data);
    frameLen += data.length;
    onLevel?.(Math.min(1, rms(data) * 6));
    if (frameLen >= target) flush();
  };

  return {
    pause() { paused = true; },
    resume() { paused = false; },
    get paused() { return paused; },
    async stop() {
      flush();
      streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
      await ctx.close();
    },
  };
}

// ---- Imported recordings (mp3, m4a, wav, mp4, webm, mov...) ----
export async function decodeFile(file) {
  const buf = await file.arrayBuffer();
  const tmp = new AudioContext();
  let decoded;
  try {
    decoded = await tmp.decodeAudioData(buf);
  } finally {
    tmp.close();
  }
  const length = Math.ceil(decoded.duration * SAMPLE_RATE);
  const off = new OfflineAudioContext(1, length, SAMPLE_RATE);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start();
  const rendered = await off.startRendering();
  return rendered.getChannelData(0);
}

export function* chunks(audio, seconds = CHUNK_SECONDS) {
  const size = seconds * SAMPLE_RATE;
  for (let i = 0; i < audio.length; i += size) {
    yield { audio: audio.slice(i, i + size), start: i / SAMPLE_RATE };
  }
}
