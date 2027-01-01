import { useState, type FormEvent } from 'react'
import { Crown, LogOut } from 'lucide-react'
import type { Profile } from '../types/learning'
import { levelLabel, updateProfile } from '../lib/learning'
import { useShell } from '../components/shell/ShellContext'
import { ErrorState, Link, LoadingBlock, Page, PageHeader } from '../components/learn/ui'
import { ShareWithAI } from '../components/learn/ShareWithAI'
import { cn } from '../lib/utils'

function formatDate(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

function NameForm({ profile, onSaved }: { profile: Profile; onSaved: (p: Profile) => void }) {
  const [name, setName] = useState(profile.displayName)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const trimmed = name.trim()
    setSaved(false)
    if (trimmed.length < 2 || trimmed.length > 30) {
      setError('Your name needs 2 to 30 characters.')
      return
    }
    setError(null)
    setBusy(true)
    try {
      const p = await updateProfile({ displayName: trimmed })
      onSaved(p)
      setName(p.displayName)
      setSaved(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We couldn’t save that.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <label htmlFor="display-name" className="mb-1.5 block text-sm font-bold text-slate-deep">
        Display name
      </label>
      <p className="mb-2 text-xs text-slate-soft">Shown on leaderboards and the community feed.</p>
      <div className="flex flex-wrap gap-2">
        <input
          id="display-name"
          value={name}
          maxLength={40}
          onChange={(e) => {
            setName(e.target.value)
            setSaved(false)
          }}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? 'display-name-error' : undefined}
          className="min-w-0 flex-1 rounded-2xl border border-line bg-white px-4 py-2.5 text-sm text-slate-deep"
        />
        <button type="submit" disabled={busy} className="btn-primary px-5 py-2.5 text-sm">
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
      {error && (
        <p id="display-name-error" role="alert" className="mt-2 text-sm font-semibold text-error">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="mt-2 text-sm font-semibold text-moss">
          Saved.
        </p>
      )}
    </form>
  )
}

function CommunityToggle({ profile, onSaved }: { profile: Profile; onSaved: (p: Profile) => void }) {
  const [on, setOn] = useState(profile.showInCommunity)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const toggle = async () => {
    const next = !on
    setOn(next)
    setBusy(true)
    setError(null)
    try {
      onSaved(await updateProfile({ showInCommunity: next }))
    } catch (err) {
      setOn(!next)
      setError(err instanceof Error ? err.message : 'We couldn’t save that.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div>
      <div className="flex items-center justify-between gap-4">
        <div>
          <p id="community-label" className="text-sm font-bold text-slate-deep">
            Show me in the community
          </p>
          <p className="text-xs text-slate-soft">Your name and scores appear on leaderboards and in the feed.</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby="community-label"
          disabled={busy}
          onClick={toggle}
          className={cn('relative h-7 w-12 shrink-0 rounded-full transition-colors', on ? 'bg-moss' : 'bg-line')}
        >
          <span
            aria-hidden="true"
            className={cn('absolute top-1 h-5 w-5 rounded-full bg-white shadow-soft transition-transform', on ? 'translate-x-6' : 'translate-x-1')}
          />
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm font-semibold text-error">
          {error}
        </p>
      )}
    </div>
  )
}

export default function SettingsPage() {
  const { profile, profileStatus, refreshProfile, setProfile, signOut, user } = useShell()
  return (
    <Page>
      <PageHeader eyebrow="Settings" title="Your account" subtitle={user.email} />
      {!profile ? (
        profileStatus === 'error' ? (
          <ErrorState message="We couldn’t load your profile." onRetry={refreshProfile} />
        ) : (
          <LoadingBlock label="Loading your settings…" />
        )
      ) : (
        <div className="space-y-5">
          <section className="card space-y-6 p-5 sm:p-6" aria-label="Profile">
            <NameForm profile={profile} onSaved={setProfile} />
            <div className="border-t border-line pt-5">
              <CommunityToggle profile={profile} onSaved={setProfile} />
            </div>
          </section>

          <section className="card p-5 sm:p-6" aria-label="Plan and level">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="flex items-center gap-2 text-sm font-bold text-slate-deep">
                  <Crown className="h-4 w-4 text-ember-ink" aria-hidden="true" />
                  {profile.isPro ? `Pro${profile.proUntil ? ` until ${formatDate(profile.proUntil)}` : ''}` : 'Free plan'}
                </p>
                <p className="mt-0.5 text-xs text-slate-soft">
                  {profile.isPro
                    ? 'Full-length tutor sessions and scenarios.'
                    : `${Math.round(profile.limits.freeVoiceSecondsPerDay / 60)} minutes of voice tutor a day.`}
                </p>
              </div>
              {!profile.isPro && (
                <Link href="/pro" className="btn-secondary px-4 py-2 text-sm">
                  {profile.trialAvailable ? 'Try Pro free for 7 days' : 'See Pro'}
                </Link>
              )}
            </div>
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
              <p className="text-sm text-slate">
                <span className="font-bold text-slate-deep">Level:</span> {profile.level == null ? 'Not set yet' : `${profile.level} · ${levelLabel(profile.level)}`}
              </p>
              <Link href="/onboarding" className="btn-secondary px-4 py-2 text-sm">
                {profile.onboarded ? 'Retake the check-in' : 'Take the check-in'}
              </Link>
            </div>
          </section>

          <ShareWithAI />

          <button type="button" onClick={signOut} className="btn-secondary px-5 py-2.5 text-sm hover:border-error hover:text-error">
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Sign out
          </button>
        </div>
      )}
    </Page>
  )
}
