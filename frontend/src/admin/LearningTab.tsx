/**
 * Admin → Learning: the practice funnel, a user search with a plan editor, and
 * the difficulty recalibration table (contract 3.3 Admin).
 */
import { useState, type FormEvent } from 'react'
import { AlertTriangle, Check, RefreshCw, Search } from 'lucide-react'
import type { AdminUserRow, DifficultyRow, Plan } from '../types/learning'
import { STEP_KEYS } from '../types/learning'
import {
  getAdminDifficulty,
  getAdminLearning,
  levelLabel,
  searchAdminUsers,
  setAdminDifficulty,
  setAdminUserPlan,
} from '../lib/learning'
import { useAsync } from '../hooks/useAsync'
import { cn } from '../lib/utils'
import { Card } from './sections'
import { BarList } from './charts'
import { formatCount, formatDateTime, formatMs } from './format'

const STEP_LABELS: Record<string, string> = {
  vocab: 'Vocabulary',
  phrases: 'Phrases',
  read: 'Read',
  comprehension: 'Comprehension',
  summary: 'Summary',
  voice: 'Voice',
  quiz: 'Quiz',
  game: 'Game',
}

function ErrorRow({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-error/30 bg-error-soft px-4 py-3 text-sm text-slate-deep">
      <AlertTriangle className="h-4 w-4 shrink-0 text-error" aria-hidden="true" />
      <span className="flex-1">{message}</span>
      <button type="button" className="btn-secondary px-3 py-1.5 text-xs" onClick={onRetry}>
        Try again
      </button>
    </div>
  )
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card flex flex-col gap-1 p-4">
      <p className="text-xs font-bold text-slate-soft">{label}</p>
      <p className="text-2xl font-bold tracking-tight text-slate-deep">{value}</p>
      {sub && <p className="text-xs text-slate-soft">{sub}</p>}
    </div>
  )
}

function Funnel() {
  const state = useAsync(getAdminLearning)
  if (state.status === 'error') return <ErrorRow message={`Couldn’t load the learning numbers. ${state.error.message}`} onRetry={state.reload} />
  const d = state.data
  if (!d) return <div className="h-40 animate-pulse rounded-3xl bg-sand/80" role="status" aria-label="Loading learning numbers" />
  const plans = Object.entries(d.users.byPlan)
    .map(([p, n]) => `${formatCount(n)} ${p}`)
    .join(' · ')
  const completion = d.practice.started7d > 0 ? Math.round((d.practice.completed7d / d.practice.started7d) * 100) : 0
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Learners" value={formatCount(d.users.total)} sub={plans || undefined} />
        <Tile label="Onboarded" value={formatCount(d.users.onboarded)} sub={d.users.total ? `${Math.round((d.users.onboarded / d.users.total) * 100)}% of learners` : undefined} />
        <Tile label="Practice, 7 days" value={`${formatCount(d.practice.completed7d)} / ${formatCount(d.practice.started7d)}`} sub={`completed / started · ${completion}%`} />
        <Tile label="Game rounds, 7 days" value={formatCount(d.games.rounds7d)} />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card title="Step funnel" subtitle="Sessions that finished each step in the last 7 days, in order.">
          <BarList
            label="Practice steps completed"
            rows={STEP_KEYS.map((k) => ({ key: k, label: STEP_LABELS[k] ?? k, value: d.practice.stepDone[k] ?? 0 }))}
            format={formatCount}
            emptyLabel="No practice steps finished in the last 7 days."
          />
        </Card>
        <Card title="Content">
          <dl className="grid grid-cols-2 gap-3 text-sm">
            {(
              [
                ['Articles', d.content.articles],
                ['Lessons', d.content.lessons],
                ['Words', d.content.words],
                ['Scenarios', d.content.scenarios],
              ] as const
            ).map(([label, n]) => (
              <div key={label} className="rounded-2xl bg-cream px-3 py-2.5">
                <dt className="text-xs font-bold text-slate-soft">{label}</dt>
                <dd className="text-xl font-bold text-slate-deep">{formatCount(n)}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>
    </div>
  )
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error'

function PlanEditor({ row }: { row: AdminUserRow }) {
  const [plan, setPlan] = useState<Plan>(row.plan)
  const [until, setUntil] = useState(row.proUntil ? row.proUntil.slice(0, 10) : '')
  const [save, setSave] = useState<SaveState>('idle')
  const [error, setError] = useState('')

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setSave('saving')
    try {
      await setAdminUserPlan(row.userId, plan, plan === 'pro' ? (until ? `${until}T23:59:59+05:30` : null) : null)
      setSave('saved')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed')
      setSave('error')
    }
  }
  const who = row.displayName || row.email
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <select
        aria-label={`Plan for ${who}`}
        value={plan}
        onChange={(e) => {
          setPlan(e.target.value as Plan)
          setSave('idle')
        }}
        className="rounded-full border border-line bg-white px-2.5 py-1 text-xs font-bold text-slate-deep"
      >
        <option value="free">free</option>
        <option value="pro">pro</option>
      </select>
      {plan === 'pro' && (
        <input
          type="date"
          aria-label={`Pro until for ${who}`}
          value={until}
          onChange={(e) => {
            setUntil(e.target.value)
            setSave('idle')
          }}
          className="rounded-full border border-line bg-white px-2.5 py-1 text-xs text-slate-deep"
        />
      )}
      <button type="submit" disabled={save === 'saving'} className="btn-secondary px-3 py-1 text-xs" aria-label={`Save plan for ${who}`}>
        {save === 'saving' ? 'Saving…' : 'Save'}
      </button>
      {save === 'saved' && (
        <span className="inline-flex items-center gap-1 text-xs font-bold text-moss" role="status">
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
          Saved
        </span>
      )}
      {save === 'error' && (
        <span className="text-xs font-bold text-error" role="alert">
          {error}
        </span>
      )}
    </form>
  )
}

function Users() {
  const [draft, setDraft] = useState('')
  const [query, setQuery] = useState('')
  const state = useAsync(() => searchAdminUsers(query), query)
  return (
    <Card
      title="Learners and plans"
      subtitle="Search by email or name (up to 50 results). Set a plan by hand; there are no payments yet."
      action={
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault()
            if (draft.trim() === query) state.reload()
            else setQuery(draft.trim())
          }}
          className="flex items-center gap-2"
        >
          <input
            type="search"
            aria-label="Search learners"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="email or name"
            className="w-40 rounded-full border border-line bg-white px-3 py-1.5 text-xs text-slate-deep sm:w-56"
          />
          <button type="submit" className="btn-secondary px-3 py-1.5 text-xs">
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            Search
          </button>
        </form>
      }
    >
      {state.status === 'error' ? (
        <ErrorRow message={state.error.message} onRetry={state.reload} />
      ) : !state.data ? (
        <div className="h-24 animate-pulse rounded-2xl bg-sand/70" role="status" aria-label="Loading learners" />
      ) : state.data.length === 0 ? (
        <p className="rounded-2xl bg-sand/50 px-4 py-6 text-center text-sm text-slate-soft">No learners match “{query}”.</p>
      ) : (
        <div className={cn('overflow-x-auto', state.status === 'loading' && 'opacity-60')}>
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead>
              <tr className="border-b border-line text-xs font-bold text-slate-soft">
                <th className="py-2 pr-3 font-bold">Learner</th>
                <th className="py-2 pr-3 font-bold">Role</th>
                <th className="py-2 pr-3 font-bold">Level</th>
                <th className="py-2 pr-3 font-bold">Last login</th>
                <th className="py-2 font-bold">Plan</th>
              </tr>
            </thead>
            <tbody>
              {state.data.map((u) => (
                <tr key={u.userId} className="border-b border-line/60 align-middle">
                  <td className="py-2.5 pr-3">
                    <span className="block font-semibold text-slate-deep">{u.displayName || '—'}</span>
                    <span className="block text-xs text-slate-soft">{u.email}</span>
                  </td>
                  <td className="py-2.5 pr-3 text-slate">
                    {u.role}
                    {u.role !== 'user' && <span className="ml-1 text-[11px] font-bold text-moss">· always Pro</span>}
                  </td>
                  <td className="py-2.5 pr-3 text-slate">{levelLabel(u.level)}</td>
                  <td className="py-2.5 pr-3 text-xs text-slate-soft">{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : 'never'}</td>
                  <td className="py-2.5">
                    <PlanEditor row={u} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

function Difficulty() {
  const [draft, setDraft] = useState('20')
  const [minAttempts, setMinAttempts] = useState(20)
  const state = useAsync(() => getAdminDifficulty(minAttempts), String(minAttempts))
  const [applied, setApplied] = useState<Record<string, number>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const apply = async (row: DifficultyRow) => {
    setBusy(row.itemId)
    setError(null)
    try {
      await setAdminDifficulty(row.itemId, row.suggested)
      setApplied((a) => ({ ...a, [row.itemId]: row.suggested }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t apply that change.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card
      title="Difficulty recalibration"
      subtitle="Suggested difficulty from real answers. Highlighted rows disagree with the authored tag. Apply stores an override; the JSON files are never rewritten."
      action={
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const n = Math.max(1, Math.round(Number(draft) || 1))
            if (n === minAttempts) state.reload()
            else setMinAttempts(n)
          }}
          className="flex items-center gap-2"
        >
          <label className="flex items-center gap-1.5 text-xs font-bold text-slate">
            Min attempts
            <input
              type="number"
              min={1}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="w-16 rounded-full border border-line bg-white px-2.5 py-1 text-xs text-slate-deep"
            />
          </label>
          <button type="submit" className="btn-secondary px-3 py-1.5 text-xs" aria-label="Reload difficulty table">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </form>
      }
    >
      {error && (
        <p role="alert" className="mb-3 text-sm font-semibold text-error">
          {error}
        </p>
      )}
      {state.status === 'error' ? (
        <ErrorRow message={state.error.message} onRetry={state.reload} />
      ) : !state.data ? (
        <div className="h-24 animate-pulse rounded-2xl bg-sand/70" role="status" aria-label="Loading difficulty table" />
      ) : state.data.length === 0 ? (
        <p className="rounded-2xl bg-sand/50 px-4 py-6 text-center text-sm text-slate-soft">
          No items have {minAttempts}+ attempts yet. Suggestions appear once learners have answered enough.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] text-left text-sm">
            <thead>
              <tr className="border-b border-line text-xs font-bold text-slate-soft">
                <th className="py-2 pr-3 font-bold">Item</th>
                <th className="py-2 pr-3 font-bold">Kind</th>
                <th className="py-2 pr-3 text-right font-bold">Tag</th>
                <th className="py-2 pr-3 text-right font-bold">Attempts</th>
                <th className="py-2 pr-3 text-right font-bold">Accuracy</th>
                <th className="py-2 pr-3 text-right font-bold">Avg time</th>
                <th className="py-2 pr-3 text-right font-bold">Suggested</th>
                <th className="py-2 pr-3 text-right font-bold">Override</th>
                <th className="py-2 font-bold">
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {state.data.map((r) => {
                const override = applied[r.itemId] ?? r.override
                const differs = r.suggested !== r.tag
                const done = override === r.suggested
                return (
                  <tr key={r.itemId} className={cn('border-b border-line/60', differs && 'bg-gold-soft/60')} data-differs={differs || undefined}>
                    <td className="py-2 pr-3">
                      <span className="block font-semibold text-slate-deep">{r.title}</span>
                      <span className="block text-xs text-slate-soft">{r.itemId}</span>
                    </td>
                    <td className="py-2 pr-3 text-slate">{r.kind}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{r.tag}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{formatCount(r.attempts)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{Math.round(r.accuracy * 100)}%</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{formatMs(r.avgMs)}</td>
                    <td className={cn('py-2 pr-3 text-right font-bold tabular-nums', differs ? 'text-ember-ink' : 'text-slate')}>{r.suggested}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{override ?? '—'}</td>
                    <td className="py-2 text-right">
                      <button
                        type="button"
                        className="btn-secondary px-3 py-1 text-xs"
                        disabled={done || busy === r.itemId}
                        onClick={() => void apply(r)}
                        aria-label={`Apply difficulty ${r.suggested} to ${r.title}`}
                      >
                        {done ? 'Applied' : busy === r.itemId ? 'Applying…' : 'Apply'}
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

export default function LearningTab() {
  return (
    <div className="space-y-8">
      <section aria-labelledby="funnel-h" className="space-y-4">
        <h2 id="funnel-h" className="font-display text-2xl font-semibold text-slate-deep">
          Learning funnel
        </h2>
        <Funnel />
      </section>
      <Users />
      <Difficulty />
    </div>
  )
}
