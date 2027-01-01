import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import TodayPage from '../pages/TodayPage'
import { makeProfile, mockFetch, renderWithShell } from './learnHelpers'
import { makeCard, makeSession } from './practiceFixtures'

const CHALLENGE = {
  id: 'c1',
  title: 'Finish 5 practice sessions',
  description: 'Five this week.',
  goal: 5,
  progress: 2,
  endsAt: '2027-01-03T18:30:00Z',
  participants: 12,
}
const fail = () => new Response(JSON.stringify({ detail: 'boom' }), { status: 500 })

describe('TodayPage', () => {
  beforeEach(() => localStorage.setItem('kastu_token', 'tok'))
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('asks new learners to take the level check first', async () => {
    mockFetch({
      'GET /api/practice/today': null,
      'GET /api/feed': [makeCard('a1', { recommended: true })],
      'GET /api/review/stats': { due: 0, learning: 0, mastered: 0, total: 0 },
      'GET /api/community/challenge': CHALLENGE,
    })
    renderWithShell(<TodayPage params={{}} />, { profile: makeProfile({ level: null, onboarded: false }) })
    expect(screen.getByRole('heading', { name: 'First, let’s find your level' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Start the check/ })).toHaveAttribute('href', '/onboarding')
    expect(await screen.findByRole('button', { name: 'Start today’s practice' })).toBeInTheDocument()
  })

  it('offers to continue an unfinished session and shows the widgets', async () => {
    mockFetch({
      'GET /api/practice/today': makeSession(2),
      'GET /api/feed': [makeCard('a1', { recommended: true, title: 'Meetings that end on time' })],
      'GET /api/review/stats': { due: 7, learning: 3, mastered: 1, total: 11 },
      'GET /api/community/challenge': CHALLENGE,
    })
    renderWithShell(<TodayPage params={{}} />)
    expect(screen.queryByText('First, let’s find your level')).toBeNull()
    expect(screen.getByText(/, Asha$/)).toBeInTheDocument()
    expect(screen.getByText('4-day streak')).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: /Continue/ })).toHaveAttribute('href', '/practice/p1')
    expect(screen.getByText('2 of 8 steps')).toBeInTheDocument()
    expect(await screen.findByText('7')).toBeInTheDocument()
    expect(screen.getByText('Finish 5 practice sessions')).toBeInTheDocument()
    expect(screen.getByText('2/5')).toBeInTheDocument()
    expect(screen.getByText('Meetings that end on time')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Free talk' })).toHaveAttribute('href', '/talk')
  })

  it('keeps working when some widgets fail to load', async () => {
    mockFetch({
      'GET /api/practice/today': fail,
      'GET /api/feed': [makeCard('a1', { title: 'Case study: a Pune startup' })],
      'GET /api/review/stats': fail,
      'GET /api/community/challenge': fail,
    })
    renderWithShell(<TodayPage params={{}} />)
    expect(await screen.findByText('Couldn’t load your cards.')).toBeInTheDocument()
    expect(await screen.findByText('Couldn’t load the challenge.')).toBeInTheDocument()
    // the feed still loads, and becomes today's suggestion
    expect((await screen.findAllByText('Case study: a Pune startup')).length).toBeGreaterThan(0)
  })
})
