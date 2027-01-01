import * as Dialog from '@radix-ui/react-dialog'
import { ArrowRight, Clock, Lightbulb, MessageCircle, Sparkles } from 'lucide-react'
import type { GrammarCorrection } from '../types'
import { formatDuration } from '../lib/messages'
import { Mascot } from './Mascot'
import { Emoji } from './Emoji'

interface SessionSummaryModalProps {
  isOpen: boolean
  durationSeconds: number
  turnCount: number
  corrections: GrammarCorrection[]
  onClose: () => void
  closeLabel?: string
}

function encouragement(turns: number, tips: number): string {
  if (turns === 0) return 'Every song starts with a single note. Come back whenever you’re ready to speak.'
  if (tips === 0) return 'Smooth and clear — no corrections needed this time. Lovely work.'
  return 'You kept the conversation going. Here are a few phrases to carry with you.'
}

export function SessionSummaryModal({
  isOpen,
  durationSeconds,
  turnCount,
  corrections,
  onClose,
  closeLabel = 'Back to Topics',
}: SessionSummaryModalProps) {
  const stats = [
    { label: 'Duration', value: formatDuration(durationSeconds), emoji: 'star' as const, icon: Clock },
    { label: 'Turns', value: String(turnCount), emoji: 'streak' as const, icon: MessageCircle },
    { label: 'Tips', value: String(corrections.length), emoji: 'great' as const, icon: Sparkles },
  ]

  return (
    <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-deep/45 backdrop-blur-sm animate-fade-in" />
        <Dialog.Content
          className="fixed left-1/2 top-1/2 z-50 max-h-[92dvh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[2rem] border border-line bg-cream p-6 text-center shadow-lift animate-fade-up focus:outline-none sm:p-8"
        >
          <div className="dawn-sky pointer-events-none absolute inset-x-0 top-0 h-40 rounded-t-[2rem]" aria-hidden="true" />
          <div className="relative">
            <Mascot pose="celebrate" className="mx-auto -mt-2 mb-2 h-32 w-32" />
            <Dialog.Title className="font-display text-3xl font-semibold text-slate-deep">Session Completed!</Dialog.Title>
            <Dialog.Description className="mx-auto mt-2 mb-6 max-w-xs text-sm leading-relaxed text-slate-soft">
              {encouragement(turnCount, corrections.length)}
            </Dialog.Description>

            <dl className="mb-6 grid grid-cols-3 gap-3">
              {stats.map((s) => (
                <div key={s.label} className="flex flex-col items-center rounded-2xl border border-line bg-white/80 p-3">
                  <dt className="order-2 text-[11px] font-bold uppercase tracking-wider text-slate-soft">{s.label}</dt>
                  <dd className="order-1 flex flex-col items-center">
                    <Emoji name={s.emoji} icon={s.icon} className="mb-1 h-6 w-6" iconClassName="text-ember-ink" />
                    <span className="font-display text-xl font-semibold text-slate-deep">{s.value}</span>
                  </dd>
                </div>
              ))}
            </dl>

            {corrections.length > 0 && (
              <section className="mb-6 rounded-2xl border border-line bg-white/80 p-4 text-left" aria-labelledby="recap-heading">
                <h3 id="recap-heading" className="mb-3 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate">
                  <Lightbulb className="h-3.5 w-3.5 text-ember-ink" aria-hidden="true" />
                  Phrases to remember
                </h3>
                <ul className="max-h-44 space-y-2.5 overflow-y-auto pr-1">
                  {corrections.map((c, i) => (
                    <li key={`${c.original}-${i}`} className="text-sm leading-snug">
                      <span className="block text-slate-soft line-through decoration-error/50">{c.original}</span>
                      <span className="flex items-start gap-1 font-semibold text-moss">
                        <ArrowRight className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{c.corrected}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <button type="button" onClick={onClose} className="btn-primary w-full py-3.5 text-base">
              {closeLabel}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export default SessionSummaryModal
