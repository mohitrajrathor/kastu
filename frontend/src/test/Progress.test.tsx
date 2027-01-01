import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import ProgressPage from '../pages/ProgressPage'
import type { Progress } from '../types/learning'
import { makeProfile, mockFetch, renderWithShell } from './learnHelpers'
import { jsonResponse } from './mocks'

const PROGRESS: Progress = {
  streak: { current: 5, longest: 12, lastDate: '2027-01-01' },
  totals: { practiceSessions: 7, voiceSessions: 9, minutesSpoken: 41.6, wordsSpoken: 3120, articlesRead: 6, reviews: 88 },
  errors: { per100Words: 4.2, byType: { verb_tense: 6, article: 3 } },
  trend: [
    { date: '2026-12-30', wordsSpoken: 300, errorsPer100: 6, practiceDone: 1 },
    { date: '2026-12-31', wordsSpoken: 420, errorsPer100: 5, practiceDone: 1 },
    { date: '2027-01-01', wordsSpoken: 380, errorsPer100: 3.5, practiceDone: 0 },
  ],
  vocab: { learning: 14, mastered: 5, due: 3 },
  quiz: { accuracy: 0.82 },
  reading: { latestWpm: 190, history: [{ date: '2026-12-20', wpm: 160 }, { date: '2027-01-01', wpm: 190 }] },
  writing: { avgScore: 68 },
  level: { current: 3, onboarding: 2 },
  games: { wordSprintBest: 212, phraseMatchBest: null },
}

describe('ProgressPage', () => {
  beforeEach(() => localStorage.setItem('kastu_token', 'tok'))
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
    window.history.replaceState(null, '', '/')
  })

  it('renders streak, totals, the trend chart and error types', async () => {
    const { calls } = mockFetch({ 'GET /api/progress': PROGRESS })
    const { container } = renderWithShell(<ProgressPage params={{}} />)
    expect(await screen.findByText('5-day streak')).toBeInTheDocument()
    expect(calls[0].search).toBe('?days=30')
    expect(screen.getByText('3,120')).toBeInTheDocument()
    expect(screen.getByText('82%')).toBeInTheDocument()
    expect(screen.getByText('verb tense')).toBeInTheDocument()
    const chart = screen.getByRole('img', { name: /Mistakes per 100 words, by day. Latest 3.5/ })
    expect(chart.tagName.toLowerCase()).toBe('svg')
    expect(container.querySelectorAll('svg circle').length).toBeGreaterThanOrEqual(3)
    // table alternative for screen readers
    expect(screen.getByRole('table', { name: 'Mistakes per 100 words, by day' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Retake the check-in' })).toHaveAttribute('href', '/onboarding')
  })

  it('shows an error state with retry', async () => {
    const { fn } = mockFetch({ 'GET /api/progress': jsonResponse({ detail: 'boom' }, 500) })
    renderWithShell(<ProgressPage params={{}} />)
    const alert = await screen.findByRole('alert')
    fireEvent.click(within(alert).getByRole('button', { name: /Try again/ }))
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(2))
  })

  it('generates, copies and revokes the MCP share link', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const { calls } = mockFetch({
      'GET /api/progress': PROGRESS,
      'POST /api/me/mcp-token': { token: 'abc', url: 'https://api.example/mcp/abc' },
      'DELETE /api/me/mcp-token': new Response(null, { status: 204 }),
    })
    const { shell } = renderWithShell(<ProgressPage params={{}} />, { profile: makeProfile() })
    expect(screen.getByText('Connect your progress to Claude or ChatGPT.')).toBeInTheDocument()
    expect(screen.getByText('Anyone with this link can read your progress. Revoke it any time.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Generate link' }))
    const input = await screen.findByLabelText(/Your private link/)
    expect(input).toHaveValue('https://api.example/mcp/abc')
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument()
    expect(writeText).toHaveBeenCalledWith('https://api.example/mcp/abc')

    fireEvent.click(screen.getByRole('button', { name: 'Revoke link' }))
    expect(await screen.findByText(/Link revoked/)).toBeInTheDocument()
    expect(screen.queryByLabelText(/Your private link/)).toBeNull()
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/api/me/mcp-token')).toBe(true)
    expect(shell.refreshProfile).toHaveBeenCalledTimes(2)
  })

  it('tells the learner when a link is already active', () => {
    mockFetch({ 'GET /api/progress': PROGRESS })
    renderWithShell(<ProgressPage params={{}} />, { profile: makeProfile({ mcp: { enabled: true, last4: 'x9Qz' } }) })
    expect(screen.getByText('…x9Qz')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Replace link' })).toBeInTheDocument()
  })
})
