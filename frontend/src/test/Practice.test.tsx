import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import PracticePage from '../pages/PracticePage'
import { makeProfile, mockFetch, renderWithShell } from './learnHelpers'
import { ARTICLE, makeSession } from './practiceFixtures'

function pick(question: number, option: RegExp) {
  const group = screen.getByRole('radiogroup', { name: `Question ${question}` })
  fireEvent.click(within(group).getByRole('radio', { name: option }))
}

describe('PracticePage', () => {
  beforeEach(() => localStorage.setItem('kastu_token', 'tok'))
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('walks through vocab, phrases, reading, comprehension and summary', async () => {
    const { calls } = mockFetch({
      'GET /api/practice/p1': makeSession(0),
      'GET /api/articles/upi': ARTICLE,
      'POST /api/practice/p1/steps/vocab': { session: makeSession(1), result: { added: 1 } },
      'POST /api/practice/p1/steps/phrases': { session: makeSession(2), result: {} },
      'POST /api/practice/p1/steps/read': { session: makeSession(3), result: { wpm: 150 } },
      'POST /api/practice/p1/steps/comprehension': {
        session: makeSession(4),
        result: {
          score: 50,
          correct: 1,
          total: 2,
          results: [
            { id: 'q1', correct: true, correctIndex: 1, explanation: 'The first line says so.' },
            { id: 'q2', correct: false, correctIndex: 2, explanation: 'The tea stall takes a scan.' },
          ],
        },
      },
      'POST /api/practice/p1/steps/summary': {
        session: makeSession(5),
        result: {
          score: 72,
          feedback: 'Clear and short.',
          strengths: ['Covers the main idea'],
          improvements: ['Add one example'],
          betterVersion: 'UPI made small payments easy everywhere.',
        },
      },
    })
    renderWithShell(<PracticePage params={{ id: 'p1' }} />)

    // stepper
    expect(await screen.findByRole('navigation', { name: 'Practice steps' })).toBeInTheDocument()
    expect(screen.getByLabelText('Step 1, Words: current step')).toHaveAttribute('aria-current', 'step')

    // 1. vocab
    expect(await screen.findByText('found everywhere')).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('group', { name: /ubiquitous/ })).getByRole('button', { name: 'I know it' }))
    fireEvent.click(within(screen.getByRole('group', { name: /remarkable/ })).getByRole('button', { name: 'Learning' }))
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))

    // 2. phrases
    expect(await screen.findByText('at the click of a button')).toBeInTheDocument()
    expect(calls.find((c) => c.path.endsWith('/steps/vocab'))?.body).toEqual({ learning: ['upi-remarkable'], known: ['upi-ubiquitous'] })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))

    // 3. read: vocab highlighted, tap for meaning
    const word = await screen.findByRole('button', { name: 'ubiquitous: show meaning' })
    fireEvent.click(word)
    expect(screen.getByRole('tooltip')).toHaveTextContent('found everywhere')
    fireEvent.click(screen.getByRole('button', { name: /I’ve finished reading/ }))
    expect(await screen.findByText('150 words a minute')).toBeInTheDocument()
    expect(calls.find((c) => c.path.endsWith('/steps/read'))?.body).toEqual({ readingMs: expect.any(Number) })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))

    // 4. comprehension
    expect(await screen.findByText(/Where are payments common/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Check answers' })).toBeDisabled()
    pick(1, /Small shops/)
    pick(2, /Gold/)
    fireEvent.click(screen.getByRole('button', { name: 'Check answers' }))
    expect(await screen.findByText('The tea stall takes a scan.')).toBeInTheDocument()
    expect(screen.getByText('1/2')).toBeInTheDocument()
    expect(calls.find((c) => c.path.endsWith('/steps/comprehension'))?.body).toEqual({ answers: [1, 1] })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))

    // 5. summary
    const box = await screen.findByLabelText('Your summary')
    expect(screen.getByText('Photo upload coming later')).toBeInTheDocument()
    fireEvent.change(box, { target: { value: 'Too short here' } })
    expect(screen.getByRole('button', { name: 'Get feedback' })).toBeDisabled()
    fireEvent.change(box, { target: { value: 'UPI lets people in India pay small shops and tea stalls with a quick scan.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Get feedback' }))
    expect(await screen.findByText('Clear and short.')).toBeInTheDocument()
    expect(screen.getByText('Add one example')).toBeInTheDocument()
    expect(screen.getByText('UPI made small payments easy everywhere.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))

    // 6. voice
    expect(await screen.findByRole('heading', { name: 'Talk it through with kastu' })).toBeInTheDocument()
    expect(screen.getByText('2 min')).toBeInTheDocument()
  })

  it('resumes at the step the server says is active', async () => {
    mockFetch({
      'GET /api/practice/p1': makeSession(4),
      'GET /api/articles/upi': ARTICLE,
    })
    renderWithShell(<PracticePage params={{ id: 'p1' }} />)
    expect(await screen.findByRole('heading', { name: 'Say it in a few lines' })).toBeInTheDocument()
    expect(screen.getByLabelText('Step 1, Words: done')).toBeInTheDocument()
  })

  it('lets the learner skip the voice step and moves on to the quiz', async () => {
    const { calls } = mockFetch({
      'GET /api/practice/p1': makeSession(5),
      'GET /api/articles/upi': ARTICLE,
      'POST /api/practice/p1/steps/voice/skip': {
        session: makeSession(6, { steps: makeSession(6).steps.map((s) => (s.key === 'voice' ? { ...s, status: 'skipped' as const } : s)) }),
      },
      'GET /api/practice/p1/quiz': { questions: [{ id: 'z1', kind: 'vocab', prompt: 'What does “ubiquitous” mean?', options: ['rare', 'found everywhere', 'old', 'loud'], itemId: 'upi-ubiquitous' }] },
    })
    renderWithShell(<PracticePage params={{ id: 'p1' }} />, { profile: makeProfile({ limits: { freeVoiceSecondsPerDay: 180, voiceSecondsUsedToday: 180, voiceSecondsLeftToday: 0 } }) })
    expect(await screen.findByText(/used today’s free voice time/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Start the conversation/ })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: /Skip this step/ }))
    expect(await screen.findByText(/What does “ubiquitous” mean/)).toBeInTheDocument()
    expect(calls.some((c) => c.method === 'POST' && c.path === '/api/practice/p1/steps/voice/skip')).toBe(true)
    expect(screen.getByLabelText('Step 6, Talk: skipped')).toBeInTheDocument()
  })

  it('celebrates a finished session and refreshes the streak', async () => {
    localStorage.setItem('kastu_practice_learning_p1', JSON.stringify(['remarkable']))
    mockFetch({
      'GET /api/practice/p1': makeSession(8),
      'GET /api/articles/upi': ARTICLE,
    })
    const { shell } = renderWithShell(<PracticePage params={{ id: 'p1' }} />)
    expect(await screen.findByRole('heading', { name: 'Today’s practice is done' })).toBeInTheDocument()
    expect(screen.getByText('4-day streak')).toBeInTheDocument()
    expect(screen.getByText('remarkable')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open review' })).toHaveAttribute('href', '/review')
    await waitFor(() => expect(shell.refreshProfile).toHaveBeenCalled())
  })

  it('shows a friendly state for an unknown session', async () => {
    mockFetch({})
    renderWithShell(<PracticePage params={{ id: 'nope' }} />)
    expect(await screen.findByRole('heading', { name: 'We couldn’t find that practice' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open the feed' })).toHaveAttribute('href', '/feed')
  })
})
