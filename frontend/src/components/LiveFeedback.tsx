import { ArrowRight, CheckCircle2, Lightbulb, Sparkles } from 'lucide-react'
import type { ChatMessage, GrammarCorrection } from '../types'
import { splitByPhrases } from '../lib/highlight'
import { cn } from '../lib/utils'
import { Emoji } from './Emoji'

const label = (c: GrammarCorrection) => c.error_type.replaceAll('_', ' ')

/** The learner's sentence with the flagged words marked. */
export function HighlightedText({ text, corrections, tone = 'light' }: {
  text: string
  corrections?: GrammarCorrection[]
  tone?: 'light' | 'dark'
}) {
  if (!corrections?.length) return <>{text}</>
  const segments = splitByPhrases(text, corrections.map((c) => c.original))
  return (
    <>
      {segments.map((s, i) =>
        s.hit === null ? (
          <span key={i}>{s.text}</span>
        ) : (
          <mark
            key={i}
            title={`Try: ${corrections[s.hit].corrected}`}
            className={cn(
              'rounded-sm px-0.5 underline decoration-wavy decoration-2 underline-offset-4',
              tone === 'dark'
                ? 'bg-gold/25 text-cream decoration-gold'
                : 'bg-ember-soft text-slate-deep decoration-ember',
            )}
          >
            {s.text}
          </mark>
        ),
      )}
    </>
  )
}

/** Feedback shown directly under the user's bubble in the conversation. */
export function InlineFeedback({ message }: { message: ChatMessage }) {
  if (message.checking) {
    return (
      <p className="mt-1.5 flex items-center gap-1.5 px-1 text-[11px] font-semibold text-slate-soft" role="status">
        <Sparkles className="h-3.5 w-3.5 animate-pulse text-ember-ink" aria-hidden="true" />
        Checking your sentence…
      </p>
    )
  }
  if (!message.corrections) return null
  if (message.corrections.length === 0) {
    return (
      <p className="mt-1.5 flex items-center gap-1.5 px-1 text-[11px] font-semibold text-moss">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
        Sounds natural
      </p>
    )
  }
  return (
    <ul className="mt-2 flex w-full max-w-[85%] flex-col items-end gap-1.5" aria-label="Corrections for this sentence">
      {message.corrections.map((c, i) => (
        <li
          key={`${c.original}-${i}`}
          className="flex max-w-full flex-wrap items-center justify-end gap-x-1.5 gap-y-0.5 rounded-2xl border border-moss/25 bg-moss/[0.07] px-3 py-1.5 text-xs animate-fade-up"
        >
          <span className="text-slate-soft line-through decoration-error/50">{c.original}</span>
          <ArrowRight className="h-3 w-3 shrink-0 text-moss" aria-hidden="true" />
          <span className="font-bold text-moss">{c.corrected}</span>
        </li>
      ))}
    </ul>
  )
}

interface FeedbackTurn {
  id: string
  text: string
  corrections: GrammarCorrection[]
}

/**
 * The always-visible coaching panel: the latest sentence's corrections, large,
 * and everything earlier in the session underneath.
 */
export function LiveFeedbackPanel({ messages, className }: { messages: ChatMessage[]; className?: string }) {
  const userTurns = messages.filter((m) => m.sender === 'user')
  const lastUser = userTurns[userTurns.length - 1]
  const turns: FeedbackTurn[] = userTurns
    .filter((m) => m.corrections && m.corrections.length > 0)
    .map((m) => ({ id: m.id, text: m.text, corrections: m.corrections ?? [] }))
  const total = turns.reduce((n, t) => n + t.corrections.length, 0)
  const latest = lastUser?.corrections?.length ? turns[turns.length - 1] : null
  const earlier = (latest ? turns.slice(0, -1) : turns).slice().reverse()
  const natural = userTurns.filter((m) => m.corrections && m.corrections.length === 0).length

  return (
    <section
      aria-labelledby="feedback-heading"
      className={cn(
        'flex min-h-0 flex-col overflow-hidden rounded-[1.75rem] border-2 border-ember/30 bg-white shadow-lift',
        className,
      )}
    >
      <header className="flex shrink-0 items-center justify-between gap-3 bg-linear-to-r from-ember-soft via-gold-soft to-white px-4 py-2.5 sm:px-5 md:py-3.5">
        <h2 id="feedback-heading" className="flex items-center gap-2 font-display text-lg font-semibold text-slate-deep">
          <Emoji name="tip" icon={Lightbulb} className="h-6 w-6" iconClassName="text-ember-ink" />
          Live feedback
        </h2>
        <span className="flex items-center gap-2 text-[11px] font-bold text-slate">
          {natural > 0 && (
            <span className="rounded-full bg-moss/10 px-2 py-0.5 text-moss" title="Sentences with nothing to fix">
              {natural} natural
            </span>
          )}
          <span className="rounded-full bg-ember-deep px-2 py-0.5 text-white" title="Corrections this session">
            {total} {total === 1 ? 'tip' : 'tips'}
          </span>
        </span>
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-3 sm:px-4 md:py-4" aria-live="polite">
        {/* latest sentence */}
        {lastUser?.checking ? (
          <div className="rounded-2xl border border-line p-4" role="status">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-soft">Checking your sentence…</p>
            <p className="text-sm text-slate">“{lastUser.text}”</p>
            <div className="mt-3 h-2 rounded-full bg-[linear-gradient(90deg,var(--color-sand)_0%,var(--color-ember-soft)_50%,var(--color-sand)_100%)] bg-[length:200%_100%] animate-shimmer" />
          </div>
        ) : latest ? (
          <div key={latest.id}>
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-ember-ink">Your last sentence</p>
            <p className="mb-3 rounded-2xl bg-cream px-3.5 py-2.5 text-sm leading-relaxed text-slate-deep">
              <HighlightedText text={latest.text} corrections={latest.corrections} />
            </p>
            <ol className="space-y-2.5">
              {latest.corrections.map((c, i) => (
                <li
                  key={`${c.original}-${i}`}
                  className="rounded-2xl border border-line bg-white p-3.5 animate-tip-glow"
                  style={{ animationDelay: `${i * 120}ms` }}
                >
                  <span className="mb-1.5 inline-block rounded-full bg-gold-soft px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate">
                    {label(c)}
                  </span>
                  <p className="text-sm text-slate-soft line-through decoration-error/50">
                    <span className="sr-only">You said: </span>
                    {c.original}
                  </p>
                  <p className="mt-0.5 flex items-start gap-1.5 text-base font-bold text-moss">
                    <ArrowRight className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      <span className="sr-only">Better: </span>
                      {c.corrected}
                    </span>
                  </p>
                  {c.explanation && <p className="mt-1.5 text-xs leading-relaxed text-slate-soft">{c.explanation}</p>}
                </li>
              ))}
            </ol>
          </div>
        ) : lastUser?.corrections ? (
          <div className="flex items-start gap-3 rounded-2xl border border-moss/25 bg-moss/[0.06] p-4 animate-fade-up">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-moss" aria-hidden="true" />
            <div>
              <p className="text-sm font-bold text-moss">That sounded natural.</p>
              <p className="mt-0.5 text-xs text-slate-soft">“{lastUser.text}”</p>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-line p-5 text-center">
            <p className="font-display text-base font-semibold text-slate-deep">Corrections appear here, live</p>
            <p className="mx-auto mt-1 max-w-[17rem] text-xs leading-relaxed text-slate-soft">
              Finish a sentence and you’ll see what to fix within a second, while kastu keeps talking.
            </p>
          </div>
        )}

        {earlier.length > 0 && (
          <div className="max-md:hidden">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-soft">Earlier this session</p>
            <ul className="space-y-1.5">
              {earlier.flatMap((t) =>
                t.corrections.map((c, i) => (
                  <li key={`${t.id}-${i}`} className="rounded-xl bg-cream px-3 py-2 text-xs">
                    <span className="text-slate-soft line-through decoration-error/40">{c.original}</span>
                    <ArrowRight className="mx-1 inline h-3 w-3 text-moss" aria-hidden="true" />
                    <span className="font-bold text-moss">{c.corrected}</span>
                  </li>
                )),
              )}
            </ul>
          </div>
        )}
      </div>
    </section>
  )
}
