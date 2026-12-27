export type UserRole = 'user' | 'admin' | 'developer'

export interface User {
  userId: string
  email: string
  /** present on /api/auth/me; absent right after login until /me is re-read */
  role?: UserRole
}

export type Difficulty = 'Beginner' | 'Intermediate' | 'Advanced'

export interface Topic {
  id: string
  title: string
  description: string
  difficulty: Difficulty
  promptContext: string
}

export interface GrammarCorrection {
  original: string
  corrected: string
  error_type: string
  explanation: string
}

export type VoiceState = 'IDLE' | 'LISTENING' | 'PROCESSING' | 'SPEAKING'

export interface TurnMetrics {
  sttMs: number
  llmFirstTokenMs: number
  firstAudioMs: number
  grammarMs: number
  totalMs: number
  keySwitches: number
}

export interface ChatMessage {
  id: string
  sender: 'user' | 'agent'
  text: string
  timestamp: string
  /** agent message still receiving streamed sentences */
  streaming?: boolean
  metrics?: TurnMetrics
  /** user message: grammar feedback for this utterance (empty = sounded natural) */
  corrections?: GrammarCorrection[]
  /** user message: grammar check still running */
  checking?: boolean
}

export type ServerErrorCode = 'STT_FAILED' | 'RATE_LIMITED' | 'WS_ERROR' | 'AUDIO_TOO_LARGE'

/** Server → client JSON messages (see .scratch/CONTRACT.md). */
export type ServerMessage =
  | { type: 'voice_state'; state: VoiceState }
  | { type: 'transcript'; text: string; isPartial: boolean }
  | { type: 'agent_text'; text: string; isFinal: boolean }
  | { type: 'tts_fallback'; text: string }
  | { type: 'audio_end' }
  | { type: 'suggestion'; corrections: GrammarCorrection[] }
  | ({ type: 'turn_metrics' } & Partial<TurnMetrics>)
  | { type: 'session_summary'; durationSeconds: number; turnCount: number }
  | { type: 'error'; code: ServerErrorCode | string; message?: string }
  | { type: 'pong' }

/** Client → server JSON messages. */
export type ClientMessage =
  | { type: 'session_start'; topic: string; sessionId: string }
  | { type: 'utterance_end' }
  | { type: 'interrupt' }
  | { type: 'session_end'; sessionId?: string }
  | { type: 'ping' }

export interface AuthResponse {
  userId: string
  token: string
  expiresIn?: number
}
