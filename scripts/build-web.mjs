// Builds the Vercel site into web-dist/:
//   /       download page (site/)
//   /app/   the web version of Study Notes (same UI and engines as the desktop app)
import { cpSync, mkdirSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'web-dist');
const app = join(out, 'app');
rmSync(out, { recursive: true, force: true });
mkdirSync(join(app, 'vendor', 'ort'), { recursive: true });

cpSync(join(root, 'site'), out, { recursive: true });
cpSync(join(root, 'build', 'icon.png'), join(out, 'icon.png'));

for (const f of ['app.js', 'audio.js', 'calls.js', 'pcm-worklet.js', 'styles.css', 'notes-core.js', 'web-api.js']) {
  cpSync(join(root, 'src', f), join(app, f));
}

// Point the Whisper worker at the bundled copies instead of node_modules.
const worker = readFileSync(join(root, 'src', 'whisper-worker.js'), 'utf8')
  .replace('../node_modules/@huggingface/transformers/dist/', './vendor/')
  .replace('../node_modules/onnxruntime-web/dist/', './vendor/ort/');
writeFileSync(join(app, 'whisper-worker.js'), worker);

cpSync(join(root, 'node_modules/@huggingface/transformers/dist/transformers.min.js'), join(app, 'vendor', 'transformers.min.js'));
const ortDir = join(root, 'node_modules/onnxruntime-web/dist');
for (const f of readdirSync(ortDir)) {
  // Keep the CPU and WebGPU builds; skip the rest to stay small.
  if (/^ort-wasm-simd-threaded(\.jsep|\.asyncify)?\.(mjs|wasm)$/.test(f)) cpSync(join(ortDir, f), join(app, 'vendor', 'ort', f));
}

// Web page: browser CSP, load the web api shim before the app.
const html = readFileSync(join(root, 'src', 'index.html'), 'utf8')
  .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; connect-src 'self' blob: data: https: http://localhost:11434 http://127.0.0.1:11434; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob: mediastream:" />
  <link rel="icon" href="../icon.png" />`)
  .replace('<div class="brand-sub">runs on this computer</div>', '<div class="brand-sub">web version</div>')
  .replace('<script type="module" src="app.js"></script>', '<script type="module" src="web-api.js"></script>\n  <script type="module" src="app.js"></script>');
writeFileSync(join(app, 'index.html'), html);

console.log('web-dist ready');
