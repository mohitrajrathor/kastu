import { useState } from 'react'
import { ArrowRight, Clock, Lock } from 'lucide-react'
import type { PageProps } from '../components/shell/AppShell'
import type { ScenarioContext, ScenarioSummary } from '../types/learning'
import { getScenarios } from '../lib/learning'
import { useAsync } from '../hooks/useAsync'
import { navigate } from '../lib/router'
import { cn } from '../lib/utils'
import { ChipGroup, DifficultyDots, EmptyState, ErrorState, Link, LoadingBlock, Page, PageHeader } from '../components/learn/ui'

type Filter = 'all' | ScenarioContext

const CONTEXT_LABELS: Record<ScenarioContext, string> = {
  professional: 'Professional',
  casual: 'Casual',
  party: 'Party',
  meeting: 'Meeting',
  exam: 'Exam',
}

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  ...(Object.keys(CONTEXT_LABELS) as ScenarioContext[]).map((c) => ({ value: c, label: CONTEXT_LABELS[c] })),
]

function ScenarioCard({ s }: { s: ScenarioSummary }) {
  return (
    <article
      className={cn(
        'card group relative flex h-full flex-col p-5 transition-all duration-200',
        s.locked ? 'opacity-90' : 'hover:-translate-y-0.5 hover:border-ember/50 hover:shadow-lift',
      )}
      aria-label={s.title}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <span className="rounded-full bg-ember-soft px-2.5 py-0.5 text-[11px] font-bold text-ember-ink">{CONTEXT_LABELS[s.context] ?? s.context}</span>
        <DifficultyDots value={s.difficulty} />
      </div>
      <h2 className="font-display text-xl font-semibold text-slate-deep">
        <button
          type="button"
          onClick={() => navigate(`/scenarios/${encodeURIComponent(s.id)}`)}
          className="text-left after:absolute after:inset-0 after:rounded-3xl after:content-['']"
        >
          {s.title}
        </button>
      </h2>
      <p className="mt-1.5 flex-1 text-sm leading-relaxed text-slate-soft">{s.goal}</p>
      <div className="mt-4 flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-soft">
        <span className="inline-flex items-center gap-1">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          {s.durationMinutes} min
        </span>
        {s.tags.slice(0, 3).map((t) => (
          <span key={t} className="rounded-full bg-sand px-2 py-0.5">
            {t}
          </span>
        ))}
      </div>
      {s.locked ? (
        <p className="relative z-10 mt-4 flex flex-wrap items-center gap-2 text-sm font-bold text-slate">
          <Lock className="h-4 w-4 text-ember-ink" aria-hidden="true" />
          No voice time left today
          <Link href="/pro" className="text-ember-ink underline underline-offset-2">
            See Pro
          </Link>
        </p>
      ) : (
        <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-bold text-ember-ink" aria-hidden="true">
          Set the scene
          <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
        </span>
      )}
    </article>
  )
}

export default function ScenariosPage(_props: PageProps) {
  void _props
  const [filter, setFilter] = useState<Filter>('all')
  const state = useAsync(getScenarios)
  const list = (state.data ?? []).filter((s) => filter === 'all' || s.context === filter)

  return (
    <Page>
      <PageHeader
        eyebrow="Scenarios"
        title="Practise a real moment"
        subtitle="An interview panel, a team meeting, a party. kastu plays the other person and stays in character."
        pose="wave"
      />
      <ChipGroup label="Filter by context" value={filter} options={FILTERS} onChange={setFilter} className="mb-6" />

      {state.status === 'loading' && !state.data && <LoadingBlock label="Loading scenarios…" rows={3} />}
      {state.status === 'error' && <ErrorState message={state.error.message} onRetry={state.reload} />}
      {state.data && state.data.length === 0 && (
        <EmptyState title="No scenarios yet" body="New scenes are being written. Check back soon." pose="thinking" />
      )}
      {state.data && state.data.length > 0 && list.length === 0 && (
        <EmptyState title="Nothing in this context yet" body="Try another filter." action={<button type="button" className="btn-secondary px-4 py-2 text-sm" onClick={() => setFilter('all')}>Show all</button>} />
      )}
      {list.length > 0 && (
        <ul className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {list.map((s, i) => (
            <li key={s.id} className="animate-fade-up" style={{ animationDelay: `${i * 60}ms` }}>
              <ScenarioCard s={s} />
            </li>
          ))}
        </ul>
      )}
    </Page>
  )
}
