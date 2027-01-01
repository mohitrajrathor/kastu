import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import ScenariosPage from '../pages/ScenariosPage'
import ScenarioPage from '../pages/ScenarioPage'
import { MockWebSocket } from './mocks'
import { makeProfile, mockFetch, renderWithShell } from './learnHelpers'

const SUMMARIES = [
  { id: 'interview-panel', title: 'Interview panel', context: 'professional', goal: 'Make your case', difficulty: 3, durationMinutes: 5, tags: ['interview'], locked: false },
  { id: 'college-fest', title: 'College fest', context: 'party', goal: 'Start small talk', difficulty: 2, durationMinutes: 4, tags: ['social'], locked: true },
]

const SCENARIO = {
  id: 'interview-panel',
  title: 'Interview panel',
  context: 'professional',
  persona: 'Ms. Rao, a calm senior interviewer',
  goal: 'Introduce yourself clearly',
  setup: 'You walk into the room and sit down.',
  successCriteria: ['Gave a structured self-introduction', 'Backed one claim with an example'],
  lessonIds: ['introductions'],
  difficulty: 3,
  durationMinutes: 5,
  tags: ['interview'],
}

describe('scenarios', () => {
  beforeEach(() => {
    localStorage.setItem('kastu_token', 'tok')
    MockWebSocket.instances = []
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
    window.history.replaceState(null, '', '/')
  })

  it('lists scenarios, filters by context and marks locked ones', async () => {
    mockFetch({ 'GET /api/scenarios': SUMMARIES })
    renderWithShell(<ScenariosPage params={{}} />)

    expect(await screen.findByText('Interview panel')).toBeInTheDocument()
    const fest = screen.getByRole('article', { name: 'College fest' })
    expect(within(fest).getByText('No voice time left today')).toBeInTheDocument()
    expect(within(fest).getByRole('link', { name: 'See Pro' })).toHaveAttribute('href', '/pro')

    fireEvent.click(screen.getByRole('radio', { name: 'Party' }))
    expect(screen.queryByText('Interview panel')).toBeNull()
    expect(screen.getByText('College fest')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('radio', { name: 'Exam' }))
    expect(screen.getByText('Nothing in this context yet')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('radio', { name: 'All' }))
    fireEvent.click(screen.getByRole('button', { name: 'Interview panel' }))
    expect(window.location.pathname).toBe('/scenarios/interview-panel')
  })

  it('shows a retry on error', async () => {
    const { fn } = mockFetch({ 'GET /api/scenarios': () => new Response('{}', { status: 500 }) })
    renderWithShell(<ScenariosPage params={{}} />)
    fireEvent.click(await screen.findByRole('button', { name: /Try again/ }))
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(2))
  })

  it('sets the scene, then starts a scenario-mode voice session', async () => {
    vi.stubGlobal('WebSocket', MockWebSocket)
    mockFetch({ 'GET /api/scenarios/interview-panel': SCENARIO })
    const { shell } = renderWithShell(<ScenarioPage params={{ id: 'interview-panel' }} />)

    expect(await screen.findByRole('heading', { name: 'Interview panel' })).toBeInTheDocument()
    expect(screen.getByText('Ms. Rao, a calm senior interviewer')).toBeInTheDocument()
    expect(screen.getByText('Backed one claim with an example')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'introductions' })).toHaveAttribute('href', '/lessons/introductions')

    fireEvent.click(screen.getByRole('button', { name: /Start the scene/ }))
    await waitFor(() => expect(MockWebSocket.instances.length).toBe(1))
    const ws = MockWebSocket.latest()
    act(() => ws.open())
    expect(ws.jsonSent()[0]).toMatchObject({ type: 'session_start', mode: 'scenario', scenarioId: 'interview-panel' })
    expect(shell.enterImmersive).toHaveBeenCalled()
    expect(screen.getByText('Ms. Rao, a calm senior interviewer')).toBeInTheDocument()

    // the server ends the session; closing the summary shows the recap
    act(() => ws.receive({ type: 'session_summary', durationSeconds: 95, turnCount: 4 }))
    fireEvent.click(await screen.findByRole('button', { name: 'Done' }))
    expect(await screen.findByRole('heading', { name: 'How did it go?' })).toBeInTheDocument()
    expect(screen.getByText(/1m 35s · 4 turns/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to scenarios' })).toHaveAttribute('href', '/scenarios')
  })

  it('locks the start button for a free learner with no voice time left', async () => {
    mockFetch({ 'GET /api/scenarios/interview-panel': SCENARIO })
    const profile = makeProfile({ limits: { freeVoiceSecondsPerDay: 180, voiceSecondsUsedToday: 180, voiceSecondsLeftToday: 0 } })
    renderWithShell(<ScenarioPage params={{ id: 'interview-panel' }} />, { profile })
    expect(await screen.findByRole('button', { name: /Start the scene/ })).toBeDisabled()
    expect(screen.getByText(/used today’s free voice time/)).toBeInTheDocument()
  })

  it('shows a friendly not-found for an unknown scenario', async () => {
    mockFetch({})
    renderWithShell(<ScenarioPage params={{ id: 'nope' }} />)
    expect(await screen.findByText('We couldn’t find that scenario')).toBeInTheDocument()
  })
})
