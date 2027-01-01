import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import FeedPage from '../pages/FeedPage'
import { mockFetch, renderWithShell } from './learnHelpers'
import { makeCard, makeSession } from './practiceFixtures'

describe('FeedPage', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    window.history.replaceState(null, '', '/')
  })

  it('renders article cards and refetches when a topic chip is picked', async () => {
    localStorage.setItem('kastu_token', 'tok')
    const { calls } = mockFetch({
      'GET /api/feed': (_b: unknown, url: URL) =>
        url.searchParams.get('topic') === 'management'
          ? [makeCard('m1', { title: 'Running a good meeting' })]
          : [makeCard('a1', { title: 'How UPI changed payments', recommended: true, completed: true })],
    })
    renderWithShell(<FeedPage params={{}} />)

    expect(await screen.findByText('How UPI changed payments')).toBeInTheDocument()
    expect(screen.getByText('Recommended')).toBeInTheDocument()
    expect(screen.getByText('Done')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /Difficulty 3 of 5/ })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('radio', { name: 'Management' }))
    expect(await screen.findByText('Running a good meeting')).toBeInTheDocument()
    expect(calls.at(-1)?.search).toBe('?topic=management')
    expect(calls[0].search).toBe('')
  })

  it('starts a practice session from the card and opens it', async () => {
    localStorage.setItem('kastu_token', 'tok')
    const { calls } = mockFetch({
      'GET /api/feed': [makeCard('a1', { title: 'Tea stall economics' })],
      'POST /api/practice': makeSession(0, { id: 'p42' }),
    })
    renderWithShell(<FeedPage params={{}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Practice: Tea stall economics' }))
    await waitFor(() => expect(window.location.pathname).toBe('/practice/p42'))
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ articleId: 'a1' })
  })

  it('shows an error on the card when starting fails', async () => {
    localStorage.setItem('kastu_token', 'tok')
    mockFetch({
      'GET /api/feed': [makeCard('a1', { title: 'Tea stall economics' })],
      'POST /api/practice': () => new Response(JSON.stringify({ detail: 'Article not found' }), { status: 404 }),
    })
    renderWithShell(<FeedPage params={{}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Practice: Tea stall economics' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Article not found')
    expect(window.location.pathname).toBe('/')
  })
})
