import type { AdminOverview } from '../types/admin'

function days(n: number, end = '2026-12-27'): string[] {
  const t = Date.parse(`${end}T00:00:00Z`)
  return Array.from({ length: n }, (_, i) => new Date(t - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10))
}

/** A populated overview shaped exactly like .scratch/ADMIN_CONTRACT.md. */
export function makeOverview(range = 14, now = Date.now()): AdminOverview {
  const dates = days(range)
  const daily = dates.map((date, i) => {
    const turns = [0, 4, 12, 9, 22, 18, 31, 0, 14, 27, 40, 35, 19, 48][i % 14]
    return {
      date,
      activeUsers: Math.ceil(turns / 8),
      newUsers: i % 5 === 0 ? 1 : 0,
      sessions: Math.ceil(turns / 6),
      turns,
      inputTokens: turns * 820,
      outputTokens: turns * 95,
      ttsChars: turns * 140,
      sttAudioSeconds: turns * 6.5,
      groqRequests: turns * 4,
      rateLimited429: i === 10 ? 3 : 0,
      costUsd: turns * 0.00031,
    }
  })
  return {
    generatedAt: new Date(now).toISOString(),
    liveSince: new Date(now - 3 * 3600_000).toISOString(),
    range: { from: dates[0], to: dates[dates.length - 1], days: range },
    kpis: {
      totalUsers: 128,
      newUsers: 9,
      activeUsersToday: 6,
      activeUsersRange: 41,
      sessions: 57,
      turns: 1284,
      avgSessionSeconds: 252,
      avgTurnsPerSession: 22.5,
      corrections: 312,
      correctionsPerTurn: 0.243,
      costUsd: 0.3981,
      billedUsd: 0,
      costPerTurnUsd: 0.00031,
      inputTokens: 1_052_880,
      outputTokens: 121_980,
      sttAudioSeconds: 8346,
      ttsChars: 179_760,
      groqRequests: 5136,
      rateLimited429: 17,
      failovers: 15,
      ttsFallbacks: 4,
      replyFallbacks: 1,
    },
    daily,
    byModel: [
      { model: 'whisper-large-v3-turbo', kind: 'stt', requests: 1284, errors: 0, rateLimited429: 2, inputTokens: 0, outputTokens: 0, audioSeconds: 8346, chars: 0, costUsd: 0.0927, avgLatencyMs: 410 },
      { model: 'qwen/qwen3.8-27b', kind: 'chat', requests: 1284, errors: 1, rateLimited429: 5, inputTokens: 702_000, outputTokens: 88_000, audioSeconds: 0, chars: 0, costUsd: 0.1102, avgLatencyMs: 280 },
      { model: 'openai/gpt-oss-120b', kind: 'grammar', requests: 1284, errors: 0, rateLimited429: 0, inputTokens: 350_880, outputTokens: 33_980, audioSeconds: 0, chars: 0, costUsd: 0.0731, avgLatencyMs: 520 },
      { model: 'canopylabs/orpheus-v1-english', kind: 'tts', requests: 1284, errors: 3, rateLimited429: 10, inputTokens: 0, outputTokens: 0, audioSeconds: 0, chars: 179_760, costUsd: 0.1221, avgLatencyMs: 690 },
    ],
    costBreakdown: [
      { item: 'Groq · chat (qwen/qwen3.8-27b)', category: 'llm', costUsd: 0.1102, billedUsd: 0, note: 'free tier' },
      { item: 'Groq · grammar (openai/gpt-oss-120b)', category: 'llm', costUsd: 0.0731, billedUsd: 0, note: 'free tier' },
      { item: 'Groq · STT (whisper-large-v3-turbo)', category: 'stt', costUsd: 0.0927, billedUsd: 0, note: 'min 10s billed per request' },
      { item: 'Groq · TTS (canopylabs/orpheus-v1-english)', category: 'tts', costUsd: 0.1221, billedUsd: 0, note: 'free tier' },
      { item: 'Firestore', category: 'database', costUsd: 0.0004, billedUsd: 0, note: 'within daily free quota' },
      { item: 'Cloud Run', category: 'compute', costUsd: 0, billedUsd: 0, note: 'estimated $0 within free tier · 6,210 requests' },
    ],
    latency: {
      count: 212,
      sttMs: { p50: 380, p95: 910 },
      llmFirstTokenMs: { p50: 240, p95: 610 },
      firstAudioMs: { p50: 980, p95: 2140 },
      grammarMs: { p50: 520, p95: 1180 },
      totalMs: { p50: 1650, p95: 3320 },
    },
    keys: [
      {
        id: 'key#1',
        requests: 2710,
        rateLimited429: 12,
        failovers: 11,
        errors: 1,
        disabled: false,
        coolingModels: { 'canopylabs/orpheus-v1-english': 12.5 },
        quota: {
          'canopylabs/orpheus-v1-english': { limitRequests: 100, remainingRequests: 8, limitTokens: 1200, remainingTokens: 300, resetAt: new Date(now + 3 * 3600_000 + 12 * 60_000).toISOString() },
          'qwen/qwen3.8-27b': { limitRequests: 1000, remainingRequests: 912, limitTokens: 6000, remainingTokens: 5400, resetAt: new Date(now + 42_000).toISOString() },
        },
      },
      {
        id: 'key#2',
        requests: 2426,
        rateLimited429: 5,
        failovers: 4,
        errors: 0,
        disabled: false,
        coolingModels: {},
        quota: {
          'canopylabs/orpheus-v1-english': { limitRequests: 100, remainingRequests: 69, limitTokens: 1200, remainingTokens: 1155, resetAt: new Date(now + 5 * 3600_000).toISOString() },
          'whisper-large-v3-turbo': { limitRequests: 2000, remainingRequests: 520, resetAt: new Date(now + 20 * 60_000).toISOString() },
        },
      },
      { id: 'key#3', requests: 0, rateLimited429: 0, failovers: 0, errors: 2, disabled: true, coolingModels: {}, quota: {} },
    ],
    topics: [
      { topic: 'daily-life', title: 'Daily Life & Routines', sessions: 24, turns: 540 },
      { topic: 'travel-adventure', title: 'Travel & Adventure', sessions: 15, turns: 330 },
      { topic: 'workplace-communication', title: 'Workplace Communication', sessions: 11, turns: 270 },
      { topic: 'tech-innovation', title: 'Tech & Innovation', sessions: 7, turns: 144 },
    ],
    errorTypes: [
      { errorType: 'tense', count: 96 },
      { errorType: 'article', count: 71 },
      { errorType: 'preposition', count: 58 },
      { errorType: 'subject_verb_agreement', count: 44 },
      { errorType: 'word_order', count: 25 },
      { errorType: 'plural', count: 18 },
    ],
    storage: { backend: 'firestore', reads: 4210, writes: 380 },
    pricing: { source: 'groq.com/pricing', checkedAt: '2026-12-27', freeTier: true },
  }
}

/** Fresh install: every counter zero, nothing configured. */
export function makeEmptyOverview(range = 14, now = Date.now()): AdminOverview {
  const dates = days(range)
  const z = makeOverview(range, now)
  return {
    ...z,
    kpis: Object.fromEntries(Object.keys(z.kpis).map((k) => [k, 0])) as unknown as AdminOverview['kpis'],
    daily: dates.map((date) => ({ date, activeUsers: 0, newUsers: 0, sessions: 0, turns: 0, inputTokens: 0, outputTokens: 0, ttsChars: 0, sttAudioSeconds: 0, groqRequests: 0, rateLimited429: 0, costUsd: 0 })),
    byModel: [],
    costBreakdown: [],
    latency: { count: 0, sttMs: {}, llmFirstTokenMs: {}, firstAudioMs: {}, grammarMs: {}, totalMs: {} },
    keys: [{ id: 'key#1', requests: 0, rateLimited429: 0, failovers: 0, errors: 0, disabled: false, coolingModels: {}, quota: {} }],
    topics: [],
    errorTypes: [],
    storage: { backend: 'memory', reads: 0, writes: 0 },
  }
}
