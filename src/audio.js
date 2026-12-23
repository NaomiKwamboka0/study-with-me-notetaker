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

// Groups incoming frames into chunks of a fixed length.
function chunker(seconds, onChunk) {
  const target = seconds * SAMPLE_RATE;
  let frames = [];
  let frameLen = 0;
  let emitted = 0; // seconds already sent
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
  return {
    push(data) {
      frames.push(data);
      frameLen += data.length;
      if (frameLen >= target) flush();
    },
    flush,
  };
}

// ---- Live capture ----
// onChunk(audio, startSeconds, who) fires for every chunk; onLevel(0..1) drives the meter.
// With separate: true (calls) the computer sound and the microphone are kept apart,
// so who is 'Them' or 'Me'. Otherwise they are mixed and who is undefined.
export async function startLive({ system, mic, separate = false, chunkSeconds = CHUNK_SECONDS, onChunk, onLevel, onEnded }) {
  const sources = []; // { stream, who }
  const release = () => sources.forEach(({ stream }) => stream.getTracks().forEach((t) => t.stop()));
  let ctx;
  try {
    if (system) {
      const display = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: { width: 320, height: 180, frameRate: 1 } });
      sources.push({ stream: display, who: 'Them' });
      display.getVideoTracks().forEach((t) => t.stop());
      if (!display.getAudioTracks().length) throw new Error('NO_SYSTEM_AUDIO');
    }
    if (mic) {
      try {
        sources.push({ stream: await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }), who: 'Me' });
      } catch (e) {
        console.error('microphone failed', e);
        throw new Error('NO_MIC');
      }
    }
    if (!sources.length) throw new Error('Pick at least one sound source.');

    ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
    await ctx.audioWorklet.addModule(new URL('./pcm-worklet.js', import.meta.url));
  } catch (e) {
    release();
    ctx?.close();
    throw e;
  }

  // The worklets must reach the destination to run; a muted gain keeps them silent.
  const mute = ctx.createGain();
  mute.gain.value = 0;
  mute.connect(ctx.destination);

  let paused = false;
  const groups = separate ? sources.map((s) => [s]) : [sources];
  const collectors = groups.map((group) => {
    const who = separate ? group[0].who : undefined;
    const chunks = chunker(chunkSeconds, (audio, start) => onChunk(audio, start, who));
    const node = new AudioWorkletNode(ctx, 'pcm-collector');
    for (const { stream } of group) ctx.createMediaStreamSource(stream).connect(node);
    node.connect(mute);
    node.port.onmessage = ({ data }) => {
      if (paused) return;
      onLevel?.(Math.min(1, rms(data) * 6), who);
      chunks.push(data);
    };
    return chunks;
  });
  sources.forEach(({ stream }) => stream.getAudioTracks().forEach((t) => t.addEventListener('ended', () => onEnded?.())));

  return {
    pause() { paused = true; },
    resume() { paused = false; },
    get paused() { return paused; },
    async stop() {
      paused = true;
      collectors.forEach((c) => c.flush());
      release();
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
