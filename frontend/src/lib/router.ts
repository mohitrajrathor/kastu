import { useSyncExternalStore } from 'react'

/**
 * Minimal path routing: the app has two "pages" (/ and /admin), so a router
 * library isn't worth its bytes. Vercel rewrites every path to index.html.
 */
const NAV_EVENT = 'kastu:navigate'

function subscribe(onChange: () => void) {
  window.addEventListener('popstate', onChange)
  window.addEventListener(NAV_EVENT, onChange)
  return () => {
    window.removeEventListener('popstate', onChange)
    window.removeEventListener(NAV_EVENT, onChange)
  }
}

function normalize(path: string): string {
  const trimmed = path.replace(/\/+$/, '')
  return trimmed === '' ? '/' : trimmed
}

function getPath() {
  return normalize(window.location.pathname)
}

export function usePathname(): string {
  return useSyncExternalStore(subscribe, getPath, () => '/')
}

export function navigate(path: string) {
  if (normalize(path) === getPath()) return
  window.history.pushState(null, '', path)
  window.dispatchEvent(new Event(NAV_EVENT))
  window.scrollTo?.({ top: 0 })
}
