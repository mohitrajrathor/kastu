import { ArrowRight, Lightbulb, X } from 'lucide-react'
import type { GrammarCorrection } from '../types'
import { Emoji } from './Emoji'

interface GrammarCardProps {
  correction: GrammarCorrection
  onDismiss: () => void
}

export function GrammarCard({ correction, onDismiss }: GrammarCardProps) {
  const label = correction.error_type.replaceAll('_', ' ')
  return (
    <article
      className="card relative overflow-hidden p-4 pl-5 animate-slide-in"
      aria-label={`Grammar tip: ${label}`}
    >
      <span aria-hidden="true" className="absolute inset-y-3 left-0 w-1 rounded-r-full bg-linear-to-b from-gold to-ember" />
      <div className="mb-2 flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <Emoji name="tip" icon={Lightbulb} className="h-6 w-6" iconClassName="text-ember-ink" />
          <span className="rounded-full bg-gold-soft px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-slate">
            {label}
          </span>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="-mr-1 -mt-1 rounded-full p-1.5 text-slate-soft transition-colors hover:bg-sand hover:text-slate-deep"
          aria-label="Dismiss suggestion"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="space-y-1.5">
        <p className="text-sm text-slate-soft line-through decoration-error/50">
          <span className="sr-only">You said: </span>
          <span>{correction.original}</span>
        </p>
        <p className="flex items-start gap-1.5 text-sm font-semibold text-moss">
          <ArrowRight className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="sr-only">Try: </span>
          <span>{correction.corrected}</span>
        </p>
      </div>

      {correction.explanation && (
        <p className="mt-3 border-t border-line pt-2.5 text-xs leading-relaxed text-slate-soft">
          {correction.explanation}
        </p>
      )}
    </article>
  )
}
