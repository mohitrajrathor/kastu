import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildWsUrl } from '../lib/config'
import { formatMs, friendlyErrorMessage, perceivedLatency, normalizeMetrics } from '../lib/messages'
import { pickRecorderMimeType } from '../lib/audio'

describe('config', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('falls back to the same origin for the WebSocket URL', () => {
    vi.stubEnv('VITE_WS_URL', '')
    expect(buildWsUrl('u 1', 't&k')).toBe('ws://localhost:3000/ws/u%201?token=t%26k')
  })

  it('uses VITE_WS_URL when set', () => {
    vi.stubEnv('VITE_WS_URL', 'wss://kastu-api.run.app')
    expect(buildWsUrl('u1', 'tok')).toBe('wss://kastu-api.run.app/ws/u1?token=tok')
  })
})

describe('messages', () => {
  it('formats latency', () => {
    expect(formatMs(820)).toBe('820 ms')
    expect(formatMs(1430)).toBe('1.4 s')
  })

  it('prefers first-audio latency, falling back to total', () => {
    expect(perceivedLatency(normalizeMetrics({ firstAudioMs: 700, totalMs: 2000 }))).toBe(700)
    expect(perceivedLatency(normalizeMetrics({ totalMs: 2000 }))).toBe(2000)
  })

  it('has friendly copy for every contract error code', () => {
    expect(friendlyErrorMessage('RATE_LIMITED')).toMatch(/catching its breath/)
    expect(friendlyErrorMessage('AUDIO_TOO_LARGE')).toMatch(/shorter turns/)
    expect(friendlyErrorMessage('WS_ERROR')).toMatch(/try that again/)
    expect(friendlyErrorMessage('SOMETHING_NEW', 'custom')).toBe('custom')
  })
})

describe('audio', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('picks the first recorder mime type Groq accepts', () => {
    vi.stubGlobal('MediaRecorder', { isTypeSupported: (t: string) => t === 'audio/mp4' })
    expect(pickRecorderMimeType()).toBe('audio/mp4')
  })

  it('returns undefined when MediaRecorder is unavailable', () => {
    vi.stubGlobal('MediaRecorder', undefined)
    expect(pickRecorderMimeType()).toBeUndefined()
  })
})
