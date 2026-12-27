// Copies the Silero VAD model, its AudioWorklet and the onnxruntime WASM into
// public/vad/ so hands-free mode is served from our own origin (tight CSP, no CDN).
// Runs on postinstall; the files are build artefacts and are gitignored.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'public', 'vad')
const vad = join(root, 'node_modules', '@ricky0123', 'vad-web', 'dist')
const ort = join(root, 'node_modules', 'onnxruntime-web', 'dist')

const files = [
  [vad, 'silero_vad_v5.onnx'],
  [vad, 'vad.worklet.bundle.min.js'],
  [ort, 'ort-wasm-simd-threaded.wasm'],
  [ort, 'ort-wasm-simd-threaded.mjs'],
]

mkdirSync(out, { recursive: true })
for (const [dir, name] of files) {
  const src = join(dir, name)
  if (!existsSync(src)) {
    console.warn(`[vad] missing ${src}; hands-free mode will be unavailable`)
    continue
  }
  copyFileSync(src, join(out, name))
}
console.log(`[vad] assets copied to ${out}`)
