import { ArrowRight, CheckCircle2, Clock, Loader2 } from 'lucide-react'
import type { ArticleCard } from '../../types/learning'
import { TOPIC_LABELS } from '../../lib/learning'
import { cn } from '../../lib/utils'
import { DifficultyDots } from '../learn/ui'

export function ArticleCardItem({
  article,
  pending,
  error,
  onPractice,
  compact = false,
}: {
  article: ArticleCard
  pending: boolean
  error?: string | null
  onPractice: () => void
  compact?: boolean
}) {
  return (
    <article
      className={cn(
        'card flex h-full flex-col transition-all duration-200 hover:-translate-y-0.5 hover:border-ember/50 hover:shadow-lift',
        compact ? 'p-5' : 'p-6',
      )}
      aria-labelledby={`article-${article.id}`}
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-sand px-2.5 py-0.5 text-[11px] font-bold text-slate">{TOPIC_LABELS[article.topic] ?? article.topic}</span>
        {article.recommended && (
          <span className="rounded-full bg-ember-soft px-2.5 py-0.5 text-[11px] font-bold text-ember-ink">Recommended</span>
        )}
        {article.completed && (
          <span className="inline-flex items-center gap-1 rounded-full bg-moss-soft px-2.5 py-0.5 text-[11px] font-bold text-moss">
            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
            Done
          </span>
        )}
      </div>
      <h3 id={`article-${article.id}`} className={cn('font-display font-semibold text-slate-deep', compact ? 'text-lg' : 'text-xl')}>
        {article.title}
      </h3>
      <p className="mt-1.5 flex-1 text-sm leading-relaxed text-slate-soft">{article.summary}</p>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <span className="flex items-center gap-3">
          <DifficultyDots value={article.difficulty} />
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-soft">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            {article.readingMinutes} min read
          </span>
        </span>
        <button
          type="button"
          onClick={onPractice}
          disabled={pending}
          className="btn-primary px-4 py-2 text-sm"
          aria-label={`Practice: ${article.title}`}
        >
          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          {pending ? 'Opening…' : 'Practice'}
          {!pending && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-error-soft px-3 py-2 text-xs font-semibold text-error">
          {error}
        </p>
      )}
    </article>
  )
}
