import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import CommunityPage from '../pages/CommunityPage'
import { mockFetch, renderWithShell } from './learnHelpers'
import { jsonResponse } from './mocks'

describe('CommunityPage', () => {
  beforeEach(() => localStorage.setItem('kastu_token', 'tok'))
  afterEach(() => {
    localStorage.clear()
    vi.unstubAllGlobals()
    window.history.replaceState(null, '', '/')
  })

  it('renders the weekly challenge, the feed and the leaderboard snapshot', async () => {
    const soon = new Date(Date.now() + 3 * 86_400_000 - 60_000).toISOString()
    const { calls } = mockFetch({
      'GET /api/community/challenge': {
        id: 'practice-5',
        title: 'Finish 5 practice sessions',
        description: 'Five articles, start to finish, before Sunday night.',
        goal: 5,
        progress: 2,
        endsAt: soon,
        participants: 41,
      },
      'GET /api/community/feed': [
        { displayName: 'Meera', kind: 'streak', text: 'reached a 7-day streak', at: new Date(Date.now() - 5 * 60_000).toISOString() },
      ],
      'GET /api/leaderboard': { period: 'week', entries: [{ rank: 1, displayName: 'Ravi', score: 140, isYou: false }], you: null },
    })
    renderWithShell(<CommunityPage params={{}} />)

    expect(await screen.findByRole('heading', { name: 'Finish 5 practice sessions' })).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Challenge progress' })).toHaveAttribute('aria-valuenow', '2')
    expect(screen.getByText('2 of 5')).toBeInTheDocument()
    expect(screen.getByText('Ends in 3 days')).toBeInTheDocument()
    expect(screen.getByText('41 learners taking part')).toBeInTheDocument()
    expect(await screen.findByText('reached a 7-day streak')).toBeInTheDocument()
    expect(screen.getByText('5 min ago')).toBeInTheDocument()
    expect(await screen.findByText('Ravi')).toBeInTheDocument()
    expect(calls.find((c) => c.path === '/api/leaderboard')!.search).toBe('?game=word-sprint&period=week')
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings')
  })

  it('shows an empty feed and retries a failed challenge', async () => {
    let fail = true
    mockFetch({
      'GET /api/community/challenge': () =>
        fail
          ? jsonResponse({ detail: 'down' }, 500)
          : { id: 'c', title: 'Review 50 cards', description: 'd', goal: 50, progress: 50, endsAt: new Date().toISOString(), participants: 1 },
      'GET /api/community/feed': [],
      'GET /api/leaderboard': { period: 'week', entries: [], you: null },
    })
    renderWithShell(<CommunityPage params={{}} />)
    expect(await screen.findByText(/It’s quiet here/)).toBeInTheDocument()
    fail = false
    fireEvent.click(await screen.findByRole('button', { name: /Try again/ }))
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Review 50 cards' })).toBeInTheDocument())
    expect(screen.getByText('1 learner taking part')).toBeInTheDocument()
  })
})
