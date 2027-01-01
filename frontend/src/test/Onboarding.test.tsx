import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import OnboardingPage from '../pages/OnboardingPage'
import { mockFetch, renderWithShell } from './learnHelpers'
import { jsonResponse, MockWebSocket } from './mocks'

const q = (index: number) => ({
  id: `q${index}`,
  word: `word${index}`,
  prompt: 'What does it mean?',
  options: ['first meaning', 'second meaning', 'third meaning', 'fourth meaning'],
  difficulty: 2,
  index: index - 1, // the API counts from 0
  total: 2,
  timeLimitSec: 20,
})

const READING = {
  articleId: 'upi',
  title: 'How UPI changed the way India pays',
  body: 'Para one about payments.\n\nPara two about phones.',
  wordCount: 120,
}

const RESULT = { level: 3, vocabLevel: 3, readingWpm: 180, writingScore: 70, speakingScore: null, summary: 'A solid start.' }

function routes() {
  let answered = 0
  return mockFetch({
    'POST /api/onboarding/start': { attemptId: 'att-1', question: q(1) },
    'POST /api/onboarding/att-1/vocab': () => {
      answered += 1
      return answered === 1
        ? { correct: true, correctIndex: 1, next: q(2) }
        : { correct: false, correctIndex: 0, next: null, vocabLevel: 3, reading: READING }
    },
    'POST /api/onboarding/att-1/reading': (body) =>
      String((body as { summary: string }).summary).split(/\s+/).length < 10
        ? jsonResponse({ detail: 'Too short' }, 422)
        : { wpm: 182.4, writing: { score: 71, feedback: 'Clear and short.', strengths: [], improvements: [] } },
    'POST /api/onboarding/att-1/finish': RESULT,
  })
}

describe('OnboardingPage', () => {
  beforeEach(() => {
    localStorage.setItem('kastu_token', 'tok')
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    localStorage.clear()
    window.history.replaceState(null, '', '/')
  })

  it('runs vocab (answer + timeout), reading summary, skip speaking and shows the level', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { calls } = routes()
    const { shell } = renderWithShell(<OnboardingPage params={{}} />)

    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    expect(await screen.findByText('word1')).toBeInTheDocument()
    expect(screen.getByText('Question 1 of 2')).toBeInTheDocument()

    // keyboard answer: "2" picks the second option
    await act(() => vi.advanceTimersByTimeAsync(50))
    fireEvent.keyDown(window, { key: '2' })
    expect(await screen.findByText('Right.')).toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(800))
    expect(await screen.findByText('word2')).toBeInTheDocument()

    // let the 20 s run out: the answer is sent as null
    await act(() => vi.advanceTimersByTimeAsync(20_500))
    await waitFor(() => expect(calls.filter((c) => c.path.endsWith('/vocab'))).toHaveLength(2))
    const vocab = calls.filter((c) => c.path.endsWith('/vocab'))
    expect(vocab[0].body).toMatchObject({ questionId: 'q1', choice: 1 })
    expect(vocab[1].body).toMatchObject({ questionId: 'q2', choice: null })
    await act(() => vi.advanceTimersByTimeAsync(800))

    expect(await screen.findByRole('heading', { name: READING.title })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'I’ve finished reading' }))
    const box = screen.getByLabelText('Sum it up in a few sentences')
    fireEvent.change(box, { target: { value: 'too short' } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit summary' }))
    expect(screen.getByRole('alert')).toHaveTextContent('at least 10 words')

    fireEvent.change(box, { target: { value: 'UPI lets people pay each other instantly from a phone, and it is now used everywhere.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit summary' }))
    expect(await screen.findByText('182 wpm')).toBeInTheDocument()
    expect(calls.find((c) => c.path.endsWith('/reading'))?.body).toMatchObject({ summary: expect.stringContaining('UPI') })

    fireEvent.click(screen.getByRole('button', { name: 'Continue to speaking' }))
    fireEvent.click(screen.getByRole('button', { name: /Skip this step/ }))

    expect(await screen.findByRole('heading', { name: /Level 3 · Intermediate/ })).toBeInTheDocument()
    expect(screen.getByText('Skipped')).toBeInTheDocument()
    expect(calls.find((c) => c.path.endsWith('/finish'))?.body).toEqual({ skipSpeaking: true })
    expect(shell.refreshProfile).toHaveBeenCalled()
  })

  it('opens the assessment voice session full screen with the attempt id', async () => {
    vi.stubGlobal('WebSocket', MockWebSocket)
    MockWebSocket.instances = []
    mockFetch({
      'POST /api/onboarding/start': { attemptId: 'att-1', question: q(1) },
      'POST /api/onboarding/att-1/vocab': { correct: true, correctIndex: 0, next: null, vocabLevel: 2 },
    })
    const { shell } = renderWithShell(<OnboardingPage params={{}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    fireEvent.click(await screen.findByRole('radio', { name: /first meaning/ }))
    // no reading returned: goes straight to the speaking step
    fireEvent.click(await screen.findByRole('button', { name: /Start the speaking check/ }, { timeout: 2000 }))
    expect(await screen.findByRole('heading', { name: 'Speaking check' })).toBeInTheDocument()
    expect(shell.enterImmersive).toHaveBeenCalled()
    const ws = MockWebSocket.latest()
    act(() => ws.open())
    expect(ws.jsonSent()[0]).toMatchObject({ type: 'session_start', mode: 'assessment', attemptId: 'att-1' })
  })

  it('shows an error with retry when the check-in cannot start', async () => {
    mockFetch({ 'POST /api/onboarding/start': jsonResponse({ detail: 'Down for a moment' }, 500) })
    renderWithShell(<OnboardingPage params={{}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Down for a moment')
  })
})
