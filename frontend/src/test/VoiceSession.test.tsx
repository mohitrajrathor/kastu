import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { VoiceSession } from '../components/VoiceSession'
import type { Topic, User } from '../types'
import { MockMediaRecorder, MockWebSocket, mockMicrophone, mockSpeechSynthesis, type MockUtterance } from './mocks'

const mockUser: User = { userId: 'u-123', email: 'learner@example.com' }
const mockTopic: Topic = {
  id: 'daily-life',
  title: 'Daily Life & Routines',
  description: 'Talk about your day',
  difficulty: 'Beginner',
  promptContext: 'Daily routines context',
}

function renderSession(onEndSession = vi.fn()) {
  const utils = render(<VoiceSession user={mockUser} topic={mockTopic} onEndSession={onEndSession} />)
  const ws = MockWebSocket.latest()
  act(() => ws.open())
  return { ...utils, ws, onEndSession }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('VoiceSession', () => {
  beforeEach(() => {
    MockWebSocket.instances = []
    MockMediaRecorder.instances = []
    vi.stubGlobal('WebSocket', MockWebSocket)
    vi.stubGlobal('MediaRecorder', MockMediaRecorder)
    localStorage.setItem('kastu_token', 'test-token')
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    localStorage.clear()
  })

  it('renders the topic and voice controls, and starts the session over the WebSocket', () => {
    const { ws } = renderSession()
    expect(screen.getByText('Daily Life & Routines')).toBeInTheDocument()
    expect(screen.getByText('Beginner practice')).toBeInTheDocument()
    expect(screen.getByText('End Session')).toBeInTheDocument()
    expect(screen.getByLabelText('Start speaking')).toBeEnabled()
    expect(screen.getByText(/Your turn — hold Space or tap the mic/)).toBeInTheDocument()

    expect(ws.url).toBe('ws://localhost:3000/ws/u-123?token=test-token')
    expect(ws.binaryType).toBe('arraybuffer')
    expect(ws.jsonSent()[0]).toMatchObject({ type: 'session_start', topic: 'daily-life' })
  })

  it('uses VITE_WS_URL for the socket when configured', () => {
    vi.stubEnv('VITE_WS_URL', 'wss://api.example.run.app/')
    render(<VoiceSession user={mockUser} topic={mockTopic} onEndSession={vi.fn()} />)
    expect(MockWebSocket.latest().url).toBe('wss://api.example.run.app/ws/u-123?token=test-token')
  })

  it('streams audio chunks while recording and sends utterance_end on stop', async () => {
    const mic = mockMicrophone()
    const { ws } = renderSession()

    await act(async () => {
      fireEvent.click(screen.getByLabelText('Start speaking'))
    })
    expect(await screen.findByLabelText('Stop speaking')).toBeInTheDocument()
    expect(mic.getUserMedia).toHaveBeenCalledTimes(1)
    const recorder = MockMediaRecorder.instances[0]
    expect(recorder.mimeType).toBe('audio/webm;codecs=opus')
    expect(recorder.start).toHaveBeenCalledWith(250)

    await act(async () => {
      await wait(400)
      fireEvent.click(screen.getByLabelText('Stop speaking'))
    })

    const sent = ws.send.mock.calls.map(([d]) => d)
    const blobs = sent.filter((d) => d instanceof Blob)
    expect(blobs).toHaveLength(2)
    expect(sent[sent.length - 1]).toBe(JSON.stringify({ type: 'utterance_end' }))
    // the utterance_end comes after every audio chunk
    expect(sent.lastIndexOf(blobs[1])).toBeLessThan(sent.length - 1)
    expect(screen.getByText('kastu is thinking…')).toBeInTheDocument()
  })

  it('supports Space bar push-to-talk (hold to speak, release to send)', async () => {
    mockMicrophone()
    const { ws } = renderSession()

    await act(async () => {
      fireEvent.keyDown(window, { code: 'Space', key: ' ' })
    })
    expect(await screen.findByLabelText('Stop speaking')).toBeInTheDocument()

    await act(async () => {
      await wait(400)
      fireEvent.keyUp(window, { code: 'Space', key: ' ' })
    })
    expect(ws.jsonSent().some((m) => m.type === 'utterance_end')).toBe(true)
    expect(screen.getByLabelText('Start speaking')).toBeInTheDocument()
  })

  it('barges in: recording while kastu speaks stops playback and sends interrupt', async () => {
    mockMicrophone()
    const synth = mockSpeechSynthesis()
    const { ws } = renderSession()

    act(() => ws.receive({ type: 'voice_state', state: 'SPEAKING' }))
    expect(screen.getByText('kastu is speaking — talk anytime to interrupt')).toBeInTheDocument()

    await act(async () => {
      fireEvent.click(screen.getByLabelText('Start speaking'))
    })
    expect(ws.jsonSent().some((m) => m.type === 'interrupt')).toBe(true)
    expect(synth.cancel).toHaveBeenCalled()
  })

  it('speaks tts_fallback sentences with speechSynthesis, preferring an en-IN voice', async () => {
    const synth = mockSpeechSynthesis()
    const { ws } = renderSession()

    act(() => ws.receive({ type: 'tts_fallback', text: 'Lovely, tell me more.' }))

    await waitFor(() => expect(synth.speak).toHaveBeenCalledTimes(1))
    const utterance = synth.speak.mock.calls[0][0] as MockUtterance
    expect(utterance.text).toBe('Lovely, tell me more.')
    expect(utterance.lang).toBe('en-IN')
  })

  it('streams agent sentences into one bubble and shows a turn_metrics chip', () => {
    const { ws } = renderSession()

    act(() => {
      ws.receive({ type: 'transcript', text: 'I goed to the market', isPartial: false })
      ws.receive({ type: 'agent_text', text: 'That sounds fun!', isFinal: false })
      ws.receive({ type: 'agent_text', text: 'What did you buy?', isFinal: false })
    })
    expect(screen.getByText('I goed to the market')).toBeInTheDocument()
    expect(screen.getByText(/That sounds fun! What did you buy\?/)).toBeInTheDocument()

    act(() => {
      ws.receive({ type: 'agent_text', text: 'That sounds fun! What did you buy?', isFinal: true })
      ws.receive({
        type: 'turn_metrics',
        sttMs: 210,
        llmFirstTokenMs: 180,
        firstAudioMs: 820,
        grammarMs: 640,
        totalMs: 1900,
        keySwitches: 0,
      })
    })
    expect(screen.getAllByText(/That sounds fun!/)).toHaveLength(1)
    expect(screen.getByText('replied in 820 ms')).toBeInTheDocument()
  })

  it('shows grammar suggestions as cards', () => {
    const { ws } = renderSession()
    act(() =>
      ws.receive({
        type: 'suggestion',
        corrections: [
          { original: 'I goed', corrected: 'I went', error_type: 'verb_tense', explanation: 'Go is irregular.' },
        ],
      }),
    )
    expect(screen.getByText('I went')).toBeInTheDocument()
    expect(screen.getByText('verb tense')).toBeInTheDocument()
  })

  it('maps server error codes to friendly messages', () => {
    const { ws } = renderSession()
    act(() => ws.receive({ type: 'error', code: 'RATE_LIMITED', message: 'all keys cooling' }))
    expect(screen.getByRole('alert')).toHaveTextContent('kastu is catching its breath…')

    act(() => ws.receive({ type: 'error', code: 'STT_FAILED', message: 'boom' }))
    expect(screen.getByRole('alert')).toHaveTextContent("couldn't quite catch that")
  })

  it('returns to IDLE after audio_end', () => {
    const { ws } = renderSession()
    act(() => ws.receive({ type: 'voice_state', state: 'SPEAKING' }))
    expect(screen.getByText('kastu is speaking — talk anytime to interrupt')).toBeInTheDocument()
    act(() => ws.receive({ type: 'audio_end' }))
    expect(screen.getByText('Your turn — hold Space or tap the mic')).toBeInTheDocument()
  })

  it('sends a ping keepalive every 25 seconds', () => {
    vi.useFakeTimers()
    const { ws } = renderSession()
    act(() => vi.advanceTimersByTime(25_000))
    expect(ws.jsonSent().filter((m) => m.type === 'ping')).toHaveLength(1)
    act(() => vi.advanceTimersByTime(25_000))
    expect(ws.jsonSent().filter((m) => m.type === 'ping')).toHaveLength(2)
  })

  it('reconnects after an unexpected close and restarts the session', () => {
    vi.useFakeTimers()
    const { ws } = renderSession()
    act(() => ws.serverClose(1006))
    expect(screen.getAllByText('Reconnecting…').length).toBeGreaterThan(0)

    act(() => vi.advanceTimersByTime(2000))
    expect(MockWebSocket.instances).toHaveLength(2)
    const next = MockWebSocket.latest()
    act(() => next.open())
    expect(next.jsonSent()[0]).toMatchObject({ type: 'session_start' })
    expect(screen.getByText('Connected')).toBeInTheDocument()
  })

  it('does not reconnect when the token is rejected', () => {
    vi.useFakeTimers()
    const { ws } = renderSession()
    act(() => ws.serverClose(1008))
    act(() => vi.advanceTimersByTime(30_000))
    expect(MockWebSocket.instances).toHaveLength(1)
    expect(screen.getByRole('alert')).toHaveTextContent(/sign in again/i)
  })

  it('ends the session and shows the summary from the server', async () => {
    const { ws, onEndSession } = renderSession()
    fireEvent.click(screen.getByText('End Session'))
    expect(ws.jsonSent().some((m) => m.type === 'session_end')).toBe(true)

    act(() => ws.receive({ type: 'session_summary', durationSeconds: 125, turnCount: 4 }))
    expect(await screen.findByText('Session Completed!')).toBeInTheDocument()
    expect(screen.getByText('2m 5s')).toBeInTheDocument()

    fireEvent.click(screen.getByText('Back to Topics'))
    expect(onEndSession).toHaveBeenCalledTimes(1)
  })

  it('stops the microphone and closes the socket on unmount', async () => {
    const mic = mockMicrophone()
    const { ws, unmount } = renderSession()
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Start speaking'))
    })
    await screen.findByLabelText('Stop speaking')
    unmount()
    expect(mic.track.stop).toHaveBeenCalled()
    expect(ws.close).toHaveBeenCalled()
  })
})
