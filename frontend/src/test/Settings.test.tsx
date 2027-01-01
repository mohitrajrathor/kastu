import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import SettingsPage from '../pages/SettingsPage'
import ProPage from '../pages/ProPage'
import { makeProfile, mockFetch, renderWithShell } from './learnHelpers'
import { jsonResponse } from './mocks'

describe('SettingsPage', () => {
  beforeEach(() => localStorage.setItem('kastu_token', 'tok'))
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
    window.history.replaceState(null, '', '/')
  })

  it('validates and saves the display name', async () => {
    const { calls } = mockFetch({
      'PATCH /api/me/profile': (body) => makeProfile({ displayName: (body as { displayName: string }).displayName }),
    })
    const { shell } = renderWithShell(<SettingsPage params={{}} />)
    const input = screen.getByLabelText('Display name')
    expect(input).toHaveValue('Asha')

    fireEvent.change(input, { target: { value: ' A ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('alert')).toHaveTextContent('2 to 30 characters')
    expect(calls).toHaveLength(0)

    fireEvent.change(input, { target: { value: '  Asha Kulkarni ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Saved.')).toBeInTheDocument()
    expect(calls[0]).toMatchObject({ method: 'PATCH', body: { displayName: 'Asha Kulkarni' } })
    expect(shell.setProfile).toHaveBeenCalledWith(expect.objectContaining({ displayName: 'Asha Kulkarni' }))
  })

  it('toggles show-in-community and rolls back on failure', async () => {
    let fail = false
    const { calls } = mockFetch({
      'PATCH /api/me/profile': (body) =>
        fail ? jsonResponse({ detail: 'nope' }, 500) : makeProfile({ showInCommunity: (body as { showInCommunity: boolean }).showInCommunity }),
    })
    renderWithShell(<SettingsPage params={{}} />)
    const sw = screen.getByRole('switch', { name: 'Show me in the community' })
    expect(sw).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(sw)
    expect(sw).toHaveAttribute('aria-checked', 'false')
    await waitFor(() => expect(calls[0]?.body).toEqual({ showInCommunity: false }))
    await waitFor(() => expect(sw).not.toBeDisabled())

    fail = true
    fireEvent.click(sw)
    expect(await screen.findByRole('alert')).toHaveTextContent('nope')
    expect(sw).toHaveAttribute('aria-checked', 'false')
  })

  it('shows plan, retake link, share card and signs out', () => {
    mockFetch({})
    const { shell } = renderWithShell(<SettingsPage params={{}} />)
    expect(screen.getByText('Free plan')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Try Pro free for 7 days' })).toHaveAttribute('href', '/pro')
    expect(screen.getByRole('link', { name: 'Retake the check-in' })).toHaveAttribute('href', '/onboarding')
    expect(screen.getByText('Connect your progress to Claude or ChatGPT.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(shell.signOut).toHaveBeenCalled()
  })
})

describe('ProPage', () => {
  beforeEach(() => localStorage.setItem('kastu_token', 'tok'))
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('compares plans and starts the trial', async () => {
    const pro = makeProfile({ plan: 'pro', isPro: true, proUntil: '2027-01-08T00:00:00Z', trialAvailable: false })
    const { calls } = mockFetch({ 'POST /api/me/trial': pro })
    const { shell } = renderWithShell(<ProPage params={{}} />)
    expect(screen.getByRole('table', { name: 'Free and Pro compared' })).toBeInTheDocument()
    expect(screen.getByText('3 min a day')).toBeInTheDocument()
    expect(screen.getByText(/Pro pricing coming soon/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Start 7-day free trial' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Your 7-day trial has started')
    expect(calls[0]).toMatchObject({ method: 'POST', path: '/api/me/trial' })
    expect(shell.setProfile).toHaveBeenCalledWith(pro)
  })

  it('explains a used trial (409)', async () => {
    mockFetch({ 'POST /api/me/trial': jsonResponse({ detail: 'Trial already used' }, 409) })
    renderWithShell(<ProPage params={{}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Start 7-day free trial' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('already used your free trial')
  })

  it('shows the Pro end date and no trial button for Pro users', () => {
    mockFetch({})
    renderWithShell(<ProPage params={{}} />, { profile: makeProfile({ isPro: true, plan: 'pro', proUntil: '2027-02-01T00:00:00Z' }) })
    expect(screen.getByText(/You’re on Pro until/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start 7-day free trial' })).toBeNull()
  })
})
