/** GET /api/admin/overview — see .scratch/ADMIN_CONTRACT.md */

export type GroqKind = 'stt' | 'chat' | 'grammar' | 'tts'
export type CostCategory = 'llm' | 'stt' | 'tts' | 'database' | 'compute'

export interface AdminKpis {
  totalUsers: number
  newUsers: number
  activeUsersToday: number
  activeUsersRange: number
  sessions: number
  turns: number
  avgSessionSeconds: number
  avgTurnsPerSession: number
  corrections: number
  correctionsPerTurn: number
  costUsd: number
  billedUsd: number
  costPerTurnUsd: number
  inputTokens: number
  outputTokens: number
  sttAudioSeconds: number
  ttsChars: number
  groqRequests: number
  rateLimited429: number
  failovers: number
  ttsFallbacks: number
  replyFallbacks: number
}

export interface AdminDaily {
  date: string
  activeUsers: number
  newUsers: number
  sessions: number
  turns: number
  inputTokens: number
  outputTokens: number
  ttsChars: number
  sttAudioSeconds: number
  groqRequests: number
  rateLimited429: number
  costUsd: number
}

export interface AdminModelUsage {
  model: string
  kind: GroqKind | string
  requests: number
  errors: number
  rateLimited429: number
  inputTokens: number
  outputTokens: number
  audioSeconds: number
  chars: number
  costUsd: number
  avgLatencyMs: number
}

export interface AdminCostItem {
  item: string
  category: CostCategory | string
  costUsd: number
  billedUsd: number
  note?: string
}

export interface Percentiles {
  p50?: number
  p95?: number
}

export interface AdminLatency {
  count: number
  sttMs?: Percentiles
  llmFirstTokenMs?: Percentiles
  firstAudioMs?: Percentiles
  grammarMs?: Percentiles
  totalMs?: Percentiles
}

export interface QuotaSnapshot {
  limitRequests?: number | null
  remainingRequests?: number | null
  limitTokens?: number | null
  remainingTokens?: number | null
  resetAt?: string | null
}

export interface AdminKey {
  id: string
  requests: number
  rateLimited429: number
  failovers: number
  errors: number
  disabled: boolean
  /** model → seconds of cool-down remaining */
  coolingModels?: Record<string, number>
  quota?: Record<string, QuotaSnapshot>
}

export interface AdminTopic {
  topic: string
  title: string
  sessions: number
  turns: number
}

export interface AdminErrorType {
  errorType: string
  count: number
}

export interface AdminOverview {
  generatedAt: string
  liveSince?: string
  range: { from: string; to: string; days: number }
  kpis: AdminKpis
  daily: AdminDaily[]
  byModel: AdminModelUsage[]
  costBreakdown: AdminCostItem[]
  latency: AdminLatency
  keys: AdminKey[]
  topics: AdminTopic[]
  errorTypes: AdminErrorType[]
  storage: { backend: string; reads: number; writes: number }
  pricing: { source: string; checkedAt: string; freeTier: boolean }
}
