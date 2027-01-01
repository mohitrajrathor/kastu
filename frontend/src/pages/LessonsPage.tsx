import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import type { PageProps } from '../components/shell/AppShell'
import { getLessons } from '../lib/learning'
import { useAsync } from '../hooks/useAsync'
import { navigate } from '../lib/router'
import { ChipGroup, DifficultyDots, EmptyState, ErrorState, LoadingBlock, Page, PageHeader } from '../components/learn/ui'

type Sort = 'course' | 'easy' | 'hard'

const SORTS: { value: Sort; label: string }[] = [
  { value: 'course', label: 'Course order' },
  { value: 'easy', label: 'Easiest first' },
  { value: 'hard', label: 'Hardest first' },
]

export default function LessonsPage(_props: PageProps) {
  void _props
  const [sort, setSort] = useState<Sort>('course')
  const state = useAsync(getLessons)
  const lessons = [...(state.data ?? [])]
  if (sort === 'easy') lessons.sort((a, b) => a.difficulty - b.difficulty)
  if (sort === 'hard') lessons.sort((a, b) => b.difficulty - a.difficulty)

  return (
    <Page>
      <PageHeader
        eyebrow="Lessons"
        title="Conversation lessons"
        subtitle="Short lessons on the things people actually say: introductions, opinions, requests, small talk."
        pose="idle"
      />
      <ChipGroup label="Sort lessons" value={sort} options={SORTS} onChange={setSort} className="mb-6" />

      {state.status === 'loading' && !state.data && <LoadingBlock label="Loading lessons…" rows={3} />}
      {state.status === 'error' && <ErrorState message={state.error.message} onRetry={state.reload} />}
      {state.data && state.data.length === 0 && (
        <EmptyState title="No lessons yet" body="New lessons are on their way. Check back soon." pose="thinking" />
      )}
      {lessons.length > 0 && (
        <ul className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {lessons.map((l, i) => (
            <li key={l.id} className="animate-fade-up" style={{ animationDelay: `${i * 60}ms` }}>
              <button
                type="button"
                onClick={() => navigate(`/lessons/${encodeURIComponent(l.id)}`)}
                className="card group flex h-full w-full flex-col p-5 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-ember/50 hover:shadow-lift"
              >
                <div className="mb-3 flex items-center justify-between gap-2">
                  <span className="rounded-full bg-sand px-2.5 py-0.5 text-[11px] font-bold text-slate">{l.function.replaceAll('-', ' ')}</span>
                  <DifficultyDots value={l.difficulty} />
                </div>
                <span className="font-display text-xl font-semibold text-slate-deep">{l.title}</span>
                <span className="mt-1.5 flex-1 text-sm leading-relaxed text-slate-soft">{l.summary}</span>
                <span className="mt-4 flex flex-wrap items-center justify-between gap-2">
                  <span className="flex flex-wrap gap-1.5">
                    {l.tags.slice(0, 3).map((t) => (
                      <span key={t} className="rounded-full bg-cream px-2 py-0.5 text-[11px] font-semibold text-slate-soft">
                        {t}
                      </span>
                    ))}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-sm font-bold text-ember-ink">
                    Open lesson
                    <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" aria-hidden="true" />
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Page>
  )
}
