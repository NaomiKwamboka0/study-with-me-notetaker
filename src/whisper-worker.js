// Runs Whisper locally with transformers.js. The model is downloaded once from
// Hugging Face on first use, then cached on this computer.
import { pipeline, env } from '../node_modules/@huggingface/transformers/dist/transformers.min.js';

env.allowLocalModels = false;
env.useBrowserCache = true;
env.backends.onnx.wasm.wasmPaths = new URL('../node_modules/onnxruntime-web/dist/', import.meta.url).href;

let transcriber = null;
let loadedKey = '';

async function load(model, device) {
  const key = `${model}|${device}`;
  if (transcriber && loadedKey === key) return;
  const progress_callback = (p) => {
    if (p.status === 'progress') self.postMessage({ type: 'download', file: p.file, progress: p.progress || 0 });
  };
  const tryDevice = async (d) =>
    pipeline('automatic-speech-recognition', model, {
      device: d,
      dtype: d === 'webgpu' ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
      progress_callback,
    });

  if (device === 'wasm') {
    transcriber = await tryDevice('wasm');
  } else {
    try {
      if (!('gpu' in navigator) || !(await navigator.gpu.requestAdapter())) throw new Error('no gpu');
      transcriber = await tryDevice('webgpu');
      self.postMessage({ type: 'device', device: 'webgpu' });
    } catch {
      transcriber = await tryDevice('wasm');
      self.postMessage({ type: 'device', device: 'wasm' });
    }
  }
  loadedKey = key;
}

self.onmessage = async ({ data }) => {
  const { id, type } = data;
  try {
    if (type === 'load') {
      await load(data.model, data.device);
      self.postMessage({ id, type: 'ready' });
    } else if (type === 'transcribe') {
      await load(data.model, data.device);
      const english = /\.en$/.test(data.model);
      const out = await transcriber(data.audio, {
        ...(english ? {} : { language: data.language || 'english', task: 'transcribe' }),
        chunk_length_s: 30,
        stride_length_s: 5,
      });
      self.postMessage({ id, type: 'result', text: (out.text || '').trim() });
    }
  } catch (err) {
    self.postMessage({ id, type: 'error', error: String(err?.message || err) });
  }
};
