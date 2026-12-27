function trimSlash(url: string): string {
  return url.replace(/\/+$/, '')
}

/** REST origin. Empty string means same-origin (Vite dev proxy / same host). */
export const API_URL = trimSlash(import.meta.env.VITE_API_URL ?? '')

/**
 * WebSocket origin. Resolution order:
 * 1. VITE_WS_URL
 * 2. VITE_API_URL with http(s) swapped for ws(s)
 * 3. same origin as the page
 */
export function getWsBaseUrl(): string {
  const explicit = import.meta.env.VITE_WS_URL
  if (explicit) return trimSlash(explicit)
  if (API_URL) return API_URL.replace(/^http/i, 'ws')
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${protocol}//${window.location.host}`
}

export function buildWsUrl(userId: string, token: string): string {
  return `${getWsBaseUrl()}/ws/${encodeURIComponent(userId)}?token=${encodeURIComponent(token)}`
}

export const DEMO_EMAIL = import.meta.env.VITE_DEMO_EMAIL || 'dev@kastu.ai'
export const DEMO_PASSWORD = import.meta.env.VITE_DEMO_PASSWORD || 'Password123!'
