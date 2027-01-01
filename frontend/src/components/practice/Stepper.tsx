import { Check, SkipForward } from 'lucide-react'
import type { PracticeStep, StepKey } from '../../types/learning'
import { cn } from '../../lib/utils'

const STATUS_LABEL: Record<PracticeStep['status'], string> = {
  pending: 'not started',
  active: 'current step',
  done: 'done',
  skipped: 'skipped',
}

/** The 8 practice steps with status and score. Scrolls sideways on phones. */
export function Stepper({ steps, current }: { steps: PracticeStep[]; current: StepKey | null }) {
  return (
    <nav aria-label="Practice steps" className="-mx-5 mb-6 overflow-x-auto px-5 sm:mx-0 sm:px-0 [scrollbar-width:none]">
      <ol className="flex min-w-max gap-1.5 sm:grid sm:min-w-0 sm:grid-cols-8">
        {steps.map((s, i) => {
          const isCurrent = s.key === current
          const done = s.status === 'done'
          const skipped = s.status === 'skipped'
          return (
            <li
              key={s.key}
              aria-current={isCurrent ? 'step' : undefined}
              aria-label={`Step ${i + 1}, ${s.title}: ${STATUS_LABEL[s.status]}${s.score !== null && s.score !== undefined ? `, score ${s.score}` : ''}`}
              className={cn(
                'flex w-24 flex-col items-center gap-1 rounded-2xl border px-2 py-2 text-center sm:w-auto',
                isCurrent ? 'border-ember/50 bg-ember-soft' : done ? 'border-moss/25 bg-moss/[0.06]' : 'border-line bg-white/60',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'inline-flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold',
                  done ? 'bg-moss text-white' : skipped ? 'bg-sand text-slate-soft' : isCurrent ? 'bg-ember-deep text-white' : 'bg-sand text-slate',
                )}
              >
                {done ? <Check className="h-3.5 w-3.5" /> : skipped ? <SkipForward className="h-3 w-3" /> : i + 1}
              </span>
              <span aria-hidden="true" className={cn('truncate text-[11px] font-bold', isCurrent ? 'text-ember-ink' : 'text-slate')}>
                {s.title}
              </span>
              <span aria-hidden="true" className="h-3.5 text-[10px] font-semibold text-slate-soft">
                {s.score !== null && s.score !== undefined ? s.score : skipped ? 'skipped' : ''}
              </span>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
