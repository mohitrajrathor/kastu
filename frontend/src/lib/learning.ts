/**
 * REST client for the learning app (contract section 3.3). Every call sends the
 * Bearer token and throws a `LearningApiError` carrying the HTTP status, so pages
 * can tell "not found" / "Pro only" from an outage.
 */
import type {
  AdminLearning,
  AdminUserRow,
  Article,
  ArticleCard,
  ArticleTopic,
  Challenge,
  DifficultyRow,
  ExerciseResult,
  FeedItem,
  GameId,
  GameResult,
  Leaderboard,
  LeaderboardPeriod,
  Lesson,
  LessonSummary,
  McpToken,
  OnboardingReadingResult,
  OnboardingResult,
  OnboardingStart,
  OnboardingVocabAnswer,
  OnboardingVocabResult,
  PhraseMatchRound,
  Plan,
  PracticeSession,
  Profile,
  ProfilePatch,
  Progress,
  QuizQuestion,
  ReviewDue,
  ReviewGrade,
  ReviewGradeResult,
  ReviewStats,
  Scenario,
  ScenarioSummary,
  StepBodies,
  StepKey,
  StepResponse,
  WordSprintAnswer,
  WordSprintRound,
} from '../types/learning'
import { getToken } from './api'
import { API_URL } from './config'

export class LearningApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'LearningApiError'
    this.status = status
  }
}

export function errorStatus(err: unknown): number | null {
  return err instanceof LearningApiError ? err.status : null
}

function detailMessage(body: unknown, status: number): string {
  if (body && typeof body === 'object' && 'detail' in body) {
    const detail = (body as { detail: unknown }).detail
    if (typeof detail === 'string') return detail
    if (Array.isArray(detail) && detail[0] && typeof detail[0] === 'object' && 'msg' in detail[0]) {
      return String((detail[0] as { msg: unknown }).msg)
    }
  }
  if (status === 404) return 'We couldn’t find that.'
  if (status === 401) return 'Your session has expired. Please sign in again.'
  return `Something went wrong (${status}).`
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

export async function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
  const token = getToken()
  if (!token) throw new LearningApiError('Not signed in', 401)
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  let res: Response
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new LearningApiError("We couldn't reach kastu. Check your connection and try again.", 0)
  }
  if (!res.ok) {
    const data: unknown = await res.json().catch(() => null)
    throw new LearningApiError(detailMessage(data, res.status), res.status)
  }
  if (res.status === 204) return undefined as T
  const text = await res.text()
  return (text ? JSON.parse(text) : null) as T
}

const q = (params: Record<string, string | number | undefined | null>) => {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
  return parts.length ? `?${parts.join('&')}` : ''
}
const seg = encodeURIComponent

/* ---- profile ---- */
export const getProfile = () => request<Profile>('GET', '/api/me/profile')
export const updateProfile = (patch: ProfilePatch) => request<Profile>('PATCH', '/api/me/profile', patch)
export const startTrial = () => request<Profile>('POST', '/api/me/trial')
export const createMcpToken = () => request<McpToken>('POST', '/api/me/mcp-token')
export const revokeMcpToken = () => request<void>('DELETE', '/api/me/mcp-token')

/* ---- onboarding ---- */
export const startOnboarding = () => request<OnboardingStart>('POST', '/api/onboarding/start')
export const answerOnboardingVocab = (attemptId: string, answer: OnboardingVocabAnswer) =>
  request<OnboardingVocabResult>('POST', `/api/onboarding/${seg(attemptId)}/vocab`, answer)
export const submitOnboardingReading = (attemptId: string, body: { readingMs: number; summary: string }) =>
  request<OnboardingReadingResult>('POST', `/api/onboarding/${seg(attemptId)}/reading`, body)
export const finishOnboarding = (attemptId: string, body: { skipSpeaking?: boolean } = {}) =>
  request<OnboardingResult>('POST', `/api/onboarding/${seg(attemptId)}/finish`, body)

/* ---- content ---- */
export const getFeed = (params: { topic?: ArticleTopic | ''; limit?: number } = {}) =>
  request<ArticleCard[]>('GET', `/api/feed${q(params)}`)
export const getArticle = (id: string) => request<Article>('GET', `/api/articles/${seg(id)}`)
export const getLessons = () => request<LessonSummary[]>('GET', '/api/lessons')
export const getLesson = (id: string) => request<Lesson>('GET', `/api/lessons/${seg(id)}`)
export const checkExercise = (lessonId: string, exerciseId: string, answer: number | string) =>
  request<ExerciseResult>('POST', `/api/lessons/${seg(lessonId)}/exercises/${seg(exerciseId)}`, { answer })
export const getScenarios = () => request<ScenarioSummary[]>('GET', '/api/scenarios')
export const getScenario = (id: string) => request<Scenario>('GET', `/api/scenarios/${seg(id)}`)

/* ---- practice ---- */
export const startPractice = (articleId: string) => request<PracticeSession>('POST', '/api/practice', { articleId })
export const getTodayPractice = () => request<PracticeSession | null>('GET', '/api/practice/today')
export const getPractice = (id: string) => request<PracticeSession>('GET', `/api/practice/${seg(id)}`)
export function submitStep<K extends StepKey>(id: string, key: K, body: StepBodies[K]) {
  return request<StepResponse<K>>('POST', `/api/practice/${seg(id)}/steps/${key}`, body)
}
export const skipStep = (id: string, key: StepKey) =>
  request<{ session: PracticeSession; result?: unknown }>('POST', `/api/practice/${seg(id)}/steps/${key}/skip`)
export const getPracticeQuiz = (id: string) => request<{ questions: QuizQuestion[] }>('GET', `/api/practice/${seg(id)}/quiz`)

/* ---- review ---- */
export const getReviewDue = (limit = 20) => request<ReviewDue>('GET', `/api/review/due${q({ limit })}`)
export const gradeReview = (key: string, grade: ReviewGrade, elapsedMs: number) =>
  request<ReviewGradeResult>('POST', `/api/review/${seg(key)}`, { grade, elapsedMs })
export const getReviewStats = () => request<ReviewStats>('GET', '/api/review/stats')

/* ---- games & community ---- */
export const getWordSprintRound = () => request<WordSprintRound>('GET', '/api/games/word-sprint/round')
export const submitWordSprint = (roundId: string, answers: WordSprintAnswer[]) =>
  request<GameResult>('POST', `/api/games/word-sprint/${seg(roundId)}`, { answers })
export const getPhraseMatchRound = () => request<PhraseMatchRound>('GET', '/api/games/phrase-match/round')
export const submitPhraseMatch = (roundId: string, matches: Record<string, string>, ms: number) =>
  request<GameResult>('POST', `/api/games/phrase-match/${seg(roundId)}`, { matches, ms })
export const getLeaderboard = (game: GameId, period: LeaderboardPeriod) =>
  request<Leaderboard>('GET', `/api/leaderboard${q({ game, period })}`)
export const getChallenge = () => request<Challenge>('GET', '/api/community/challenge')
export const getCommunityFeed = () => request<FeedItem[]>('GET', '/api/community/feed')

/* ---- progress ---- */
export const getProgress = (days = 30) => request<Progress>('GET', `/api/progress${q({ days })}`)

/* ---- admin ---- */
export const getAdminLearning = () => request<AdminLearning>('GET', '/api/admin/learning')
export const getAdminDifficulty = (minAttempts = 20) =>
  request<DifficultyRow[]>('GET', `/api/admin/difficulty${q({ minAttempts })}`)
export const setAdminDifficulty = (itemId: string, difficulty: number) =>
  request<unknown>('PUT', `/api/admin/difficulty/${seg(itemId)}`, { difficulty })
export const searchAdminUsers = (query = '') => request<AdminUserRow[]>('GET', `/api/admin/users${q({ query })}`)
export const setAdminUserPlan = (userId: string, plan: Plan, proUntil?: string | null) =>
  request<unknown>('PATCH', `/api/admin/users/${seg(userId)}/plan`, proUntil === undefined ? { plan } : { plan, proUntil })

/* ---- labels ---- */
export const LEVEL_LABELS: Record<number, string> = {
  1: 'Starter',
  2: 'Elementary',
  3: 'Intermediate',
  4: 'Upper-intermediate',
  5: 'Advanced',
}
export const LEVEL_CEFR: Record<number, string> = { 1: 'A2', 2: 'B1', 3: 'B2', 4: 'C1', 5: 'C2' }

export function levelLabel(level: number | null | undefined): string {
  if (!level) return 'Not set'
  return LEVEL_LABELS[Math.round(level)] ?? 'Not set'
}

export const TOPIC_LABELS: Record<ArticleTopic, string> = {
  'current-affairs': 'Current affairs',
  management: 'Management',
  tips: 'Tips',
  'case-study': 'Case study',
}

export function wordCount(text: string): number {
  const t = text.trim()
  return t ? t.split(/\s+/).length : 0
}

export function formatMinutes(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  const r = s % 60
  return r ? `${m}m ${r}s` : `${m} min`
}
