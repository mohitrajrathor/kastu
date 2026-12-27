/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Backend REST origin, e.g. https://kastu-api-xyz.a.run.app (empty → same origin) */
  readonly VITE_API_URL?: string
  /** Backend WebSocket origin, e.g. wss://kastu-api-xyz.a.run.app (empty → same origin) */
  readonly VITE_WS_URL?: string
  readonly VITE_DEMO_EMAIL?: string
  readonly VITE_DEMO_PASSWORD?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
