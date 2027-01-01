import type { ReactNode } from 'react'
import {
  ArrowRight,
  CheckCircle2,
  Compass,
  Drama,
  Flame,
  Gamepad2,
  Layers,
  MessagesSquare,
  Mic,
  Target,
  type LucideIcon,
} from 'lucide-react'
import type { PageProps } from '../components/shell/AppShell'
import type { ArticleCard } from '../types/learning'
import { useShell } from '../components/shell/ShellContext'
import { getChallenge, getFeed, getReviewStats, getTodayPractice } from '../lib/learning'
import { timeOfDayGreeting } from '../lib/messages'
import { useAsync } from '../hooks/useAsync'
import { Link, Page, Skeleton } from '../components/learn/ui'
import { Mascot } from '../components/Mascot'
import { ArticleCardItem } from '../components/practice/ArticleCardItem'
import { usePracticeStarter } from '../components/practice/usePracticeStarter'

function Widget({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={`card p-5 ${className ?? ''}`} aria-label={title}>
      <h2 className="mb-3 text-[11px] font-bold uppercase tracking-wider text-slate">{title}</h2>
      {children}
    </section>
  )
}

function WidgetError({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <p className="text-sm text-slate-soft">
      {text}{' '}
      <button type="button" onClick={onRetry} className="font-bold text-ember-ink underline underline-offset-2">
        Try again
      </button>
    </p>
  )
}

const QUICK_LINKS: { href: string; label: string; icon: LucideIcon }[] = [
  { href: '/review', label: 'Review', icon: Layers },
  { href: '/games', label: 'Games', icon: Gamepad2 },
  { href: '/scenarios', label: 'Scenarios', icon: Drama },
  { href: '/lessons', label: 'Lessons', icon: MessagesSquare },
  { href: '/talk', label: 'Free talk', icon: Mic },
]

function pickRecommended(feed: ArticleCard[]): ArticleCard[] {
  const rec = feed.filter((a) => a.recommended && !a.completed)
  return (rec.length > 0 ? rec : feed).slice(0, 3)
}

export default function TodayPage(_props: PageProps) {
  void _props
  const { profile, user } = useShell()
  const today = useAsync(getTodayPractice)
  const feed = useAsync(() => getFeed({ limit: 12 }))
  const review = useAsync(getReviewStats)
  const challenge = useAsync(getChallenge)
  const starter = usePracticeStarter()

  const name = profile?.displayName || user.email.split('@')[0]
  const needsOnboarding = profile !== null && (profile.level === null || !profile.onboarded)
  const recommended = feed.status === 'ready' ? pickRecommended(feed.data) : []
  const session = today.status === 'ready' ? today.data : null
  const doneSteps = session ? session.steps.filter((s) => s.status === 'done' || s.status === 'skipped').length : 0

  return (
    <Page>
      <header className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          <Mascot pose="wave" className="h-20 w-20 shrink-0 sm:h-24 sm:w-24" />
          <div>
            <p className="eyebrow mb-1">
              {timeOfDayGreeting()}, {name}
            </p>
            <h1 className="font-display text-3xl font-semibold text-slate-deep sm:text-4xl">Today’s practice</h1>
            <p className="mt-1 text-sm text-slate-soft">About fifteen minutes. One article, one conversation.</p>
          </div>
        </div>
        {profile && (
          <p className="inline-flex items-center gap-2 self-start rounded-full border border-line bg-white/70 px-3.5 py-2 text-sm font-bold text-slate sm:self-center">
            <Flame className="h-4 w-4 text-ember-ink" aria-hidden="true" />
            {profile.streak.current}-day streak
            <span className="font-semibold text-slate-soft">· best {profile.streak.longest}</span>
          </p>
        )}
      </header>

      {needsOnboarding && (
        <section className="card dawn-sky relative mb-6 flex flex-col gap-4 overflow-hidden p-6 sm:flex-row sm:items-center" aria-label="Find your level">
          <Compass className="h-10 w-10 shrink-0 text-ember-ink" aria-hidden="true" />
          <div className="flex-1">
            <h2 className="font-display text-2xl font-semibold text-slate-deep">First, let’s find your level</h2>
            <p className="mt-1 text-sm leading-relaxed text-slate">
              A ten-minute check: a quick word quiz, a short read with a summary, and a brief chat. kastu then picks articles that suit you.
            </p>
          </div>
          <Link href="/onboarding" className="btn-primary shrink-0 px-5 py-2.5 text-sm">
            Start the check
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </section>
      )}

      {/* Today's session */}
      <section className="card mb-6 min-h-[9.5rem] p-6" aria-label="Today’s session">
        {today.status === 'loading' || (today.status === 'ready' && !session && feed.status === 'loading') ? (
          <div role="status" aria-busy="true" className="space-y-3">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-8 w-3/4" />
            <Skeleton className="h-10 w-36" />
            <span className="sr-only">Loading today’s session…</span>
          </div>
        ) : session && session.completedAt ? (
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <CheckCircle2 className="h-10 w-10 shrink-0 text-moss" aria-hidden="true" />
            <div className="flex-1">
              <p className="eyebrow !text-moss">Done for today</p>
              <h2 className="font-display text-2xl font-semibold text-slate-deep">{session.articleTitle}</h2>
              <p className="mt-1 text-sm text-slate-soft">Lovely work. Review a few cards or play a round while it’s fresh.</p>
            </div>
            <Link href={`/practice/${session.id}`} className="btn-secondary shrink-0 px-5 py-2.5 text-sm">
              See results
            </Link>
          </div>
        ) : session ? (
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <div className="flex-1">
              <p className="eyebrow">In progress</p>
              <h2 className="font-display text-2xl font-semibold text-slate-deep">{session.articleTitle}</h2>
              <div className="mt-3 flex items-center gap-3">
                <div
                  className="h-2 w-full max-w-xs overflow-hidden rounded-full bg-sand"
                  role="progressbar"
                  aria-label="Steps done"
                  aria-valuemin={0}
                  aria-valuemax={session.steps.length}
                  aria-valuenow={doneSteps}
                >
                  <div className="h-full rounded-full bg-ember" style={{ width: `${(doneSteps / Math.max(1, session.steps.length)) * 100}%` }} />
                </div>
                <span className="text-xs font-bold text-slate-soft">
                  {doneSteps} of {session.steps.length} steps
                </span>
              </div>
            </div>
            <Link href={`/practice/${session.id}`} className="btn-primary shrink-0 px-5 py-2.5 text-sm">
              Continue
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        ) : recommended[0] ? (
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <div className="flex-1">
              <p className="eyebrow">Suggested for you</p>
              <h2 className="font-display text-2xl font-semibold text-slate-deep">{recommended[0].title}</h2>
              <p className="mt-1 text-sm text-slate-soft">{recommended[0].summary}</p>
              {starter.error?.id === recommended[0].id && (
                <p role="alert" className="mt-2 text-xs font-semibold text-error">
                  {starter.error.message}
                </p>
              )}
            </div>
            <button
              type="button"
              className="btn-primary shrink-0 px-5 py-2.5 text-sm"
              disabled={starter.pending !== null}
              onClick={() => void starter.start(recommended[0].id)}
            >
              {starter.pending === recommended[0].id ? 'Opening…' : 'Start today’s practice'}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <p className="flex-1 text-sm text-slate-soft">
              {today.status === 'error' && feed.status === 'error'
                ? 'We couldn’t load today’s session just now.'
                : 'Pick an article from the feed to start today’s practice.'}
            </p>
            {today.status === 'error' && (
              <button type="button" onClick={today.reload} className="btn-secondary px-4 py-2 text-sm">
                Try again
              </button>
            )}
            <Link href="/feed" className="btn-primary px-5 py-2.5 text-sm">
              Open the feed
            </Link>
          </div>
        )}
      </section>

      <div className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-2">
        <Widget title="Review">
          <div className="min-h-[4.5rem]">
            {review.status === 'loading' ? (
              <Skeleton className="h-16" />
            ) : review.status === 'error' ? (
              <WidgetError text="Couldn’t load your cards." onRetry={review.reload} />
            ) : (
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="font-display text-3xl font-semibold text-slate-deep">{review.data.due}</p>
                  <p className="text-sm text-slate-soft">{review.data.due === 1 ? 'card due today' : 'cards due today'}</p>
                </div>
                <Link href="/review" className={review.data.due > 0 ? 'btn-primary px-4 py-2 text-sm' : 'btn-secondary px-4 py-2 text-sm'}>
                  {review.data.due > 0 ? 'Review now' : 'Open review'}
                </Link>
              </div>
            )}
          </div>
        </Widget>

        <Widget title="This week’s challenge">
          <div className="min-h-[4.5rem]">
            {challenge.status === 'loading' ? (
              <Skeleton className="h-16" />
            ) : challenge.status === 'error' ? (
              <WidgetError text="Couldn’t load the challenge." onRetry={challenge.reload} />
            ) : (
              <div>
                <p className="flex items-center gap-2 font-bold text-slate-deep">
                  <Target className="h-4 w-4 shrink-0 text-ember-ink" aria-hidden="true" />
                  {challenge.data.title}
                </p>
                <div className="mt-2 flex items-center gap-3">
                  <div
                    className="h-2 flex-1 overflow-hidden rounded-full bg-sand"
                    role="progressbar"
                    aria-label="Challenge progress"
                    aria-valuemin={0}
                    aria-valuemax={challenge.data.goal}
                    aria-valuenow={Math.min(challenge.data.progress, challenge.data.goal)}
                  >
                    <div
                      className="h-full rounded-full bg-moss"
                      style={{ width: `${Math.min(100, (challenge.data.progress / Math.max(1, challenge.data.goal)) * 100)}%` }}
                    />
                  </div>
                  <span className="text-xs font-bold text-slate">
                    {Math.min(challenge.data.progress, challenge.data.goal)}/{challenge.data.goal}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-slate-soft">
                  {challenge.data.participants} {challenge.data.participants === 1 ? 'learner' : 'learners'} taking part ·{' '}
                  <Link href="/community" className="font-bold text-ember-ink underline-offset-2 hover:underline">
                    Community
                  </Link>
                </p>
              </div>
            )}
          </div>
        </Widget>
      </div>

      <section className="mb-6" aria-labelledby="recommended-h">
        <div className="mb-3 flex items-end justify-between">
          <h2 id="recommended-h" className="font-display text-2xl font-semibold text-slate-deep">
            Recommended articles
          </h2>
          <Link href="/feed" className="text-sm font-bold text-ember-ink hover:underline">
            See all
          </Link>
        </div>
        {feed.status === 'loading' ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3" role="status" aria-busy="true">
            {[1, 2, 3].map((n) => (
              <Skeleton key={n} className="h-52" />
            ))}
            <span className="sr-only">Loading articles…</span>
          </div>
        ) : feed.status === 'error' ? (
          <div className="card p-5">
            <WidgetError text="Couldn’t load articles." onRetry={feed.reload} />
          </div>
        ) : recommended.length === 0 ? (
          <p className="card p-5 text-sm text-slate-soft">New articles are on their way.</p>
        ) : (
          <ul className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {recommended.map((a) => (
              <li key={a.id}>
                <ArticleCardItem
                  compact
                  article={a}
                  pending={starter.pending === a.id}
                  error={starter.error?.id === a.id ? starter.error.message : null}
                  onPractice={() => void starter.start(a.id)}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      <nav aria-label="Quick links">
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {QUICK_LINKS.map((l) => (
            <li key={l.href}>
              <Link
                href={l.href}
                className="card group flex flex-col items-center gap-2 px-3 py-4 text-sm font-bold text-slate-deep transition-colors hover:border-ember/50"
              >
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-ember-soft text-ember-ink transition-colors group-hover:bg-ember group-hover:text-white">
                  <l.icon className="h-5 w-5" aria-hidden="true" />
                </span>
                {l.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </Page>
  )
}
