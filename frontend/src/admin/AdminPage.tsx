import { lazy, Suspense, useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { AlertTriangle, ArrowLeft, LogIn, Radio, RefreshCw, ShieldAlert } from 'lucide-react'
import type { User } from '../types'
import type { AdminOverview } from '../types/admin'
import { ApiError, fetchAdminOverview } from './api'
import { navigate } from '../lib/router'
import { cn } from '../lib/utils'
import { Mascot } from '../components/Mascot'
import { useNow } from './clock'
import { formatAgo, formatDateTime, formatDay } from './format'
import {
  CostSection,
  ErrorTypesCard,
  KeysSection,
  KpiRow,
  LatencyCard,
  ModelsTable,
  ReliabilityCard,
  TopicsCard,
  Trends,
} from './sections'

const LearningTab = lazy(() => import('./LearningTab'))

const RANGES = [7, 14, 30] as const
type RangeDays = (typeof RANGES)[number]
const AUTO_REFRESH_MS = 60_000

interface AdminPageProps {
  user: User | null
  onSignIn: () => void
}

function Notice({ icon, title, body, children }: { icon: ReactNode; title: string; body: ReactNode; children?: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center px-5 py-16 text-center">
      <div className="card flex w-full flex-col items-center px-6 py-10">
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-ember-soft text-ember-ink">{icon}</div>
        <h1 className="font-display text-2xl font-semibold text-slate-deep">{title}</h1>
        <div className="mt-2 max-w-sm text-sm leading-relaxed text-slate-soft">{body}</div>
        {children && <div className="mt-6 flex flex-wrap justify-center gap-2">{children}</div>}
      </div>
    </div>
  )
}

export function Forbidden({ email }: { email?: string }) {
  return (
    <Notice
      icon={<ShieldAlert className="h-6 w-6" aria-hidden="true" />}
      title="This page is for kastu admins"
      body={
        <>
          <p>
            {email ? (
              <>
                You’re signed in as <strong className="font-bold text-slate">{email}</strong>, which doesn’t have admin access.
              </>
            ) : (
              'Your account doesn’t have admin access.'
            )}
          </p>
          <p className="mt-2">If you think that’s a mistake, ask whoever runs this kastu install. (Error 403)</p>
        </>
      }
    >
      <button type="button" className="btn-primary px-5 py-2.5 text-sm" onClick={() => navigate('/')}>
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to practice
      </button>
    </Notice>
  )
}

function SignInPrompt({ onSignIn, expired }: { onSignIn: () => void; expired?: boolean }) {
  return (
    <Notice
      icon={<LogIn className="h-6 w-6" aria-hidden="true" />}
      title="Sign in to view the admin dashboard"
      body={expired ? 'Your session has expired. Sign in again with an admin account to continue.' : 'The admin dashboard is only available to admin accounts.'}
    >
      <button type="button" className="btn-primary px-5 py-2.5 text-sm" onClick={onSignIn}>
        Sign in
      </button>
      <button type="button" className="btn-secondary px-5 py-2.5 text-sm" onClick={() => navigate('/')}>
        Back home
      </button>
    </Notice>
  )
}

function Skeleton() {
  const block = 'animate-pulse rounded-3xl bg-sand/80'
  return (
    <div className="space-y-4" role="status" aria-label="Loading dashboard">
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className={cn(block, 'h-28')} />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className={cn(block, 'h-64')} />
        ))}
      </div>
      <div className={cn(block, 'h-72')} />
      <span className="sr-only">Loading dashboard…</span>
    </div>
  )
}

function isEmptyInstall(d: AdminOverview): boolean {
  const k = d.kpis
  return k.sessions === 0 && k.turns === 0 && k.groqRequests === 0
}

function UpdatedAgo({ at }: { at: number | null }) {
  const now = useNow()
  if (!at) return null
  return <span>Updated {formatAgo(at, now)}</span>
}

function LiveNote({ since }: { since?: string }) {
  const now = useNow()
  if (!since) return <>counted since the server last started, and reset on every restart or deploy.</>
  return (
    <>
      counted since <time dateTime={since}>{formatDateTime(since)}</time> ({formatAgo(since, now)}), and reset on every restart or deploy.
    </>
  )
}

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; data: AdminOverview }
  | { status: 'error'; message: string; data?: AdminOverview }
  | { status: 'forbidden' }
  | { status: 'unauthorized' }

function AdminDashboard({ user, onSignIn }: { user: User; onSignIn: () => void }) {
  const [days, setDays] = useState<RangeDays>(14)
  // Bumped by the refresh button, auto-refresh and tab-return; each value is one request.
  const [reqId, setReqId] = useState(0)
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  /** which request the current `state` answers; mismatch = a fetch is in flight */
  const [settled, setSettled] = useState<{ days: number; reqId: number } | null>(null)
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [fetchedAt, setFetchedAt] = useState<number | null>(null)
  const fetchedAtRef = useRef<number>(0)
  const fetching = !settled || settled.days !== days || settled.reqId !== reqId

  const refresh = useCallback(() => setReqId((n) => n + 1), [])

  useEffect(() => {
    const ctrl = new AbortController()
    fetchAdminOverview(days, ctrl.signal)
      .then((data) => {
        const t = Date.now()
        fetchedAtRef.current = t
        setFetchedAt(t)
        setState({ status: 'ready', data })
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return
        if (err instanceof ApiError && err.status === 403) setState({ status: 'forbidden' })
        else if (err instanceof ApiError && err.status === 401) setState({ status: 'unauthorized' })
        else {
          const message = err instanceof Error ? err.message : 'Something went wrong'
          setState((prev) => ({ status: 'error', message, data: 'data' in prev ? prev.data : undefined }))
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setSettled({ days, reqId })
      })
    return () => ctrl.abort()
  }, [days, reqId])

  // Auto-refresh every 60s, paused while the tab is hidden; catch up on return.
  useEffect(() => {
    if (!autoRefresh) return
    const id = setInterval(() => {
      if (!document.hidden) refresh()
    }, AUTO_REFRESH_MS)
    const onVisible = () => {
      if (!document.hidden && Date.now() - fetchedAtRef.current >= AUTO_REFRESH_MS) refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [autoRefresh, refresh])

  if (state.status === 'forbidden') return <Forbidden email={user.email} />
  if (state.status === 'unauthorized') return <SignInPrompt onSignIn={onSignIn} expired />

  const data = state.status === 'ready' ? state.data : state.status === 'error' ? state.data : undefined

  return (
    <div className="mx-auto w-full max-w-6xl px-5 pb-20 pt-6 sm:px-8">
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow">Admin</p>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-slate-deep sm:text-4xl">Usage &amp; health</h1>
          <p className="mt-1 text-sm text-slate-soft" aria-live="polite">
            {data ? (
              <>
                {formatDay(data.range.from)} – {formatDay(data.range.to)} (UTC days) · <UpdatedAgo at={fetchedAt} />
              </>
            ) : (
              'Loading the latest numbers…'
            )}
          </p>
        </div>

        {/* One filter row, scoping everything below it. */}
        <div className="flex flex-wrap items-center gap-2">
          <div role="radiogroup" aria-label="Date range" className="inline-flex rounded-full border border-line bg-white/80 p-1">
            {RANGES.map((r) => (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={days === r}
                onClick={() => setDays(r)}
                className={cn(
                  'rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors',
                  days === r ? 'bg-slate-deep text-white' : 'text-slate hover:bg-sand',
                )}
              >
                {r} days
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={refresh}
            disabled={fetching}
            className="btn-secondary px-3.5 py-2 text-xs"
            aria-label="Refresh now"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', fetching && 'animate-spin motion-reduce:animate-none')} aria-hidden="true" />
            <span>{fetching ? 'Refreshing' : 'Refresh'}</span>
          </button>
          <label className="flex cursor-pointer items-center gap-2 rounded-full px-2 py-1.5 text-xs font-bold text-slate">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="h-3.5 w-3.5 accent-[var(--color-ember-deep)]"
            />
            Auto-refresh 60s
          </label>
        </div>
      </div>

      {state.status === 'error' && (
        <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-error/30 bg-error-soft px-4 py-3 text-sm text-slate-deep">
          <AlertTriangle className="h-4 w-4 shrink-0 text-error" aria-hidden="true" />
          <span className="flex-1">
            {data ? 'Couldn’t refresh; showing the last numbers we loaded.' : 'Couldn’t load the dashboard.'}{' '}
            <span className="text-slate-soft">{state.message}</span>
          </span>
          <button type="button" className="btn-secondary px-3 py-1.5 text-xs" onClick={refresh}>
            Try again
          </button>
        </div>
      )}

      {!data ? (
        state.status === 'loading' ? <Skeleton /> : null
      ) : (
        <div className={cn('space-y-8 transition-opacity', fetching && 'opacity-60')} aria-busy={fetching}>
          {isEmptyInstall(data) && (
            <div className="card flex flex-col items-center gap-4 p-5 text-center sm:flex-row sm:text-left">
              <Mascot pose="wave" className="h-20 w-20 shrink-0" />
              <div>
                <h2 className="font-display text-xl font-semibold text-slate-deep">All quiet in the forest</h2>
                <p className="mt-1 text-sm leading-relaxed text-slate-soft">
                  No conversations in the last {data.range.days} days yet, so the counters below read zero. They fill in
                  automatically after the first voice session (usage is flushed about once a minute).
                </p>
              </div>
            </div>
          )}

          <KpiRow data={data} />

          <section aria-labelledby="trends-h" className="space-y-4">
            <h2 id="trends-h" className="font-display text-2xl font-semibold text-slate-deep">Daily trends</h2>
            <Trends data={data} />
          </section>

          <section aria-labelledby="cost-h" className="space-y-4">
            <h2 id="cost-h" className="font-display text-2xl font-semibold text-slate-deep">Cost, usage &amp; learners</h2>
            <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[1.15fr_1fr]">
              <CostSection data={data} />
              <div className="grid min-w-0 grid-cols-1 gap-4">
                <ReliabilityCard data={data} />
                <TopicsCard data={data} />
                <ErrorTypesCard data={data} />
              </div>
            </div>
            <ModelsTable data={data} />
          </section>

          <section aria-labelledby="live-h" className="space-y-4">
            <div>
              <h2 id="live-h" className="font-display text-2xl font-semibold text-slate-deep">Live health</h2>
              <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-slate-soft">
                <Radio className="h-3.5 w-3.5 shrink-0 text-moss" aria-hidden="true" />
                <span>
                  Latency and key stats are in-process, not persisted: <LiveNote since={data.liveSince} />
                </span>
              </p>
            </div>
            <LatencyCard data={data} />
            <KeysSection data={data} />
          </section>

          <p className="text-center text-xs text-slate-soft">Generated {formatDateTime(data.generatedAt)}</p>
        </div>
      )}
    </div>
  )
}

export default function AdminPage({ user, onSignIn }: AdminPageProps) {
  if (!user) return <SignInPrompt onSignIn={onSignIn} />
  if (user.role === undefined) {
    return (
      <div className="flex flex-1 items-center justify-center py-24 text-sm font-semibold text-slate-soft" role="status">
        Checking access…
      </div>
    )
  }
  if (user.role !== 'admin') return <Forbidden email={user.email} />
  return <AdminTabs key={user.userId} user={user} onSignIn={onSignIn} />
}

type AdminTab = 'usage' | 'learning'
const TABS: { id: AdminTab; label: string }[] = [
  { id: 'usage', label: 'Usage & health' },
  { id: 'learning', label: 'Learning' },
]

function AdminTabs({ user, onSignIn }: { user: User; onSignIn: () => void }) {
  const [tab, setTab] = useState<AdminTab>('usage')
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    e.preventDefault()
    const i = TABS.findIndex((t) => t.id === tab)
    const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length]
    setTab(next.id)
    document.getElementById(`admin-tab-${next.id}`)?.focus()
  }
  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-5 pt-6 sm:px-8">
        <div role="tablist" aria-label="Admin sections" onKeyDown={onKey} className="inline-flex rounded-full border border-line bg-white/80 p-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              id={`admin-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              aria-controls={`admin-panel-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => setTab(t.id)}
              className={cn(
                'rounded-full px-4 py-1.5 text-xs font-bold transition-colors',
                tab === t.id ? 'bg-slate-deep text-white' : 'text-slate hover:bg-sand',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div role="tabpanel" id={`admin-panel-${tab}`} aria-labelledby={`admin-tab-${tab}`}>
        {tab === 'usage' ? (
          <AdminDashboard user={user} onSignIn={onSignIn} />
        ) : (
          <div className="mx-auto w-full max-w-6xl px-5 pb-20 pt-6 sm:px-8">
            <div className="mb-6">
              <p className="eyebrow">Admin</p>
              <h1 className="font-display text-3xl font-semibold tracking-tight text-slate-deep sm:text-4xl">Learning</h1>
              <p className="mt-1 text-sm text-slate-soft">Practice funnel, learner plans and difficulty recalibration.</p>
            </div>
            <Suspense fallback={<div className="h-40 animate-pulse rounded-3xl bg-sand/80" role="status" aria-label="Loading" />}>
              <LearningTab />
            </Suspense>
          </div>
        )}
      </div>
    </>
  )
}
