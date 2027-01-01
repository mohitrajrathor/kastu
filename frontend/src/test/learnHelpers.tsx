import type { ReactElement } from 'react'
import { render } from '@testing-library/react'
import { vi } from 'vitest'
import { ShellContext, type ShellValue } from '../components/shell/ShellContext'
import type { Profile } from '../types/learning'
import type { User } from '../types'
import { jsonResponse } from './mocks'

export const TEST_USER: User = { userId: 'u-1', email: 'asha.k@example.com', role: 'user' }

export function makeProfile(patch: Partial<Profile> = {}): Profile {
  return {
    userId: 'u-1',
    email: 'asha.k@example.com',
    displayName: 'Asha',
    plan: 'free',
    isPro: false,
    proUntil: null,
    trialAvailable: true,
    level: 3,
    onboarded: true,
    onboarding: null,
    streak: { current: 4, longest: 9, lastDate: '2027-01-01' },
    showInCommunity: true,
    limits: { freeVoiceSecondsPerDay: 180, voiceSecondsUsedToday: 60, voiceSecondsLeftToday: 120 },
    mcp: { enabled: false, last4: null },
    ...patch,
  }
}

/**
 * Render a page inside a fake app shell. Returns the shell spies so tests can
 * check profile updates / immersive mode.
 */
export function renderWithShell(ui: ReactElement, opts: { profile?: Profile | null; user?: User } = {}) {
  const profile = opts.profile === undefined ? makeProfile() : opts.profile
  const exitImmersive = vi.fn()
  const shell: ShellValue = {
    user: opts.user ?? TEST_USER,
    profile,
    profileStatus: profile ? 'ready' : 'error',
    refreshProfile: vi.fn(),
    setProfile: vi.fn(),
    enterImmersive: vi.fn(() => exitImmersive),
    talkTopic: null,
    setTalkTopic: vi.fn(),
    signOut: vi.fn(),
  }
  const utils = render(<ShellContext.Provider value={shell}>{ui}</ShellContext.Provider>)
  return { ...utils, shell, exitImmersive }
}

type Handler = (body: unknown, url: URL) => unknown | Response | Promise<unknown | Response>

/**
 * Route-table fetch mock. Keys are "METHOD /path" (exact path, no query);
 * a trailing `*` matches any suffix. Unmatched requests get a 404.
 * `calls` lists every request as { method, path, body }.
 */
export function mockFetch(routes: Record<string, Handler | unknown>) {
  const calls: { method: string; path: string; search: string; body: unknown }[] = []
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    const method = (init?.method ?? 'GET').toUpperCase()
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, path: url.pathname, search: url.search, body })
    const key = `${method} ${url.pathname}`
    let handler: Handler | unknown = undefined
    if (key in routes) handler = routes[key]
    else {
      const wild = Object.keys(routes)
        .filter((k) => k.endsWith('*') && key.startsWith(k.slice(0, -1)))
        .sort((a, b) => b.length - a.length)[0]
      if (wild) handler = routes[wild]
    }
    if (handler === undefined) return jsonResponse({ detail: 'Not found' }, 404)
    const out = typeof handler === 'function' ? await (handler as Handler)(body, url) : handler
    return out instanceof Response ? out : jsonResponse(out)
  })
  vi.stubGlobal('fetch', fn)
  return { fn, calls }
}
