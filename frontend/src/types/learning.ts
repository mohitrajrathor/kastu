/**
 * Learning-app REST and WebSocket shapes. Mirrors section 3 of
 * .scratch/LEARNING_CONTRACT.md exactly (JSON is camelCase).
 */

/** 1 Starter · 2 Elementary · 3 Intermediate · 4 Upper-intermediate · 5 Advanced */
export type Level = 1 | 2 | 3 | 4 | 5

export type Plan = 'free' | 'pro'

/* ------------------------------------------------------------------ profile */

export interface Streak {
  current: number
  longest: number
  lastDate: string | null
}

export interface OnboardingResult {
  level: number
  vocabLevel: number
  readingWpm: number
  writingScore: number
  speakingScore: number | null
  summary: string
}

export interface Profile {
  userId: string
  email: string
  displayName: string
  plan: Plan
  isPro: boolean
  proUntil: string | null
  trialAvailable: boolean
  level: number | null
  onboarded: boolean
  onboarding: OnboardingResult | null
  streak: Streak
  showInCommunity: boolean
  limits: {
    freeVoiceSecondsPerDay: number
    voiceSecondsUsedToday: number
    voiceSecondsLeftToday: number
  }
  mcp: { enabled: boolean; last4: string | null }
}

export interface ProfilePatch {
  displayName?: string
  showInCommunity?: boolean
}

export interface McpToken {
  token: string
  url: string
}

/* ------------------------------------------------------------------ onboarding */

export interface OnboardingQuestion {
  id: string
  word: string
  prompt: string
  options: string[]
  difficulty: number
  /** 0-based position in the test */
  index: number
  total: number
  timeLimitSec: number
}

export interface OnboardingStart {
  attemptId: string
  question: OnboardingQuestion
}

export interface OnboardingReading {
  articleId: string
  title: string
  body: string
  wordCount: number
}

export interface OnboardingVocabAnswer {
  questionId: string
  /** null = the 20 s ran out */
  choice: number | null
  elapsedMs: number
}

export interface OnboardingVocabResult {
  correct: boolean
  correctIndex: number
  next: OnboardingQuestion | null
  vocabLevel?: number
  /** present when `next` is null */
  reading?: OnboardingReading
}

export interface WritingFeedback {
  score: number
  feedback: string
  strengths: string[]
  improvements: string[]
}

export interface OnboardingReadingResult {
  wpm: number
  writing: WritingFeedback
}

/* ------------------------------------------------------------------ content */

export type ArticleTopic = 'current-affairs' | 'management' | 'tips' | 'case-study'

export interface ArticleCard {
  id: string
  title: string
  topic: ArticleTopic
  difficulty: number
  readingMinutes: number
  summary: string
  tags: string[]
  recommended: boolean
  completed: boolean
}

export interface ArticleVocab {
  id: string
  word: string
  definition: string
  example: string
  difficulty: number
  distractors?: string[]
  /** not in the article vocab shape today; shown when the backend adds it */
  pronunciation?: string
}

export interface ArticlePhrase {
  id: string
  phrase: string
  meaning: string
  example: string
}

export interface McqQuestion {
  id: string
  type: 'mcq'
  question: string
  options: string[]
  /** answers are checked server-side; the client never relies on these */
  answer?: number
  explanation?: string
}

export interface Article {
  id: string
  title: string
  topic: ArticleTopic
  difficulty: number
  readingMinutes: number
  summary: string
  body: string
  vocab: ArticleVocab[]
  phrases: ArticlePhrase[]
  comprehension: McqQuestion[]
  discussionPrompts: string[]
  tutorBrief?: string
  lessonIds: string[]
  tags: string[]
}

export type Register = 'casual' | 'neutral' | 'formal'

export interface KeyPhrase {
  id: string
  phrase: string
  use: string
  register: Register
  example: string
}

export interface Structure {
  pattern: string
  explanation: string
  examples: string[]
}

export interface DialogueLine {
  speaker: string
  line: string
}

export interface CommonMistake {
  wrong: string
  right: string
  why: string
}

export interface McqExercise {
  id: string
  type: 'mcq'
  question: string
  options: string[]
  answer?: number
  explanation?: string
}

export interface FillExercise {
  id: string
  type: 'fill'
  sentence: string
  answer?: string
  accept?: string[]
  explanation?: string
}

export type Exercise = McqExercise | FillExercise

export interface LessonSummary {
  id: string
  title: string
  function: string
  difficulty: number
  summary: string
  tags: string[]
}

export interface Lesson extends LessonSummary {
  chapter?: string
  keyPhrases: KeyPhrase[]
  structures: Structure[]
  dialogue: DialogueLine[]
  commonMistakes: CommonMistake[]
  speakingPrompts: string[]
  exercises: Exercise[]
}

export interface ExerciseResult {
  correct: boolean
  explanation: string
}

export type ScenarioContext = 'professional' | 'casual' | 'party' | 'meeting' | 'exam'

export interface ScenarioSummary {
  id: string
  title: string
  context: ScenarioContext
  goal: string
  difficulty: number
  durationMinutes: number
  tags: string[]
  locked: boolean
}

export interface Scenario {
  id: string
  title: string
  context: ScenarioContext
  persona: string
  goal: string
  setup: string
  openingLine?: string
  tutorInstructions?: string
  successCriteria: string[]
  lessonIds: string[]
  difficulty: number
  durationMinutes: number
  tags: string[]
}

/* ------------------------------------------------------------------ practice */

export const STEP_KEYS = ['vocab', 'phrases', 'read', 'comprehension', 'summary', 'voice', 'quiz', 'game'] as const
export type StepKey = (typeof STEP_KEYS)[number]
export type StepStatus = 'pending' | 'active' | 'done' | 'skipped'

export interface PracticeStep {
  key: StepKey
  title: string
  status: StepStatus
  score: number | null
}

export interface PracticeSession {
  id: string
  articleId: string
  articleTitle: string
  date: string
  startedAt: string
  completedAt: string | null
  current: StepKey | null
  steps: PracticeStep[]
}

export interface QuestionResult {
  id: string
  correct: boolean
  correctIndex: number
  explanation?: string
}

export interface VocabStepBody {
  learning: string[]
  known: string[]
}
export interface VocabStepResult {
  added: number
}
export interface ReadStepResult {
  wpm: number
}
export interface ScoredResult {
  score: number
  correct: number
  total: number
  results: QuestionResult[]
}
export interface SummaryStepResult {
  score: number
  feedback: string
  strengths: string[]
  improvements: string[]
  betterVersion: string
}
export interface VoiceStepResult {
  turns: number
  wordsSpoken: number
  vocabUsed: string[]
}

/** Request body per step key. */
export interface StepBodies {
  vocab: VocabStepBody
  phrases: Record<string, never>
  read: { readingMs: number }
  comprehension: { answers: number[] }
  summary: { text: string }
  voice: { voiceSessionId: string }
  quiz: { answers: { id: string; answer: number }[] }
  game: { score?: number }
}

/** Result per step key. */
export interface StepResults {
  vocab: VocabStepResult
  phrases: Record<string, never>
  read: ReadStepResult
  comprehension: ScoredResult
  summary: SummaryStepResult
  voice: VoiceStepResult
  quiz: ScoredResult
  game: Record<string, unknown>
}

export interface StepResponse<K extends StepKey> {
  session: PracticeSession
  result: StepResults[K]
}

export interface QuizQuestion {
  id: string
  kind: string
  prompt: string
  options: string[]
  itemId: string
}

/* ------------------------------------------------------------------ review */

export type ReviewKind = 'vocab' | 'phrase' | 'grammar'
export type ReviewGrade = 'again' | 'hard' | 'good' | 'easy'

export interface ReviewCard {
  key: string
  kind: ReviewKind
  front: string
  back: string
  hint?: string | null
  itemId: string
  ease: number
  interval: number
  reps: number
  due: string
  lapses: number
  addedAt: string
}

export interface ReviewStats {
  due: number
  learning: number
  mastered: number
  total: number
}

export interface ReviewDue {
  cards: ReviewCard[]
  stats: ReviewStats
}

export interface ReviewGradeResult {
  card: ReviewCard
  stats: ReviewStats
}

/* ------------------------------------------------------------------ games & community */

export type GameId = 'word-sprint' | 'phrase-match'
export type LeaderboardPeriod = 'day' | 'week' | 'all'

export interface WordSprintQuestion {
  id: string
  word: string
  options: string[]
}

export interface WordSprintRound {
  roundId: string
  durationSec: number
  questions: WordSprintQuestion[]
}

export interface WordSprintAnswer {
  id: string
  choice: number | null
  ms: number
}

export interface PhraseMatchRound {
  roundId: string
  durationSec: number
  situations: { id: string; text: string }[]
  phrases: { id: string; text: string }[]
}

export interface GameResult {
  score: number
  correct: number
  total: number
  personalBest: number
  rank: number | null
  isPersonalBest: boolean
}

export interface LeaderboardEntry {
  rank: number
  displayName: string
  score: number
  isYou: boolean
}

export interface Leaderboard {
  period: string
  entries: LeaderboardEntry[]
  you: { rank: number; score: number } | null
}

export interface Challenge {
  id: string
  title: string
  description: string
  goal: number
  progress: number
  endsAt: string
  participants: number
}

export interface FeedItem {
  displayName: string
  kind: string
  text: string
  at: string
}

/* ------------------------------------------------------------------ progress */

export interface TrendPoint {
  date: string
  wordsSpoken: number
  errorsPer100: number
  practiceDone: number | boolean
}

export interface Progress {
  streak: Streak
  totals: {
    practiceSessions: number
    voiceSessions: number
    minutesSpoken: number
    wordsSpoken: number
    articlesRead: number
    reviews: number
  }
  errors: { per100Words: number; byType: Record<string, number> }
  trend: TrendPoint[]
  vocab: { learning: number; mastered: number; due: number }
  quiz: { accuracy: number }
  reading: { latestWpm: number | null; history: { date: string; wpm: number }[] }
  writing: { avgScore: number | null }
  level: { current: number | null; onboarding: number | null }
  games: { wordSprintBest: number | null; phraseMatchBest: number | null }
}

/* ------------------------------------------------------------------ admin */

export interface AdminLearning {
  users: { total: number; byPlan: Record<string, number>; onboarded: number }
  practice: { started7d: number; completed7d: number; stepDone: Partial<Record<StepKey, number>> }
  games: { rounds7d: number }
  content: { articles: number; lessons: number; words: number; scenarios: number }
}

export interface DifficultyRow {
  itemId: string
  kind: string
  title: string
  tag: number
  attempts: number
  accuracy: number
  avgMs: number
  suggested: number
  override: number | null
}

export interface AdminUserRow {
  userId: string
  email: string
  displayName: string
  plan: Plan
  proUntil: string | null
  level: number | null
  role: string
  lastLoginAt: string | null
}

/* ------------------------------------------------------------------ voice (3.5) */

export type VoiceMode = 'free' | 'practice' | 'scenario' | 'assessment'

export interface VocabSuggestion {
  type: 'vocabulary' | 'phrasal_verb' | 'phrase'
  original: string
  suggestion: string
  explanation: string
}
