import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import GamesPage from '../pages/GamesPage'
import WordSprintPage from '../pages/WordSprintPage'
import PhraseMatchPage from '../pages/PhraseMatchPage'
import LeaderboardPage from '../pages/LeaderboardPage'
import { WordSprintGame } from '../components/games/WordSprintGame'
import { mockFetch, renderWithShell } from './learnHelpers'
import { jsonResponse } from './mocks'

const ROUND = {
  roundId: 'r-1',
  durationSec: 60,
  questions: [
    { id: 'q1', word: 'frugal', options: ['wasteful', 'careful with money', 'angry', 'tall'] },
    { id: 'q2', word: 'candid', options: ['honest and direct', 'sweet', 'hidden', 'slow'] },
  ],
}
const RESULT = { score: 27, correct: 2, total: 20, personalBest: 27, rank: 4, isPersonalBest: true }
const BOARD = {
  period: '2027-W01',
  entries: [
    { rank: 1, displayName: 'Ravi', score: 120, isYou: false },
    { rank: 2, displayName: 'Meera', score: 98, isYou: false },
    { rank: 3, displayName: 'Asha', score: 80, isYou: true },
  ],
  you: { rank: 3, score: 80 },
}

beforeEach(() => localStorage.setItem('kastu_token', 'tok'))
afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

describe('Word Sprint', () => {
  it('starts on click, answers with number keys and submits when every word is answered', async () => {
    const { calls } = mockFetch({
      'GET /api/games/word-sprint/round': ROUND,
      'POST /api/games/word-sprint/r-1': RESULT,
    })
    renderWithShell(<WordSprintPage params={{}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))

    expect(await screen.findByRole('heading', { name: 'frugal' })).toBeInTheDocument()
    expect(screen.getByText('Word 1 of 2')).toBeInTheDocument()
    await act(async () => {})
    fireEvent.keyDown(window, { key: '2' })
    expect(screen.getByRole('button', { name: /careful with money/ })).toHaveAttribute('aria-pressed', 'true')

    expect(await screen.findByRole('heading', { name: 'candid' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /honest and direct/ }))

    expect(await screen.findByText('Rank #4')).toBeInTheDocument()
    expect(screen.getByTestId('game-score')).toHaveTextContent('27')
    expect(screen.getByText('New personal best')).toBeInTheDocument()
    const post = calls.find((c) => c.method === 'POST')!
    const answers = (post.body as { answers: { id: string; choice: number; ms: number }[] }).answers
    expect(answers.map((a) => [a.id, a.choice])).toEqual([
      ['q1', 1],
      ['q2', 0],
    ])
    expect(answers.every((a) => typeof a.ms === 'number')).toBe(true)
    expect(screen.getByRole('button', { name: /Play again/ })).toBeInTheDocument()
  })

  it('submits what was answered when the minute runs out', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const { calls } = mockFetch({
        'GET /api/games/word-sprint/round': ROUND,
        'POST /api/games/word-sprint/r-1': { ...RESULT, correct: 0, score: 0, isPersonalBest: false, rank: null },
      })
      const onFinished = vi.fn()
      renderWithShell(<WordSprintGame compact onFinished={onFinished} />)
      fireEvent.click(screen.getByRole('button', { name: 'Start' }))
      await screen.findByRole('heading', { name: 'frugal' })
      await vi.advanceTimersByTimeAsync(61_000)
      await waitFor(() => expect(onFinished).toHaveBeenCalledTimes(1))
      expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ answers: [] })
      // the practice flow hides "Play again"
      expect(screen.queryByRole('button', { name: /Play again/ })).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('explains an expired round (410) and lets you start again', async () => {
    mockFetch({
      'GET /api/games/word-sprint/round': { ...ROUND, questions: ROUND.questions.slice(0, 1) },
      'POST /api/games/word-sprint/r-1': () => jsonResponse({ detail: 'Round expired' }, 410),
    })
    renderWithShell(<WordSprintGame showPlayAgain />)
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    await screen.findByRole('heading', { name: 'frugal' })
    await act(async () => {})
    fireEvent.keyDown(window, { key: '1' })
    expect(await screen.findByText(/ran out of time before it reached us/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Start a new round/ }))
    expect(await screen.findByRole('heading', { name: 'frugal' })).toBeInTheDocument()
  })
})

describe('Phrase Match', () => {
  it('pairs situations with phrases, allows undo, and submits the matches', async () => {
    const { calls } = mockFetch({
      'GET /api/games/phrase-match/round': {
        roundId: 'pm-1',
        durationSec: 90,
        situations: [
          { id: 's1', text: 'when you meet someone for the first time' },
          { id: 's2', text: 'when you disagree politely' },
        ],
        phrases: [
          { id: 'p1', text: 'I see it a little differently.' },
          { id: 'p2', text: 'Nice to meet you.' },
        ],
      },
      'POST /api/games/phrase-match/pm-1': { ...RESULT, score: 55, rank: 2 },
    })
    renderWithShell(<PhraseMatchPage params={{}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))

    const first = await screen.findByRole('button', { name: 'when you meet someone for the first time' })
    fireEvent.click(first)
    fireEvent.click(screen.getByRole('button', { name: /I see it a little differently/ }))
    expect(screen.getByText('1 of 2 paired')).toBeInTheDocument()

    // wrong pair: undo it and pick again
    fireEvent.click(screen.getByRole('button', { name: 'Unpair: when you meet someone for the first time' }))
    expect(screen.getByText('0 of 2 paired')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Nice to meet you/ }))
    fireEvent.click(screen.getByRole('button', { name: 'when you disagree politely' }))
    fireEvent.click(screen.getByRole('button', { name: /I see it a little differently/ }))

    expect(await screen.findByText('Rank #2')).toBeInTheDocument()
    const post = calls.find((c) => c.method === 'POST')!
    expect((post.body as { matches: Record<string, string> }).matches).toEqual({ s1: 'p2', s2: 'p1' })
    expect(typeof (post.body as { ms: number }).ms).toBe('number')
  })
})

describe('Games hub and leaderboard', () => {
  it('shows each game with your best score and a top-3 preview', async () => {
    mockFetch({ 'GET /api/leaderboard': BOARD })
    renderWithShell(<GamesPage params={{}} />)
    await waitFor(() => expect(screen.getByTestId('best-word-sprint')).toHaveTextContent('Your best: 80'))
    expect(screen.getByTestId('best-phrase-match')).toHaveTextContent('Your best: 80')
    expect(screen.getByRole('link', { name: /Play Word Sprint/ })).toHaveAttribute('href', '/games/word-sprint')
    expect(screen.getAllByText('Ravi')).toHaveLength(2)
  })

  it('switches game and period tabs and highlights your row', async () => {
    const { calls } = mockFetch({ 'GET /api/leaderboard': BOARD })
    renderWithShell(<LeaderboardPage params={{}} />)
    const table = await screen.findByRole('table')
    const mine = within(table).getByText('Asha').closest('tr')!
    expect(mine).toHaveAttribute('aria-current', 'true')
    expect(calls[0].search).toBe('?game=word-sprint&period=week')

    fireEvent.click(screen.getByRole('radio', { name: 'Phrase Match' }))
    await waitFor(() => expect(calls.at(-1)!.search).toBe('?game=phrase-match&period=week'))
    fireEvent.click(screen.getByRole('radio', { name: 'All time' }))
    await waitFor(() => expect(calls.at(-1)!.search).toBe('?game=phrase-match&period=all'))
  })

  it('adds your own row when you are outside the listed entries, and shows an empty state', async () => {
    const { fn } = mockFetch({
      'GET /api/leaderboard': { period: 'all', entries: BOARD.entries.map((e) => ({ ...e, isYou: false })), you: { rank: 57, score: 12 } },
    })
    renderWithShell(<LeaderboardPage params={{}} />)
    const table = await screen.findByRole('table')
    expect(within(table).getByText('57').closest('tr')).toHaveAttribute('aria-current', 'true')

    fn.mockImplementation(async () => jsonResponse({ period: 'day', entries: [], you: null }))
    fireEvent.click(screen.getByRole('radio', { name: 'Today' }))
    expect(await screen.findByRole('heading', { name: 'No scores yet' })).toBeInTheDocument()
  })
})
