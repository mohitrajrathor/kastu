import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import App from '../App'
import { MockWebSocket } from './mocks'
import { makeProfile, mockFetch } from './learnHelpers'

const LEARNER = { userId: 'u-1', email: 'asha.k@example.com', role: 'user' }
const ADMIN = { userId: 'u-a', email: 'admin@kastu.ai', role: 'admin' }
const TOPICS = [{ id: 'daily-life', title: 'Daily Life & Routines', description: 'Your day.', difficulty: 'Beginner', promptContext: '' }]

function api(me: object = LEARNER) {
  return mockFetch({
    'GET /api/auth/me': me,
    'GET /api/me/profile': makeProfile({ streak: { current: 6, longest: 9, lastDate: '2027-01-01' } }),
    'GET /api/topics': TOPICS,
  })
}

describe('signed-in app shell', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('kastu_token', 'tok')
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    window.history.replaceState(null, '', '/')
  })

  it('shows the main nav, the streak and a More menu with the secondary pages', async () => {
    window.history.replaceState(null, '', '/review')
    api()
    render(<App />)
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    for (const name of ['Today', 'Practice', 'Review', 'Games', 'Progress']) {
      expect(within(nav).getByRole('link', { name })).toBeInTheDocument()
    }
    expect(within(nav).getByRole('link', { name: 'Review' })).toHaveAttribute('aria-current', 'page')
    expect(await screen.findByTitle('6-day streak')).toBeInTheDocument()

    const more = within(nav).getByRole('button', { name: /More/ })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(more)
    for (const name of ['Scenarios', 'Lessons', 'Free talk', 'Community', 'Settings']) {
      expect(within(nav).getByRole('link', { name })).toBeInTheDocument()
    }
    expect(within(nav).queryByRole('link', { name: 'Admin dashboard' })).toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(within(nav).queryByRole('link', { name: 'Scenarios' })).toBeNull()
  })

  it('lists Admin in the More menu for admins', async () => {
    api(ADMIN)
    render(<App />)
    const nav = await screen.findByRole('navigation', { name: 'Main' })
    fireEvent.click(within(nav).getByRole('button', { name: /More/ }))
    expect(within(nav).getByRole('link', { name: 'Admin dashboard' })).toHaveAttribute('href', '/admin')
  })

  it('has a mobile tab bar whose More sheet links to every other page', async () => {
    api()
    render(<App />)
    const tabs = await screen.findByRole('navigation', { name: 'Tabs' })
    expect(within(tabs).getAllByRole('link')).toHaveLength(4)
    fireEvent.click(within(tabs).getByRole('button', { name: 'More' }))
    const sheet = screen.getByRole('dialog', { name: 'More pages' })
    fireEvent.click(within(sheet).getByRole('link', { name: 'Free talk' }))
    expect(window.location.pathname).toBe('/talk')
    expect(screen.queryByRole('dialog', { name: 'More pages' })).toBeNull()
    expect(await screen.findByText('What shall we talk about?')).toBeInTheDocument()
  })

  it('navigates client-side from the nav and renders a friendly 404 for unknown paths', async () => {
    window.history.replaceState(null, '', '/no-such-page')
    api()
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'This path leads nowhere' })).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: 'Main' })
    fireEvent.click(within(nav).getByRole('link', { name: 'Today' }))
    expect(window.location.pathname).toBe('/')
  })

  it('free talk opens the voice session full screen and hides the tab bar', async () => {
    window.history.replaceState(null, '', '/talk')
    vi.stubGlobal('WebSocket', MockWebSocket)
    api()
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: /Daily Life & Routines/ }))
    expect(await screen.findByRole('heading', { name: 'Daily Life & Routines' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Tabs' })).toBeNull()
    expect(MockWebSocket.latest().url).toContain('/ws/u-1')
    // leaving /talk ends the session; coming back shows the picker again
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Today' }))
    expect(await screen.findByRole('navigation', { name: 'Tabs' })).toBeInTheDocument()
  })

  it('signs out back to the landing page', async () => {
    window.history.replaceState(null, '', '/review')
    api()
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: /Sign Out/ }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Speak English with confidence.' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/')
    expect(localStorage.getItem('kastu_token')).toBeNull()
  })
})
