import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import ReviewPage from '../pages/ReviewPage'
import { mockFetch, renderWithShell } from './learnHelpers'

const card = (key: string, front: string, back: string) => ({
  key,
  kind: 'vocab',
  front,
  back,
  hint: 'Think of the article on UPI.',
  itemId: key.split(':')[1],
  ease: 2.5,
  interval: 0,
  reps: 0,
  due: '2027-01-01',
  lapses: 0,
  addedAt: '2026-12-30',
})

const STATS = { due: 2, learning: 5, mastered: 1, total: 8 }

describe('ReviewPage', () => {
  beforeEach(() => localStorage.setItem('kastu_token', 'tok'))
  afterEach(() => {
    localStorage.clear()
    vi.unstubAllGlobals()
    window.history.replaceState(null, '', '/')
  })

  it('flips with Space, grades with key 3 and moves to the next card', async () => {
    const { calls } = mockFetch({
      'GET /api/review/due': { cards: [card('vocab:ubiquitous', 'ubiquitous', 'found everywhere'), card('vocab:frugal', 'frugal', 'careful with money')], stats: STATS },
      'POST /api/review/*': (body: unknown) => ({
        card: card('vocab:ubiquitous', 'ubiquitous', 'found everywhere'),
        stats: { ...STATS, due: 1, learning: 6 },
        echo: body,
      }),
    })
    renderWithShell(<ReviewPage params={{}} />)

    expect(await screen.findByText('Card 1 of 2')).toBeInTheDocument()
    expect(screen.getAllByText('ubiquitous').length).toBeGreaterThan(0)
    const good = screen.getByRole('button', { name: /Good/ })
    expect(good).toBeDisabled()

    await act(async () => {})
    fireEvent.keyDown(window, { code: 'Space', key: ' ' })
    expect(screen.getByRole('button', { name: 'Show the front of the card' })).toBeInTheDocument()
    expect(screen.getByText('found everywhere')).toBeInTheDocument()
    expect(good).toBeEnabled()

    await act(async () => {})
    fireEvent.keyDown(window, { key: '3' })
    expect(await screen.findByText('Card 2 of 2')).toBeInTheDocument()
    const post = calls.find((c) => c.method === 'POST')!
    expect(post.path).toBe('/api/review/vocab%3Aubiquitous')
    expect(post.body).toMatchObject({ grade: 'good' })
    expect(typeof (post.body as { elapsedMs: number }).elapsedMs).toBe('number')
    expect(screen.getByTestId('stat-due')).toHaveTextContent('1')
    expect(screen.getByTestId('stat-learning')).toHaveTextContent('6')
    // a new card starts face down
    expect(screen.getByRole('button', { name: 'Show the answer' })).toBeInTheDocument()
  })

  it('ignores grade keys before the card is flipped', async () => {
    const { calls } = mockFetch({
      'GET /api/review/due': { cards: [card('vocab:a', 'alpha', 'first')], stats: STATS },
    })
    renderWithShell(<ReviewPage params={{}} />)
    await screen.findByText('Card 1 of 1')
    await act(async () => {})
    fireEvent.keyDown(window, { key: '1' })
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0)
  })

  it('shows "All caught up" when nothing is due', async () => {
    mockFetch({ 'GET /api/review/due': { cards: [], stats: { due: 0, learning: 3, mastered: 2, total: 5 } } })
    renderWithShell(<ReviewPage params={{}} />)
    expect(await screen.findByRole('heading', { name: 'All caught up' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Practise an article' })).toHaveAttribute('href', '/feed')
  })

  it('offers a retry when the cards fail to load', async () => {
    const { fn } = mockFetch({ 'GET /api/review/due': () => new Response('{}', { status: 500 }) })
    renderWithShell(<ReviewPage params={{}} />)
    fireEvent.click(await screen.findByRole('button', { name: /Try again/ }))
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(2))
  })
})
