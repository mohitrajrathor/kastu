import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import LessonsPage from '../pages/LessonsPage'
import LessonPage from '../pages/LessonPage'
import { mockFetch, renderWithShell } from './learnHelpers'

const LESSON = {
  id: 'introductions',
  title: 'Introducing yourself and others',
  function: 'introductions',
  difficulty: 1,
  summary: 'How to introduce yourself and the people with you.',
  tags: ['social'],
  keyPhrases: [{ id: 'kp1', phrase: 'Nice to meet you.', use: 'when you meet someone for the first time', register: 'neutral', example: 'Hi, I’m Priya. Nice to meet you.' }],
  structures: [{ pattern: 'This is + name', explanation: 'Use it to introduce someone nearby.', examples: ['This is Arjun, my manager.'] }],
  dialogue: [
    { speaker: 'Asha', line: 'Ravi, this is Meera from design.' },
    { speaker: 'Ravi', line: 'Hello Meera, good to meet you.' },
  ],
  commonMistakes: [{ wrong: 'I am introducing you Ravi.', right: 'Let me introduce you to Ravi.', why: 'Introduce takes "to" before the person.' }],
  speakingPrompts: ['Introduce yourself as you would at a job interview.'],
  exercises: [
    { id: 'ex1', type: 'mcq', question: 'Which is the most natural?', options: ['Meet my.', 'This is Ravi.', 'Here Ravi.', 'Ravi is this.'] },
    { id: 'ex2', type: 'fill', sentence: 'I’d like you to ___ my colleague.' },
  ],
}

describe('lessons', () => {
  beforeEach(() => localStorage.setItem('kastu_token', 'tok'))
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
    window.history.replaceState(null, '', '/')
  })

  it('lists lessons and opens one', async () => {
    mockFetch({
      'GET /api/lessons': [
        { id: 'opinions', title: 'Giving opinions', function: 'opinions', difficulty: 3, summary: 'Say what you think.', tags: [] },
        { id: 'introductions', title: 'Introductions', function: 'introductions', difficulty: 1, summary: 'Meet people.', tags: ['social'] },
      ],
    })
    renderWithShell(<LessonsPage params={{}} />)
    expect(await screen.findByText('Giving opinions')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: 'Easiest first' }))
    const titles = screen.getAllByRole('button', { name: /Open lesson/ }).map((b) => b.textContent)
    expect(titles[0]).toContain('Introductions')
    fireEvent.click(screen.getByRole('button', { name: /Introductions/ }))
    expect(window.location.pathname).toBe('/lessons/introductions')
  })

  it('renders every section and checks exercises instantly', async () => {
    const { calls } = mockFetch({
      'GET /api/lessons/introductions': LESSON,
      'POST /api/lessons/introductions/exercises/ex1': (body) =>
        (body as { answer: number }).answer === 1 ? { correct: true, explanation: 'This is + name.' } : { correct: false, explanation: 'Try the pattern.' },
      'POST /api/lessons/introductions/exercises/ex2': { correct: true, explanation: 'Meet fits here.' },
    })
    renderWithShell(<LessonPage params={{ id: 'introductions' }} />)

    expect(await screen.findByRole('heading', { name: 'Introducing yourself and others' })).toBeInTheDocument()
    expect(screen.getByText('Nice to meet you.')).toBeInTheDocument()
    expect(screen.getByText('neutral')).toBeInTheDocument()
    expect(screen.getByText('This is + name')).toBeInTheDocument()
    expect(screen.getByText('Ravi, this is Meera from design.')).toBeInTheDocument()
    expect(screen.getByText('Let me introduce you to Ravi.')).toBeInTheDocument()
    expect(screen.getByText('Introduce yourself as you would at a job interview.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Practise this in a scenario/ })).toHaveAttribute('href', '/scenarios')

    // MCQ: wrong first, then right
    fireEvent.click(screen.getByRole('radio', { name: /Meet my\./ }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Check' })[0])
    expect(await screen.findByText('Not quite. Try again.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: /This is Ravi\./ }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Check' })[0])
    expect(await screen.findByText('That’s right.')).toBeInTheDocument()

    // fill
    fireEvent.change(screen.getByLabelText(/Fill the gap/), { target: { value: ' meet ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Check' }))
    expect(await screen.findByText('Meet fits here.')).toBeInTheDocument()

    const posts = calls.filter((c) => c.method === 'POST')
    expect(posts.map((c) => c.body)).toEqual([{ answer: 0 }, { answer: 1 }, { answer: 'meet' }])
  })

  it('shows a not-found state', async () => {
    mockFetch({})
    renderWithShell(<LessonPage params={{ id: 'nope' }} />)
    expect(await screen.findByText('We couldn’t find that lesson')).toBeInTheDocument()
    await waitFor(() => expect(screen.getAllByRole('link', { name: 'All lessons' }).length).toBe(2))
  })
})
