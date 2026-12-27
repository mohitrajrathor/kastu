import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { MockWebSocket, jsonResponse } from './mocks'

const TOPICS = [
  {
    id: 'daily-life',
    title: 'Daily Life & Routines',
    description: 'Talk about your day.',
    difficulty: 'Beginner',
    promptContext: '',
  },
]

describe('App landing and auth', () => {
  beforeEach(() => {
    localStorage.clear()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('renders the landing hero with demo, sign-in and create-account actions', () => {
    render(<App />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Speak English with confidence.')
    expect(screen.getByRole('button', { name: 'Start a live demo session' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /Start live demo/ }).length).toBe(2)
    expect(screen.getAllByRole('button', { name: 'Sign in' }).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('button', { name: 'Create account' }).length).toBeGreaterThan(0)
    expect(screen.getByText('How it works')).toBeInTheDocument()
    expect(screen.getByText('Pick a topic')).toBeInTheDocument()
  })

  it('falls back to the SVG mascot when the mascot image is missing', () => {
    const { container } = render(<App />)
    const img = container.querySelector<HTMLImageElement>('img[src="/assets/mascot/kasturi-idle.png"]')
    expect(img).not.toBeNull()
    fireEvent.error(img!)
    expect(screen.getByRole('img', { name: /thrush mascot/ })).toBeInTheDocument()
    expect(container.querySelector('img[src="/assets/mascot/kasturi-idle.png"]')).toBeNull()
  })

  it('opens the lazy auth modal and toggles between sign in and registration', async () => {
    render(<App />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Sign in' })[0])
    expect(await screen.findByText('Welcome back')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('name@example.com')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }))
    expect(screen.getByText('Start your journey')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create Account' })).toBeInTheDocument()
  })

  it('live demo logs in with one click and opens a voice session', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/auth/login')) return jsonResponse({ userId: 'u-dev', token: 'tok', expiresIn: 3600 })
      if (url.endsWith('/api/topics')) return jsonResponse(TOPICS)
      return jsonResponse({}, 404)
    })
    vi.stubGlobal('fetch', fetchMock)

    vi.stubGlobal('WebSocket', MockWebSocket)

    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Start a live demo session' }))

    expect(await screen.findByRole('heading', { name: 'Daily Life & Routines' })).toBeInTheDocument()
    expect(screen.queryByText('What shall we talk about?')).toBeNull()
    expect(localStorage.getItem('kastu_token')).toBe('tok')
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(String(init.body))).toEqual({ email: 'dev@kastu.ai', password: 'Password123!' })
  })

  it('shows a friendly message when the demo login fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ detail: 'nope' }, 401)))
    render(<App />)
    fireEvent.click(screen.getAllByRole('button', { name: /Start live demo/ })[0])
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/demo account isn’t available/))
  })
})
