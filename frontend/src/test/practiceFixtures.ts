import { STEP_KEYS, type Article, type ArticleCard, type PracticeSession, type StepKey } from '../types/learning'

const TITLES: Record<StepKey, string> = {
  vocab: 'Words',
  phrases: 'Phrases',
  read: 'Read',
  comprehension: 'Questions',
  summary: 'Summary',
  voice: 'Talk',
  quiz: 'Quiz',
  game: 'Game',
}

/** A session whose first `done` steps are done and the next one active. */
export function makeSession(done: number, patch: Partial<PracticeSession> = {}): PracticeSession {
  const steps = STEP_KEYS.map((key, i) => ({
    key,
    title: TITLES[key],
    status: i < done ? ('done' as const) : i === done ? ('active' as const) : ('pending' as const),
    score: null,
  }))
  return {
    id: 'p1',
    articleId: 'upi',
    articleTitle: 'How UPI changed the way India pays',
    date: '2027-01-01',
    startedAt: '2027-01-01T04:00:00Z',
    completedAt: done >= 8 ? '2027-01-01T04:20:00Z' : null,
    current: done < 8 ? STEP_KEYS[done] : null,
    steps,
    ...patch,
  }
}

export const ARTICLE: Article = {
  id: 'upi',
  title: 'How UPI changed the way India pays',
  topic: 'current-affairs',
  difficulty: 2,
  readingMinutes: 3,
  summary: 'A look at everyday digital payments.',
  body: 'Payments are now ubiquitous in small shops.\n\nEven the tea stall takes a scan, which is a remarkable shift.',
  vocab: [
    { id: 'upi-ubiquitous', word: 'ubiquitous', definition: 'found everywhere', example: 'Payments are now ubiquitous.', difficulty: 4 },
    { id: 'upi-remarkable', word: 'remarkable', definition: 'worth noticing', example: 'A remarkable shift.', difficulty: 2 },
  ],
  phrases: [{ id: 'upi-p1', phrase: 'at the click of a button', meaning: 'very easily', example: 'Pay at the click of a button.' }],
  comprehension: [
    { id: 'q1', type: 'mcq', question: 'Where are payments common?', options: ['Only banks', 'Small shops', 'Nowhere', 'Airports'] },
    { id: 'q2', type: 'mcq', question: 'What does the tea stall take?', options: ['Cheques', 'Gold', 'A scan', 'Nothing'] },
  ],
  discussionPrompts: ['Have you paid with UPI?'],
  lessonIds: [],
  tags: ['economy'],
}

export function makeCard(id: string, patch: Partial<ArticleCard> = {}): ArticleCard {
  return {
    id,
    title: `Article ${id}`,
    topic: 'management',
    difficulty: 3,
    readingMinutes: 4,
    summary: `Summary of ${id}`,
    tags: [],
    recommended: false,
    completed: false,
    ...patch,
  }
}
