import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { render } from '@testing-library/react'
import App from '../App'
import { makeOverview } from './adminFixture'
import { mockFetch } from './learnHelpers'

const ADMIN = { userId: 'u-admin', email: 'admin@kastu.ai', role: 'admin' }

const LEARNING = {
  users: { total: 40, byPlan: { free: 31, pro: 9 }, onboarded: 28 },
  practice: { started7d: 20, completed7d: 12, stepDone: { vocab: 20, phrases: 19, read: 18, comprehension: 17, summary: 15, voice: 13, quiz: 12, game: 6 } },
  games: { rounds7d: 55 },
  content: { articles: 24, lessons: 12, words: 300, scenarios: 10 },
}

const DIFFICULTY = [
  { itemId: 'egoist', kind: 'vocab', title: 'egoist', tag: 4, attempts: 40, accuracy: 0.95, avgMs: 3200, suggested: 3, override: null },
  { itemId: 'upi-q1', kind: 'comprehension', title: 'UPI question 1', tag: 2, attempts: 30, accuracy: 0.8, avgMs: 5100, suggested: 2, override: null },
]

const USERS = [
  { userId: 'u-9', email: 'meera@example.com', displayName: 'Meera', plan: 'free', proUntil: null, level: 3, role: 'user', lastLoginAt: '2027-01-01T04:00:00Z' },
]

function setup() {
  return mockFetch({
    'GET /api/auth/me': ADMIN,
    'GET /api/admin/overview': makeOverview(14),
    'GET /api/admin/learning': LEARNING,
    'GET /api/admin/difficulty': DIFFICULTY,
    'PUT /api/admin/difficulty/egoist': { ok: true },
    'GET /api/admin/users': USERS,
    'PATCH /api/admin/users/u-9/plan': { ok: true },
  })
}

describe('admin learning tab', () => {
  beforeEach(() => {
    localStorage.setItem('kastu_token', 'tok')
    window.history.replaceState(null, '', '/admin')
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
    window.history.replaceState(null, '', '/')
  })

  it('shows the funnel, applies a suggested difficulty and saves a plan', async () => {
    const { calls } = setup()
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Usage & health' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: 'Learning' }))

    expect(await screen.findByRole('heading', { name: 'Learning funnel' })).toBeInTheDocument()
    expect(await screen.findByText('12 / 20')).toBeInTheDocument()
    const funnel = screen.getByRole('list', { name: 'Practice steps completed' })
    const items = within(funnel).getAllByRole('listitem')
    expect(items).toHaveLength(8)
    expect(items[0]).toHaveTextContent('Vocabulary')
    expect(items[7]).toHaveTextContent('Game')

    // difficulty: the egoist row disagrees with its tag
    const apply = await screen.findByRole('button', { name: 'Apply difficulty 3 to egoist' })
    expect(apply.closest('tr')).toHaveAttribute('data-differs', 'true')
    fireEvent.click(apply)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Apply difficulty 3 to egoist' })).toHaveTextContent('Applied'))
    expect(calls.find((c) => c.method === 'PUT')).toMatchObject({ path: '/api/admin/difficulty/egoist', body: { difficulty: 3 } })
    expect(calls.find((c) => c.path === '/api/admin/difficulty')?.search).toBe('?minAttempts=20')

    // plan editor
    fireEvent.change(await screen.findByLabelText('Plan for Meera'), { target: { value: 'pro' } })
    fireEvent.change(screen.getByLabelText('Pro until for Meera'), { target: { value: '2027-02-01' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save plan for Meera' }))
    expect(await screen.findByText('Saved')).toBeInTheDocument()
    expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({
      path: '/api/admin/users/u-9/plan',
      body: { plan: 'pro', proUntil: '2027-02-01T23:59:59+05:30' },
    })

    // search
    fireEvent.change(screen.getByLabelText('Search learners'), { target: { value: 'meera' } })
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))
    await waitFor(() => expect(calls.some((c) => c.path === '/api/admin/users' && c.search === '?query=meera')).toBe(true))
  })
})
