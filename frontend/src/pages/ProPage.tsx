import { useState } from 'react'
import { Check, Crown, Minus } from 'lucide-react'
import { errorStatus, startTrial } from '../lib/learning'
import { useShell } from '../components/shell/ShellContext'
import { Link, Page, PageHeader } from '../components/learn/ui'

function formatDate(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

type Cell = boolean | string

export default function ProPage() {
  const { profile, setProfile } = useShell()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const freeMinutes = Math.round((profile?.limits.freeVoiceSecondsPerDay ?? 180) / 60)

  const rows: { label: string; free: Cell; pro: Cell }[] = [
    { label: 'Article feed and the daily practice steps', free: true, pro: true },
    { label: 'Review cards, lessons and games', free: true, pro: true },
    { label: 'Level check-in', free: true, pro: true },
    { label: 'Voice tutor', free: `${freeMinutes} min a day`, pro: '8-minute sessions' },
    { label: 'Scenario role-plays', free: `Within the ${freeMinutes} free minutes`, pro: '5-minute sessions' },
    { label: 'Free talk', free: true, pro: true },
  ]

  const begin = async () => {
    setBusy(true)
    setMessage(null)
    try {
      const p = await startTrial()
      setProfile(p)
      setMessage({ tone: 'ok', text: `Your 7-day trial has started${p.proUntil ? `. Pro until ${formatDate(p.proUntil)}` : ''}. Enjoy.` })
    } catch (err) {
      setMessage({
        tone: 'error',
        text: errorStatus(err) === 409 ? 'You’ve already used your free trial.' : err instanceof Error ? err.message : 'We couldn’t start the trial.',
      })
    } finally {
      setBusy(false)
    }
  }

  const cell = (c: Cell, label: string) =>
    c === true ? (
      <Check className="mx-auto h-4 w-4 text-moss" aria-label={`${label}: included`} />
    ) : c === false ? (
      <Minus className="mx-auto h-4 w-4 text-slate-soft" aria-label={`${label}: not included`} />
    ) : (
      <span className="text-xs font-semibold text-slate">{c}</span>
    )

  return (
    <Page>
      <PageHeader eyebrow="Plans" title="Free and Pro" subtitle="Everything to practise is free. Pro gives you longer time with the voice tutor." pose="celebrate" />

      <div className="card overflow-hidden">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Free and Pro compared</caption>
          <thead>
            <tr className="border-b border-line bg-cream/70">
              <th scope="col" className="px-4 py-3 font-bold text-slate-deep">What you get</th>
              <th scope="col" className="w-32 px-4 py-3 text-center font-bold text-slate-deep">Free</th>
              <th scope="col" className="w-32 bg-gold-soft/60 px-4 py-3 text-center font-bold text-slate-deep">
                <span className="inline-flex items-center gap-1">
                  <Crown className="h-3.5 w-3.5 text-ember-ink" aria-hidden="true" /> Pro
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className="border-b border-line/70 last:border-0">
                <th scope="row" className="px-4 py-3 font-semibold text-slate-deep">{r.label}</th>
                <td className="px-4 py-3 text-center">{cell(r.free, `Free, ${r.label}`)}</td>
                <td className="bg-gold-soft/30 px-4 py-3 text-center">{cell(r.pro, `Pro, ${r.label}`)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="card mt-5 flex flex-col items-start gap-3 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6" aria-label="Start Pro">
        <div>
          {profile?.isPro ? (
            <p className="font-display text-xl font-semibold text-slate-deep">
              You’re on Pro{profile.proUntil ? ` until ${formatDate(profile.proUntil)}` : ''}.
            </p>
          ) : (
            <p className="font-display text-xl font-semibold text-slate-deep">Try Pro free for 7 days</p>
          )}
          <p className="mt-0.5 text-sm text-slate-soft">Pro pricing coming soon. No card needed for the trial.</p>
        </div>
        {!profile?.isPro &&
          (profile?.trialAvailable === false ? (
            <p className="text-sm font-semibold text-slate">You’ve already used your free trial.</p>
          ) : (
            <button type="button" onClick={begin} disabled={busy || !profile} className="btn-primary px-5 py-2.5 text-sm">
              {busy ? 'Starting…' : 'Start 7-day free trial'}
            </button>
          ))}
      </section>
      {message && (
        <p role={message.tone === 'error' ? 'alert' : 'status'} className={`mt-3 text-sm font-semibold ${message.tone === 'error' ? 'text-error' : 'text-moss'}`}>
          {message.text}
        </p>
      )}
      {profile?.isPro && (
        <p className="mt-4 text-sm">
          <Link href="/feed" className="font-bold text-ember-ink hover:underline">
            Pick an article and practise
          </Link>
        </p>
      )}
    </Page>
  )
}
