import { useSyncExternalStore, type MouseEvent } from 'react'

/**
 * Minimal path routing with `:param` segments. A router library isn't worth its
 * bytes for a flat route table. Vercel rewrites every path to index.html.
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

export function normalize(path: string): string {
  const trimmed = path.replace(/\/+$/, '')
  return trimmed === '' ? '/' : trimmed
}

function getPath() {
  return normalize(window.location.pathname)
}

export function usePathname(): string {
  return useSyncExternalStore(subscribe, getPath, () => '/')
}

export function navigate(path: string, { replace = false }: { replace?: boolean } = {}) {
  const target = normalize(path.split(/[?#]/)[0] ?? path)
  if (target === getPath() && !path.includes('?')) return
  if (replace) window.history.replaceState(null, '', path)
  else window.history.pushState(null, '', path)
  window.dispatchEvent(new Event(NAV_EVENT))
  window.scrollTo?.({ top: 0 })
}

export type RouteParams = Record<string, string>

/**
 * Match `path` against `pattern` ("/practice/:id"). Returns the decoded params,
 * or null when it doesn't match. Segments must match one-to-one; a trailing
 * slash is ignored, and a `*` final segment matches the rest of the path.
 */
export function matchPath(pattern: string, path: string): RouteParams | null {
  const p = normalize(pattern).split('/').filter(Boolean)
  const s = normalize(path.split(/[?#]/)[0] ?? '').split('/').filter(Boolean)
  const params: RouteParams = {}
  for (let i = 0; i < p.length; i++) {
    const part = p[i]
    if (part === '*') {
      params['*'] = s.slice(i).map(safeDecode).join('/')
      return params
    }
    const seg = s[i]
    if (seg === undefined) return null
    if (part.startsWith(':')) {
      const value = safeDecode(seg)
      if (!value) return null
      params[part.slice(1)] = value
    } else if (part !== seg) {
      return null
    }
  }
  return s.length === p.length ? params : null
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/** First route whose pattern matches, with its params. */
export function matchRoutes<T extends { path: string }>(routes: readonly T[], path: string): { route: T; params: RouteParams } | null {
  for (const route of routes) {
    const params = matchPath(route.path, path)
    if (params) return { route, params }
  }
  return null
}

/** onClick for an <a href>: client-side navigation unless the user wants a new tab. */
export function handleLinkClick(e: MouseEvent<HTMLAnchorElement>, href: string) {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
  e.preventDefault()
  navigate(href)
}
