import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'
import fs from 'node:fs'
import type { Plugin } from 'vite'

const BACKEND = process.env.KASTU_BACKEND_URL ?? 'http://localhost:8000'

/**
 * Dev only: onnxruntime-web dynamically imports /vad/ort-wasm-simd-threaded.mjs at
 * runtime. Vite refuses module imports from /public, so serve /vad/* verbatim.
 * Production (Vercel) serves these as plain static files and needs nothing.
 */
function serveVadAssets(): Plugin {
  const dir = path.resolve(import.meta.dirname, 'public/vad')
  const types: Record<string, string> = {
    '.mjs': 'text/javascript',
    '.js': 'text/javascript',
    '.wasm': 'application/wasm',
    '.onnx': 'application/octet-stream',
  }
  return {
    name: 'kastu-serve-vad-assets',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split('?')[0] ?? ''
        if (!url.startsWith('/vad/')) return next()
        const file = path.join(dir, path.basename(url))
        if (!file.startsWith(dir) || !fs.existsSync(file)) return next()
        res.setHeader('Content-Type', types[path.extname(file)] ?? 'application/octet-stream')
        fs.createReadStream(file).pipe(res)
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [serveVadAssets(), react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  server: {
    proxy: {
      '/api': { target: BACKEND, changeOrigin: true },
      '/ws': { target: BACKEND, ws: true, changeOrigin: true },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
  },
})
