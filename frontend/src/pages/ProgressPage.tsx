import type { ReactNode } from 'react'
import { Flame } from 'lucide-react'
import type { Progress } from '../types/learning'
import { getProgress, LEVEL_CEFR, levelLabel } from '../lib/learning'
import { useAsync } from '../hooks/useAsync'
import { ErrorState, Link, LoadingBlock, Page, PageHeader, Stat } from '../components/learn/ui'
import { ShareWithAI } from '../components/learn/ShareWithAI'
import { HBars, Sparkline, StackedBar, TrendLine } from '../components/progress/charts'

function Panel({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <section className="card min-w-0 p-5 sm:p-6" aria-label={title}>
      <h2 className="font-display text-lg font-semibold text-slate-deep">{title}</h2>
      {subtitle && <p className="mt-0.5 text-xs text-slate-soft">{subtitle}</p>}
      <div className="mt-4">{children}</div>
    </section>
  )
}

const pct = (n: number) => `${Math.round((n <= 1 ? n * 100 : n) || 0)}%`

function ProgressView({ data }: { data: Progress }) {
  const t = data.totals
  const errorRows = Object.entries(data.errors.byType)
    .map(([label, value]) => ({ label: label.replaceAll('_', ' '), value }))
    .sort((a, b) => b.value - a.value)
  const level = data.level.current
  return (
    <div className="space-y-6">
      <section className="card flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:p-6" aria-label="Streak">
        <span className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-ember-soft text-ember-ink">
          <Flame className="h-7 w-7" aria-hidden="true" />
        </span>
        <div className="flex-1">
          <p className="font-display text-3xl font-semibold text-slate-deep">{data.streak.current}-day streak</p>
          <p className="text-sm text-slate-soft">Longest so far: {data.streak.longest} days</p>
        </div>
        <div className="text-sm text-slate">
          <p className="font-bold">
            {level == null ? 'Level not set yet' : `Level ${level} · ${levelLabel(level)}`}
            {level ? ` (${LEVEL_CEFR[Math.round(level)]})` : ''}
          </p>
          <p className="text-slate-soft">
            {data.level.onboarding ? `Started at level ${data.level.onboarding}` : 'No check-in yet'} ·{' '}
            <Link href="/onboarding" className="font-bold text-ember-ink underline-offset-2 hover:underline">
              {data.level.onboarding ? 'Retake the check-in' : 'Take the check-in'}
            </Link>
          </p>
        </div>
      </section>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        <Stat label="Practice sessions" value={t.practiceSessions} />
        <Stat label="Voice sessions" value={t.voiceSessions} />
        <Stat label="Minutes spoken" value={Math.round(t.minutesSpoken)} />
        <Stat label="Words spoken" value={t.wordsSpoken.toLocaleString()} />
        <Stat label="Articles read" value={t.articlesRead} />
        <Stat label="Cards reviewed" value={t.reviews} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Panel title="Mistakes per 100 words" subtitle={`Last 30 days · now ${data.errors.per100Words.toFixed(1)} per 100 words. Lower is better.`}>
          <TrendLine
            title="Mistakes per 100 words, by day"
            points={data.trend.map((p) => ({ date: p.date, value: p.errorsPer100 }))}
          />
        </Panel>
        <Panel title="Mistake types" subtitle="What to watch for when you speak">
          <HBars rows={errorRows} empty="No mistakes recorded yet. Have a voice session to see them here." />
        </Panel>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Panel title="Vocabulary">
          <StackedBar
            label="Vocabulary"
            parts={[
              { label: 'mastered', value: data.vocab.mastered, className: 'bg-moss' },
              { label: 'learning', value: data.vocab.learning, className: 'bg-gold' },
              { label: 'due today', value: data.vocab.due, className: 'bg-ember' },
            ]}
          />
        </Panel>
        <Panel title="Quiz accuracy">
          <p className="font-display text-3xl font-semibold text-slate-deep">{pct(data.quiz.accuracy)}</p>
        </Panel>
        <Panel title="Reading speed">
          <div className="flex items-end justify-between gap-3">
            <p className="font-display text-3xl font-semibold text-slate-deep">
              {data.reading.latestWpm ?? '–'} <span className="text-sm font-sans font-bold text-slate-soft">wpm</span>
            </p>
            <Sparkline values={data.reading.history.map((h) => h.wpm)} label="Reading speed over time" />
          </div>
        </Panel>
        <Panel title="Writing">
          <p className="font-display text-3xl font-semibold text-slate-deep">
            {data.writing.avgScore === null ? '–' : Math.round(data.writing.avgScore)}
            <span className="text-sm font-sans font-bold text-slate-soft"> / 100 avg</span>
          </p>
        </Panel>
      </div>

      <Panel title="Game bests">
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div className="rounded-2xl bg-cream p-3">
            <dt className="text-xs font-bold text-slate-soft">Word Sprint</dt>
            <dd className="font-display text-2xl font-semibold text-slate-deep">{data.games.wordSprintBest ?? '–'}</dd>
          </div>
          <div className="rounded-2xl bg-cream p-3">
            <dt className="text-xs font-bold text-slate-soft">Phrase Match</dt>
            <dd className="font-display text-2xl font-semibold text-slate-deep">{data.games.phraseMatchBest ?? '–'}</dd>
          </div>
        </dl>
      </Panel>
    </div>
  )
}

export default function ProgressPage() {
  const progress = useAsync(() => getProgress(30))
  return (
    <Page wide>
      <PageHeader eyebrow="Progress" title="How you’re growing" subtitle="The last 30 days of practice, speaking and review." pose="celebrate" />
      {progress.status === 'error' ? (
        <ErrorState message={progress.error.message} onRetry={progress.reload} />
      ) : progress.data ? (
        <ProgressView data={progress.data} />
      ) : (
        <LoadingBlock label="Adding up your progress…" rows={4} />
      )}
      <div className="mt-6">
        <ShareWithAI />
      </div>
    </Page>
  )
}
