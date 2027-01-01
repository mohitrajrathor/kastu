import { useState } from 'react'
import { Flame, Target, Trophy, Users } from 'lucide-react'
import type { PageProps } from '../components/shell/AppShell'
import type { Challenge, FeedItem } from '../types/learning'
import { getChallenge, getCommunityFeed } from '../lib/learning'
import { useAsync } from '../hooks/useAsync'
import { ErrorState, Link, Page, PageHeader, Skeleton } from '../components/learn/ui'
import { LeaderboardPreview } from '../components/games/LeaderboardPreview'

function ago(iso: string, now: number): string {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return ''
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 60) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24)
  return d === 1 ? 'yesterday' : `${d} days ago`
}

function endsIn(iso: string, now: number): string {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return ''
  const days = Math.ceil((t - now) / 86_400_000)
  if (days <= 0) return 'Ends today'
  return days === 1 ? 'Ends tomorrow' : `Ends in ${days} days`
}

function ChallengeCard({ c, now }: { c: Challenge; now: number }) {
  const pct = c.goal > 0 ? Math.min(100, Math.round((c.progress / c.goal) * 100)) : 0
  const done = c.progress >= c.goal
  return (
    <section className="card relative overflow-hidden p-6" aria-labelledby="challenge-h">
      <div className="dawn-sky pointer-events-none absolute inset-x-0 top-0 h-32 opacity-70" aria-hidden="true" />
      <div className="relative">
        <p className="eyebrow mb-1 flex items-center gap-1.5">
          <Target className="h-3.5 w-3.5" aria-hidden="true" />
          This week’s challenge
        </p>
        <h2 id="challenge-h" className="font-display text-2xl font-semibold text-slate-deep">
          {c.title}
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-slate-soft">{c.description}</p>
        <div className="mt-5">
          <div className="mb-1.5 flex items-center justify-between text-xs font-bold text-slate">
            <span>
              {Math.min(c.progress, c.goal)} of {c.goal}
              {done && <span className="ml-2 text-moss">Done, well played</span>}
            </span>
            <span className="text-slate-soft">{endsIn(c.endsAt, now)}</span>
          </div>
          <div
            className="h-2.5 overflow-hidden rounded-full bg-sand"
            role="progressbar"
            aria-label="Challenge progress"
            aria-valuemin={0}
            aria-valuemax={c.goal}
            aria-valuenow={Math.min(c.progress, c.goal)}
          >
            <div className={done ? 'h-full rounded-full bg-moss' : 'h-full rounded-full bg-ember'} style={{ width: `${pct}%` }} />
          </div>
        </div>
        <p className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-soft">
          <Users className="h-3.5 w-3.5" aria-hidden="true" />
          {c.participants} {c.participants === 1 ? 'learner' : 'learners'} taking part
        </p>
      </div>
    </section>
  )
}

function FeedList({ items, now }: { items: FeedItem[]; now: number }) {
  if (items.length === 0) {
    return <p className="rounded-2xl bg-sand/60 px-4 py-6 text-center text-sm text-slate-soft">It’s quiet here. Streak milestones and personal bests show up as they happen.</p>
  }
  return (
    <ul className="divide-y divide-line/70">
      {items.map((it, i) => (
        <li key={`${it.at}-${i}`} className="flex items-start gap-3 py-3">
          <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ember-soft text-ember-ink">
            {it.kind.includes('streak') ? <Flame className="h-4 w-4" aria-hidden="true" /> : <Trophy className="h-4 w-4" aria-hidden="true" />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm text-slate-deep">
              <span className="font-bold">{it.displayName}</span> {it.text}
            </p>
            <p className="text-[11px] font-semibold text-slate-soft">
              <time dateTime={it.at}>{ago(it.at, now)}</time>
            </p>
          </div>
        </li>
      ))}
    </ul>
  )
}

export default function CommunityPage(_props: PageProps) {
  void _props
  const [now] = useState(() => Date.now())
  const challenge = useAsync(getChallenge)
  const feed = useAsync(getCommunityFeed)

  return (
    <Page>
      <PageHeader
        eyebrow="Community"
        title="Learning together"
        subtitle="A weekly goal everyone works on, and the latest wins from other learners."
        pose="wave"
      />
      <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
        <div className="space-y-5">
          {challenge.status === 'loading' && <Skeleton className="h-52" />}
          {challenge.status === 'error' && (
            <ErrorState title="The challenge didn’t load" message={challenge.error.message} onRetry={challenge.reload} />
          )}
          {challenge.status === 'ready' && <ChallengeCard c={challenge.data} now={now} />}

          <section className="card p-5 sm:p-6" aria-labelledby="feed-h">
            <h2 id="feed-h" className="mb-2 font-display text-lg font-semibold text-slate-deep">
              Recent wins
            </h2>
            {feed.status === 'loading' && <Skeleton className="h-40 rounded-2xl" />}
            {feed.status === 'error' && (
              <p role="alert" className="text-sm text-slate-soft">
                The feed didn’t load.{' '}
                <button type="button" onClick={feed.reload} className="font-bold text-ember-ink underline underline-offset-2">
                  Try again
                </button>
              </p>
            )}
            {feed.status === 'ready' && <FeedList items={feed.data} now={now} />}
          </section>
        </div>

        <aside className="space-y-5">
          <section className="card p-5 sm:p-6" aria-labelledby="lb-h">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 id="lb-h" className="font-display text-lg font-semibold text-slate-deep">
                Word Sprint this week
              </h2>
              <Link href="/leaderboard" className="text-xs font-bold text-ember-ink hover:underline">
                All boards
              </Link>
            </div>
            <LeaderboardPreview game="word-sprint" period="week" limit={5} caption="Word Sprint, this week, top 5" />
          </section>
          <p className="rounded-2xl border border-line bg-white/60 px-4 py-3 text-xs leading-relaxed text-slate-soft">
            Don’t want your name on the boards or in the feed? Turn off “Show me in the community” in{' '}
            <Link href="/settings" className="font-bold text-ember-ink underline underline-offset-2">
              Settings
            </Link>
            .
          </p>
        </aside>
      </div>
    </Page>
  )
}
