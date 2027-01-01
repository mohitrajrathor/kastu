import type { TurnMetrics } from '../types'

/** Friendly copy for server error codes. */
export function friendlyErrorMessage(code: string, fallback?: string): string {
  switch (code) {
    case 'RATE_LIMITED':
      return 'kastu is catching its breath… give it a few seconds and try again.'
    case 'STT_FAILED':
      return "Sorry, I couldn't quite catch that. Could you say it once more?"
    case 'AUDIO_TOO_LARGE':
      return 'That was a long one! Try speaking in shorter turns, under a minute each.'
    case 'WS_ERROR':
      return 'Something went wrong on our side. Please try that again.'
    case 'PRO_REQUIRED':
      return 'You’ve used today’s free voice time. The voice tutor is part of kastu Pro.'
    case 'NOT_FOUND':
      return 'We couldn’t find that practice session. Go back and start it again.'
    case 'BAD_REQUEST':
      return 'kastu couldn’t start this session. Go back and try again.'
    default:
      return fallback?.trim() || 'Something unexpected happened. Please try again.'
  }
}

export function formatMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—'
  if (ms < 1000) return `${Math.round(ms)} ms`
  return `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`
}

/** The latency a learner actually feels: time until kastu starts talking. */
export function perceivedLatency(m: TurnMetrics): number {
  return m.firstAudioMs > 0 ? m.firstAudioMs : m.totalMs
}

export function normalizeMetrics(raw: Partial<TurnMetrics>): TurnMetrics {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  return {
    sttMs: n(raw.sttMs),
    llmFirstTokenMs: n(raw.llmFirstTokenMs),
    firstAudioMs: n(raw.firstAudioMs),
    grammarMs: n(raw.grammarMs),
    totalMs: n(raw.totalMs),
    keySwitches: n(raw.keySwitches),
  }
}

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds))
  const minutes = Math.floor(s / 60)
  const seconds = s % 60
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`
}

export function timeOfDayGreeting(date: Date = new Date()): string {
  const h = date.getHours()
  if (h < 5) return 'Still up'
  if (h < 12) return 'Good morning'
  if (h < 17) return 'Good afternoon'
  return 'Good evening'
}

export function displayNameFromEmail(email: string): string {
  const local = email.split('@')[0] ?? ''
  const first = local.split(/[._+-]/)[0] ?? local
  if (!first) return 'friend'
  return first.charAt(0).toUpperCase() + first.slice(1)
}
