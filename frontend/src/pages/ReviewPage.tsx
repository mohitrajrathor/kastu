import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { AlertCircle, RotateCcw } from 'lucide-react'
import type { PageProps } from '../components/shell/AppShell'
import type { ReviewCard, ReviewDue, ReviewGrade, ReviewStats } from '../types/learning'
import { getReviewDue, gradeReview } from '../lib/learning'
import { useAsync } from '../hooks/useAsync'
import { cn } from '../lib/utils'
import { EmptyState, ErrorState, Link, LoadingBlock, Page, PageHeader } from '../components/learn/ui'
import { isInteractiveTarget, isTypingTarget } from '../components/games/gameUtils'

const GRADES: { grade: ReviewGrade; label: string; hint: string; tone: string }[] = [
  { grade: 'again', label: 'Again', hint: 'I forgot', tone: 'hover:border-error hover:text-error' },
  { grade: 'hard', label: 'Hard', hint: 'Took a while', tone: 'hover:border-gold' },
  { grade: 'good', label: 'Good', hint: 'Got it', tone: 'hover:border-moss hover:text-moss' },
  { grade: 'easy', label: 'Easy', hint: 'Too easy', tone: 'hover:border-dusk-deep' },
]

const KIND_LABEL: Record<string, string> = { vocab: 'Word', phrase: 'Phrase', grammar: 'Grammar fix' }

function StatsRow({ stats }: { stats: ReviewStats }) {
  const items = [
    { label: 'Due', value: stats.due },
    { label: 'Learning', value: stats.learning },
    { label: 'Mastered', value: stats.mastered },
    { label: 'Total', value: stats.total },
  ]
  return (
    <dl className="grid grid-cols-4 gap-2 sm:gap-3" aria-label="Review stats">
      {items.map((i) => (
        <div key={i.label} className="card flex flex-col items-center px-2 py-3">
          <dt className="order-2 text-[11px] font-bold uppercase tracking-wider text-slate-soft">{i.label}</dt>
          <dd className="order-1 font-display text-2xl font-semibold tabular-nums text-slate-deep" data-testid={`stat-${i.label.toLowerCase()}`}>
            {i.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function ReviewSession({ initial }: { initial: ReviewDue }) {
  const [queue, setQueue] = useState<ReviewCard[]>(initial.cards)
  const [index, setIndex] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [stats, setStats] = useState(initial.stats)
  const [grading, setGrading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reviewed, setReviewed] = useState(0)
  const shownAtRef = useRef(0)

  useEffect(() => {
    shownAtRef.current = Date.now()
  }, [index])

  const card = queue[index]

  const grade = async (g: ReviewGrade) => {
    if (!card || !flipped || grading) return
    setGrading(true)
    setError(null)
    try {
      const res = await gradeReview(card.key, g, Math.max(0, Date.now() - shownAtRef.current))
      setStats(res.stats)
      setReviewed((n) => n + 1)
      // "again" is due today: show it once more at the end of this session
      if (g === 'again') setQueue((q) => [...q, res.card ?? card])
      setFlipped(false)
      setIndex((i) => i + 1)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That grade didn’t save.')
    } finally {
      setGrading(false)
    }
  }

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (!card || e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return
    if (e.code === 'Space' || e.key === ' ') {
      if (isInteractiveTarget(e.target)) return // the focused button handles Space itself
      e.preventDefault()
      setFlipped((f) => !f)
      return
    }
    const n = Number(e.key)
    if (Number.isInteger(n) && n >= 1 && n <= 4 && flipped) {
      e.preventDefault()
      void grade(GRADES[n - 1].grade)
    }
  })
  useEffect(() => {
    const h = (e: KeyboardEvent) => onKey(e)
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])

  if (!card) {
    return (
      <div className="space-y-6">
        <StatsRow stats={stats} />
        <EmptyState
          pose="celebrate"
          title="That’s today’s review done"
          body={`You went through ${reviewed} ${reviewed === 1 ? 'card' : 'cards'}. The ones you found hard will come back sooner.`}
          action={
            <>
              <Link href="/feed" className="btn-primary px-5 py-2.5 text-sm">
                Practise an article
              </Link>
              <Link href="/games" className="btn-secondary px-5 py-2.5 text-sm">
                Play a game
              </Link>
            </>
          }
        />
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <StatsRow stats={stats} />

      <div className="flex items-center justify-between text-xs font-bold text-slate-soft">
        <span aria-live="polite">
          Card {index + 1} of {queue.length}
        </span>
        <span className="hidden sm:inline">
          <kbd className="rounded border border-line bg-cream px-1 font-sans">Space</kbd> flips ·{' '}
          <kbd className="rounded border border-line bg-cream px-1 font-sans">1</kbd>–<kbd className="rounded border border-line bg-cream px-1 font-sans">4</kbd> grade
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-sand" aria-hidden="true">
        <div className="h-full rounded-full bg-ember transition-[width] duration-300" style={{ width: `${(index / queue.length) * 100}%` }} />
      </div>

      <button
        type="button"
        onClick={() => setFlipped((f) => !f)}
        aria-label={flipped ? 'Show the front of the card' : 'Show the answer'}
        className="card grid min-h-[16rem] w-full p-6 text-center transition-shadow hover:shadow-lift sm:min-h-[18rem] sm:p-10"
      >
        {/* both faces share one grid cell, so flipping never changes the height */}
        <span className={cn('col-start-1 row-start-1 flex flex-col items-center justify-center', flipped && 'invisible')} aria-hidden={flipped}>
          <span className="mb-3 rounded-full bg-gold-soft px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate">
            {KIND_LABEL[card.kind] ?? card.kind}
          </span>
          <span className="font-display text-3xl font-semibold text-slate-deep sm:text-4xl">{card.front}</span>
          <span className="mt-4 text-xs font-semibold text-slate-soft">Tap or press Space to see the answer</span>
        </span>
        <span className={cn('col-start-1 row-start-1 flex flex-col items-center justify-center', !flipped && 'invisible')} aria-hidden={!flipped}>
          <span className="mb-2 text-sm text-slate-soft">{card.front}</span>
          <span className="whitespace-pre-line text-lg font-semibold leading-relaxed text-slate-deep sm:text-xl">{card.back}</span>
          {card.hint && <span className="mt-3 max-w-md text-sm italic text-slate-soft">{card.hint}</span>}
        </span>
      </button>

      {error && (
        <p role="alert" className="flex items-center gap-2 rounded-2xl border border-error/25 bg-error-soft px-4 py-2.5 text-sm text-error">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          {error}
        </p>
      )}

      <div role="group" aria-label="How well did you remember it?" className="grid grid-cols-4 gap-2">
        {GRADES.map((g, i) => (
          <button
            key={g.grade}
            type="button"
            disabled={!flipped || grading}
            onClick={() => void grade(g.grade)}
            className={cn(
              'flex flex-col items-center rounded-2xl border border-line bg-white/85 px-2 py-2.5 text-sm font-bold text-slate-deep transition-colors disabled:cursor-not-allowed disabled:opacity-50',
              g.tone,
            )}
          >
            <span>
              {g.label}
              <span className="sr-only"> (key {i + 1})</span>
            </span>
            <span className="text-[11px] font-semibold text-slate-soft" aria-hidden="true">
              {i + 1} · {g.hint}
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}

export default function ReviewPage(_props: PageProps) {
  void _props
  const due = useAsync(() => getReviewDue(20))

  return (
    <Page className="max-w-3xl">
      <PageHeader
        eyebrow="Spaced review"
        title="Review"
        subtitle="Words, phrases and fixes from your sessions, brought back just before you’d forget them."
      />
      {due.status === 'loading' && <LoadingBlock label="Shuffling your cards…" rows={2} />}
      {due.status === 'error' && <ErrorState message={due.error.message} onRetry={due.reload} />}
      {due.status === 'ready' &&
        (due.data.cards.length === 0 ? (
          <div className="space-y-6">
            <StatsRow stats={due.data.stats} />
            <EmptyState
              pose="celebrate"
              title="All caught up"
              body={
                due.data.stats.total === 0
                  ? 'Your deck is empty for now. Words you mark as “Learning” in a practice session land here.'
                  : 'Nothing is due right now. Come back tomorrow, or learn something new today.'
              }
              action={
                <>
                  <Link href="/feed" className="btn-primary px-5 py-2.5 text-sm">
                    Practise an article
                  </Link>
                  <button type="button" onClick={due.reload} className="btn-secondary px-5 py-2.5 text-sm">
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    Check again
                  </button>
                </>
              }
            />
          </div>
        ) : (
          <ReviewSession key={due.data.cards.map((c) => c.key).join('|')} initial={due.data} />
        ))}
    </Page>
  )
}
