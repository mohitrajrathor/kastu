import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { VoiceSession, type VoiceSessionResult } from '../components/VoiceSession'
import type { User } from '../types'
import type { VoiceMode } from '../types/learning'
import { MockMediaRecorder, MockWebSocket } from './mocks'

const user: User = { userId: 'u-9', email: 'meera@example.com' }

function renderMode(
  mode: VoiceMode,
  extra: Partial<Parameters<typeof VoiceSession>[0]> = {},
) {
  const onComplete = vi.fn<(r: VoiceSessionResult) => void>()
  const onEndSession = vi.fn()
  const utils = render(
    <VoiceSession
      user={user}
      mode={mode}
      practiceId={mode === 'practice' ? 'p-1' : undefined}
      scenarioId={mode === 'scenario' ? 'interview-panel' : undefined}
      attemptId={mode === 'assessment' ? 'att-1' : undefined}
      title="How UPI changed the way India pays"
      targetWords={['ubiquitous', 'seamless', 'ledger']}
      onComplete={onComplete}
      onEndSession={onEndSession}
      closeLabel="Continue"
      {...extra}
    />,
  )
  const ws = MockWebSocket.latest()
  act(() => ws.open())
  return { ...utils, ws, onComplete, onEndSession }
}

function speak(ws: MockWebSocket, text: string, corrections: object[] = [], suggestions: object[] = []) {
  act(() => {
    ws.receive({ type: 'transcript', text, isPartial: false })
    ws.receive({ type: 'suggestion', corrections, suggestions })
  })
}

const GOED = { original: 'I goed', corrected: 'I went', error_type: 'verb_tense', explanation: 'Go is irregular.' }

describe('VoiceSession learning modes', () => {
  beforeEach(() => {
    MockWebSocket.instances = []
    vi.stubGlobal('WebSocket', MockWebSocket)
    vi.stubGlobal('MediaRecorder', MockMediaRecorder)
    localStorage.setItem('kastu_token', 'test-token')
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    localStorage.clear()
    window.history.replaceState(null, '', '/')
  })

  it('sends the mode and ids in session_start, and shows the title', () => {
    const { ws } = renderMode('practice')
    expect(ws.jsonSent()[0]).toMatchObject({ type: 'session_start', mode: 'practice', practiceId: 'p-1' })
    expect(ws.jsonSent()[0]).not.toHaveProperty('topic')
    expect(screen.getByRole('heading', { name: 'How UPI changed the way India pays' })).toBeInTheDocument()
    expect(screen.getByText('Article discussion')).toBeInTheDocument()
    expect(screen.getByText('kastu will start')).toBeInTheDocument()
  })

  it('sends scenario and assessment ids', () => {
    const a = renderMode('scenario')
    expect(a.ws.jsonSent()[0]).toMatchObject({ mode: 'scenario', scenarioId: 'interview-panel' })
    a.unmount()
    const b = renderMode('assessment')
    expect(b.ws.jsonSent()[0]).toMatchObject({ mode: 'assessment', attemptId: 'att-1' })
  })

  it('shows a countdown from session_timer that ticks locally', () => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    const { ws } = renderMode('practice')
    act(() => ws.receive({ type: 'session_timer', elapsedSec: 0, limitSec: 480 }))
    expect(screen.getByRole('timer')).toHaveAccessibleName('8:00 left of 8:00')
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(screen.getByRole('timer')).toHaveAccessibleName('7:55 left of 8:00')
    act(() => ws.receive({ type: 'session_timer', elapsedSec: 465, limitSec: 480 }))
    expect(screen.getByRole('timer')).toHaveAccessibleName('0:15 left of 8:00')
  })

  it('shows the session_ending banner and blocks new turns, with a Pro link for free_limit', async () => {
    const { ws } = renderMode('practice')
    act(() => ws.receive({ type: 'session_ending', reason: 'free_limit' }))
    expect(screen.getByText(/free voice time for today/)).toBeInTheDocument()
    const pro = screen.getByRole('link', { name: /See Pro/ })
    fireEvent.click(pro)
    expect(window.location.pathname).toBe('/pro')
  })

  it('does not reconnect after the server ends a timed session, and hands the result back', async () => {
    const { ws, onComplete, onEndSession } = renderMode('practice')
    act(() => {
      ws.receive({ type: 'vocab_used', word: 'Ubiquitous' })
      ws.receive({ type: 'session_ending', reason: 'time_up' })
      ws.receive({ type: 'session_summary', durationSeconds: 480, turnCount: 6 })
      ws.serverClose(1000)
    })
    expect(MockWebSocket.instances).toHaveLength(1)
    expect(await screen.findByText('Session Completed!')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    const sessionId = ws.jsonSent()[0].sessionId
    expect(onComplete).toHaveBeenCalledWith({
      sessionId,
      durationSeconds: 480,
      turnCount: 6,
      vocabUsed: ['ubiquitous'],
      selfCorrected: 0,
    })
    expect(onEndSession).toHaveBeenCalled()
  })

  it('ticks target words in the Today’s words strip on vocab_used', () => {
    const { ws } = renderMode('practice')
    const strip = screen.getByLabelText("Today's words")
    expect(within(strip).getByText('0/3')).toBeInTheDocument()
    expect(within(strip).getByLabelText('ubiquitous, not used yet')).toBeInTheDocument()
    act(() => {
      ws.receive({ type: 'vocab_used', word: 'ubiquitous' })
      ws.receive({ type: 'vocab_used', word: 'ubiquitous' })
    })
    expect(within(strip).getByLabelText('ubiquitous, used')).toBeInTheDocument()
    expect(within(strip).getByText('1/3')).toBeInTheDocument()
  })

  it('shows vocabulary suggestion cards in the feedback panel', () => {
    const { ws } = renderMode('practice')
    speak(ws, 'We must do a plan', [], [
      { type: 'phrasal_verb', original: 'do a plan', suggestion: 'draw up a plan', explanation: 'A more natural collocation.' },
    ])
    const list = screen.getByRole('list', { name: 'Vocabulary suggestions' })
    expect(within(list).getByText('phrasal verb')).toBeInTheDocument()
    expect(within(list).getByText('draw up a plan')).toBeInTheDocument()
    expect(within(list).getByText('A more natural collocation.')).toBeInTheDocument()
  })

  it('self-correction first: hides the fix until tapped or the next turn', () => {
    const { ws } = renderMode('practice')
    speak(ws, 'I goed to the market', [GOED])
    expect(screen.getByText('Try saying it again')).toBeInTheDocument()
    expect(screen.queryByText('I went')).toBeNull()
    expect(screen.queryByText('Go is irregular.')).toBeNull()

    // tap reveals (inline and panel share the same reveal state)
    fireEvent.click(screen.getAllByRole('button', { name: 'Show the fix' })[0])
    expect(screen.getAllByText('I went').length).toBeGreaterThan(0)
    expect(screen.getByText('Go is irregular.')).toBeInTheDocument()

    // a new corrected sentence is hidden again; the old one stays revealed after the next turn
    speak(ws, 'She have two cats', [{ original: 'She have', corrected: 'She has', error_type: 'agreement', explanation: '' }])
    expect(screen.queryByText('She has')).toBeNull()
    speak(ws, 'Fine thanks')
    expect(screen.getAllByText('She has').length).toBeGreaterThan(0)
  })

  it('marks a correction fixed on self_corrected and counts it', () => {
    const { ws } = renderMode('scenario')
    speak(ws, 'I goed to the market', [GOED])
    speak(ws, 'Sorry, I went to the market')
    act(() => ws.receive({ type: 'self_corrected', original: 'I goed', corrected: 'I went.' }))
    expect(screen.getAllByText('You fixed it').length).toBeGreaterThan(0)
    expect(screen.getByText('1 self-corrected')).toBeInTheDocument()
  })

  it('free mode keeps showing the fix straight away', () => {
    const { ws } = renderMode('free', { topic: { id: 'daily-life', title: 'Daily Life', description: '', difficulty: 'Beginner', promptContext: '' }, title: undefined })
    expect(ws.jsonSent()[0]).toEqual({ type: 'session_start', topic: 'daily-life', sessionId: expect.any(String) })
    speak(ws, 'I goed to the market', [GOED])
    expect(screen.queryByText('Try saying it again')).toBeNull()
    expect(screen.getAllByText('I went').length).toBeGreaterThan(0)
    expect(screen.queryByLabelText("Today's words")).toBeNull()
  })

  it('shows an upgrade card on PRO_REQUIRED and stops reconnecting', () => {
    const { ws, onEndSession } = renderMode('practice')
    act(() => {
      ws.receive({ type: 'error', code: 'PRO_REQUIRED', message: 'Pro only' })
      ws.serverClose(1000)
    })
    expect(MockWebSocket.instances).toHaveLength(1)
    const card = screen.getByRole('alert')
    expect(card).toHaveTextContent('You’ve used today’s free voice time')
    expect(within(card).getByRole('link', { name: 'See Pro plans' })).toHaveAttribute('href', '/pro')
    expect(screen.getByRole('button', { name: 'End Session' })).toBeDisabled()
    fireEvent.click(within(card).getByRole('button', { name: 'Go back' }))
    expect(onEndSession).toHaveBeenCalled()
  })

  it('shows a friendly message for NOT_FOUND and does not retry', () => {
    const { ws } = renderMode('practice')
    act(() => {
      ws.receive({ type: 'error', code: 'NOT_FOUND', message: 'no such practice' })
      ws.serverClose(1000)
    })
    expect(MockWebSocket.instances).toHaveLength(1)
    expect(screen.getAllByRole('alert')[0]).toHaveTextContent(/couldn’t find that practice session/)
  })
})
