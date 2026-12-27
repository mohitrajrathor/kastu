import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Dashboard } from '../components/Dashboard'
import { jsonResponse } from './mocks'

const user = { userId: 'u1', email: 'asha.k@example.com' }

describe('Dashboard', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('greets the learner and renders topic cards with difficulty', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse([
          { id: 'daily-life', title: 'Daily Life', description: 'Your day.', difficulty: 'Beginner', promptContext: '' },
          { id: 'tech-innovation', title: 'Technology', description: 'AI.', difficulty: 'Advanced', promptContext: '' },
        ]),
      ),
    )
    const onSelect = vi.fn()
    render(<Dashboard user={user} onSelectTopic={onSelect} />)

    expect(screen.getByText(/, Asha$/)).toBeInTheDocument()
    expect(await screen.findByText('Daily Life')).toBeInTheDocument()
    expect(screen.getByText('Advanced')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Technology/ }))
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'tech-innovation' }))
  })

  it('shows a warm empty state with retry when topics fail to load', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({}, 500))
    vi.stubGlobal('fetch', fetchMock)
    render(<Dashboard user={user} onSelectTopic={vi.fn()} />)

    expect(await screen.findByText('The forest is a little quiet')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Try again/ }))
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
