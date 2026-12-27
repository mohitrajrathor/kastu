import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from '../App'
import { jsonResponse } from './mocks'
import { makeEmptyOverview, makeOverview } from './adminFixture'
import { formatCompact, formatCountdown, formatDuration, formatMs, formatUsd, niceTicks } from '../admin/format'

const ADMIN = { userId: 'u-admin', email: 'admin@kastu.ai', role: 'admin' }
const LEARNER = { userId: 'u-1', email: 'learner@example.com', role: 'user' }

function mockApi({ me = ADMIN, overviewStatus = 200, empty = false }: { me?: object; overviewStatus?: number; empty?: boolean } = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.endsWith('/api/auth/me')) return jsonResponse(me)
    if (url.includes('/api/admin/overview')) {
      if (overviewStatus !== 200) return jsonResponse({ detail: 'Admin only' }, overviewStatus)
      const days = Number(new URL(url, 'http://x').searchParams.get('days') ?? 14)
      return jsonResponse(empty ? makeEmptyOverview(days) : makeOverview(days))
    }
    if (url.endsWith('/api/topics')) return jsonResponse([])
    return jsonResponse({}, 404)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const overviewCalls = (m: ReturnType<typeof mockApi>) =>
  m.mock.calls.map(([u]) => String(u)).filter((u) => u.includes('/api/admin/overview'))

describe('admin dashboard', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('kastu_token', 'tok')
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    window.history.replaceState(null, '', '/')
  })

  it('renders KPIs from the overview payload', async () => {
    window.history.replaceState(null, '', '/admin')
    const fetchMock = mockApi()
    render(<App />)

    expect(await screen.findByRole('heading', { name: 'Usage & health' })).toBeInTheDocument()
    const users = await screen.findByTestId('kpi-users')
    expect(users).toHaveTextContent('128')
    expect(users).toHaveTextContent('+9 new in 14 days')
    expect(screen.getByTestId('kpi-turns')).toHaveTextContent('1,284')
    expect(screen.getByTestId('kpi-avg-session')).toHaveTextContent('4m 12s')
    expect(screen.getByTestId('kpi-cost')).toHaveTextContent('$0.40')
    expect(screen.getByTestId('kpi-cost')).toHaveTextContent('Billed $0.00')
    expect(screen.getByTestId('kpi-cost-turn')).toHaveTextContent('$0.00031')
    expect(screen.getByTestId('kpi-429')).toHaveTextContent('17')
    expect(screen.getByTestId('cost-billed')).toHaveTextContent('$0.00')

    // quota meter per key/model with a reset countdown
    const key1 = screen.getByRole('article', { name: 'Key key#1' })
    expect(within(key1).getByText('8 / 100 requests')).toBeInTheDocument()
    expect(within(key1).getByText('Nearly out')).toBeInTheDocument()
    expect(within(key1).getByText(/resets in 3h 1[12]m/)).toBeInTheDocument()
    expect(screen.getByRole('article', { name: 'Key key#3' })).toHaveTextContent('Disabled')

    // live stats are labelled as in-process
    expect(screen.getByText(/in-process, not persisted/)).toBeInTheDocument()
    expect(overviewCalls(fetchMock)[0]).toContain('days=14')
    const [, init] = fetchMock.mock.calls.find(([u]) => String(u).includes('/api/admin/overview')) as unknown as [string, RequestInit]
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok')
  })

  it('shows the Admin link only to admins', async () => {
    mockApi({ me: LEARNER })
    const { unmount } = render(<App />)
    expect(await screen.findByText('learner@example.com')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Admin' })).toBeNull()
    unmount()

    mockApi({ me: ADMIN })
    render(<App />)
    const link = await screen.findByRole('link', { name: 'Admin' })
    fireEvent.click(link)
    expect(window.location.pathname).toBe('/admin')
    expect(await screen.findByRole('heading', { name: 'Usage & health' })).toBeInTheDocument()
  })

  it('shows a polite 403 screen to non-admins without calling the admin API', async () => {
    window.history.replaceState(null, '', '/admin')
    const fetchMock = mockApi({ me: LEARNER })
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'This page is for kastu admins' })).toBeInTheDocument()
    expect(screen.getByText(/Error 403/)).toBeInTheDocument()
    expect(overviewCalls(fetchMock)).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: /Back to practice/ }))
    expect(window.location.pathname).toBe('/')
  })

  it('shows the 403 screen when the API rejects an admin claim', async () => {
    window.history.replaceState(null, '', '/admin')
    mockApi({ overviewStatus: 403 })
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'This page is for kastu admins' })).toBeInTheDocument()
  })

  it('asks signed-out visitors to sign in', async () => {
    localStorage.clear()
    window.history.replaceState(null, '', '/admin')
    mockApi()
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Sign in to view the admin dashboard' })).toBeInTheDocument()
  })

  it('refetches when the range changes and on refresh', async () => {
    window.history.replaceState(null, '', '/admin')
    const fetchMock = mockApi()
    render(<App />)
    await screen.findByTestId('kpi-users')

    fireEvent.click(screen.getByRole('radio', { name: '30 days' }))
    await waitFor(() => expect(overviewCalls(fetchMock).at(-1)).toContain('days=30'))
    expect(screen.getByRole('radio', { name: '30 days' })).toHaveAttribute('aria-checked', 'true')
    await waitFor(() => expect(screen.getByTestId('kpi-users')).toHaveTextContent('+9 new in 30 days'))

    const before = overviewCalls(fetchMock).length
    fireEvent.click(screen.getByRole('button', { name: 'Refresh now' }))
    await waitFor(() => expect(overviewCalls(fetchMock).length).toBe(before + 1))
  })

  it('auto-refreshes every 60s but not while the tab is hidden', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    window.history.replaceState(null, '', '/admin')
    const fetchMock = mockApi()
    render(<App />)
    await screen.findByTestId('kpi-users')
    const base = overviewCalls(fetchMock).length

    await act(() => vi.advanceTimersByTimeAsync(60_000))
    await waitFor(() => expect(overviewCalls(fetchMock).length).toBe(base + 1))

    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(overviewCalls(fetchMock).length).toBe(base + 1)
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await waitFor(() => expect(overviewCalls(fetchMock).length).toBe(base + 2))
  })

  it('treats a fresh install with all zeros as an intentional empty state', async () => {
    window.history.replaceState(null, '', '/admin')
    mockApi({ empty: true })
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'All quiet in the forest' })).toBeInTheDocument()
    expect(screen.getByTestId('kpi-cost')).toHaveTextContent('$0.00')
    expect(screen.getByText(/No Groq calls yet/)).toBeInTheDocument()
    expect(screen.getByText(/No turns since the server started/)).toBeInTheDocument()
    expect(screen.getByText(/No rate-limit headers seen on this key yet/)).toBeInTheDocument()
  })

  it('keeps the last numbers and offers a retry when a refresh fails', async () => {
    window.history.replaceState(null, '', '/admin')
    const fetchMock = mockApi()
    render(<App />)
    await screen.findByTestId('kpi-users')
    fetchMock.mockImplementation(async () => jsonResponse({ detail: 'boom' }, 500))
    fireEvent.click(screen.getByRole('button', { name: 'Refresh now' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/showing the last numbers/)
    expect(screen.getByTestId('kpi-users')).toHaveTextContent('128')
  })
})

describe('admin formatters', () => {
  it('formats money with enough precision for tiny costs', () => {
    expect(formatUsd(0)).toBe('$0.00')
    expect(formatUsd(0.0004)).toBe('$0.0004')
    expect(formatUsd(0.00042)).toBe('$0.00042')
    expect(formatUsd(0.0123)).toBe('$0.012')
    expect(formatUsd(0.5)).toBe('$0.50')
    expect(formatUsd(12.345)).toBe('$12.35')
    expect(formatUsd(1234)).toBe('$1,234')
  })

  it('formats tokens, durations and latency', () => {
    expect(formatCompact(950)).toBe('950')
    expect(formatCompact(1200)).toBe('1.2k')
    expect(formatCompact(1_052_880)).toBe('1.05M')
    expect(formatDuration(38)).toBe('38s')
    expect(formatDuration(252)).toBe('4m 12s')
    expect(formatDuration(3780)).toBe('1h 03m')
    expect(formatMs(420)).toBe('420 ms')
    expect(formatMs(1650)).toBe('1.65 s')
    expect(formatCountdown(new Date(1_000 + 42_000).toISOString(), 1_000)).toBe('42s')
    expect(formatCountdown(new Date(0).toISOString(), 1_000)).toBe('now')
    expect(niceTicks(37)).toEqual([0, 20, 40])
  })
})
