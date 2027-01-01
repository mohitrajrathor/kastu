import { useCallback, useEffect, useRef, useState } from 'react'
import { Link2, Play, RotateCcw, Undo2 } from 'lucide-react'
import type { GameResult, PhraseMatchRound } from '../../types/learning'
import { errorStatus, getPhraseMatchRound, submitPhraseMatch } from '../../lib/learning'
import { cn } from '../../lib/utils'
import { Ring } from '../learn/ui'
import { GameResultCard } from './shared'
import { clock } from './gameUtils'

type Phase =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'playing'; round: PhraseMatchRound; startedAt: number }
  | { kind: 'submitting' }
  | { kind: 'result'; result: GameResult }
  | { kind: 'error'; message: string }

/**
 * Phrase Match: pick a situation, then the phrase you'd say in it. Pairs can be
 * undone. The round is submitted as soon as every situation has a phrase, or
 * when the 90 seconds run out (with whatever is paired by then).
 */
export function PhraseMatchGame({ onFinished }: { onFinished?: (r: GameResult) => void }) {
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [matches, setMatches] = useState<Record<string, string>>({})
  const [selected, setSelected] = useState<string | null>(null)
  const [now, setNow] = useState(0)
  const doneRef = useRef(false)

  const start = useCallback(async () => {
    setPhase({ kind: 'loading' })
    try {
      const round = await getPhraseMatchRound()
      doneRef.current = false
      const t = Date.now()
      setMatches({})
      setSelected(null)
      setNow(t)
      setPhase({ kind: 'playing', round, startedAt: t })
    } catch (err) {
      setPhase({ kind: 'error', message: err instanceof Error ? err.message : 'We couldn’t start a round.' })
    }
  }, [])

  const finish = useCallback(
    async (roundId: string, startedAt: number, final: Record<string, string>) => {
      if (doneRef.current) return
      doneRef.current = true
      setPhase({ kind: 'submitting' })
      try {
        const result = await submitPhraseMatch(roundId, final, Math.max(0, Date.now() - startedAt))
        setPhase({ kind: 'result', result })
        onFinished?.(result)
      } catch (err) {
        setPhase({
          kind: 'error',
          message:
            errorStatus(err) === 410
              ? 'That round ran out of time before it reached us. Start a fresh one.'
              : err instanceof Error
                ? err.message
                : 'We couldn’t score that round.',
        })
      }
    },
    [onFinished],
  )

  const playing = phase.kind === 'playing' ? phase : null
  const matchesRef = useRef(matches)
  useEffect(() => {
    matchesRef.current = matches
  }, [matches])

  useEffect(() => {
    if (!playing) return
    const deadline = playing.startedAt + playing.round.durationSec * 1000
    const id = setInterval(() => {
      const t = Date.now()
      setNow(t)
      if (t >= deadline) void finish(playing.round.roundId, playing.startedAt, matchesRef.current)
    }, 250)
    return () => clearInterval(id)
  }, [playing, finish])

  const pickPhrase = (phraseId: string) => {
    if (!playing || !selected || doneRef.current) return
    const next: Record<string, string> = {}
    for (const [s, p] of Object.entries(matches)) if (p !== phraseId && s !== selected) next[s] = p
    next[selected] = phraseId
    setMatches(next)
    setSelected(null)
    if (Object.keys(next).length === playing.round.situations.length) {
      void finish(playing.round.roundId, playing.startedAt, next)
    }
  }

  const unpair = (situationId: string) => {
    setMatches((m) => {
      const next = { ...m }
      delete next[situationId]
      return next
    })
    setSelected(situationId)
  }

  if (phase.kind === 'idle') {
    return (
      <div className="card flex flex-col items-center p-6 text-center sm:p-8">
        <span className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-moss-soft text-moss">
          <Link2 className="h-6 w-6" aria-hidden="true" />
        </span>
        <h2 className="font-display text-2xl font-semibold text-slate-deep">Phrase Match</h2>
        <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-slate-soft">
          You get 90 seconds. Choose a situation, then the phrase that fits it. Finish early for a time bonus.
        </p>
        <button type="button" onClick={() => void start()} className="btn-primary mt-5 px-6 py-3 text-sm">
          <Play className="h-4 w-4" aria-hidden="true" />
          Start
        </button>
      </div>
    )
  }

  if (phase.kind === 'loading' || phase.kind === 'submitting') {
    return (
      <div className="card flex min-h-[18rem] flex-col items-center justify-center p-6 text-center" role="status" aria-busy="true">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-line border-t-moss motion-reduce:animate-none" aria-hidden="true" />
        <p className="mt-3 text-sm font-semibold text-slate-soft">
          {phase.kind === 'loading' ? 'Getting the phrases ready…' : 'Checking your matches…'}
        </p>
      </div>
    )
  }

  if (phase.kind === 'error') {
    return (
      <div className="card flex flex-col items-center p-6 text-center" role="alert">
        <p className="font-display text-xl font-semibold text-slate-deep">That round didn’t count</p>
        <p className="mt-1.5 max-w-sm text-sm text-slate-soft">{phase.message}</p>
        <button type="button" onClick={() => void start()} className="btn-secondary mt-5 px-5 py-2.5 text-sm">
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          Start a new round
        </button>
      </div>
    )
  }

  if (phase.kind === 'result') {
    return <GameResultCard title="Phrase Match" result={phase.result} onPlayAgain={() => void start()} />
  }

  const { round, startedAt } = phase
  const left = Math.max(0, round.durationSec - (now - startedAt) / 1000)
  const phraseText = (id: string) => round.phrases.find((p) => p.id === id)?.text ?? ''
  const used = new Set(Object.values(matches))
  const pairedCount = Object.keys(matches).length

  return (
    <div className="card p-5 sm:p-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="text-xs font-bold uppercase tracking-wider text-slate-soft" aria-live="polite">
          {pairedCount} of {round.situations.length} paired
        </p>
        <Ring value={left} max={round.durationSec} size={48} tone={left <= 15 ? 'error' : left <= 30 ? 'gold' : 'moss'} label={`${clock(left)} left`}>
          {Math.ceil(left)}
        </Ring>
      </div>
      <p className="mb-4 text-sm text-slate-soft">
        {selected ? 'Now pick the phrase that fits.' : 'Pick a situation first.'}
      </p>
      <div className="grid gap-5 md:grid-cols-2">
        <section aria-labelledby="pm-situations">
          <h3 id="pm-situations" className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate">
            Situations
          </h3>
          <ul className="space-y-2">
            {round.situations.map((s) => {
              const pairedWith = matches[s.id]
              const isSel = selected === s.id
              return (
                <li key={s.id}>
                  {pairedWith ? (
                    <div className="flex items-start gap-2 rounded-2xl border border-moss/40 bg-moss-soft px-4 py-3 text-sm">
                      <div className="min-w-0 flex-1">
                        <p className="text-slate-deep">{s.text}</p>
                        <p className="mt-1 font-bold text-moss">“{phraseText(pairedWith)}”</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => unpair(s.id)}
                        className="shrink-0 rounded-full p-1.5 text-moss hover:bg-white"
                        aria-label={`Unpair: ${s.text}`}
                      >
                        <Undo2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setSelected(isSel ? null : s.id)}
                      aria-pressed={isSel}
                      className={cn(
                        'w-full rounded-2xl border px-4 py-3 text-left text-sm transition-colors',
                        isSel ? 'border-ember bg-ember-soft font-semibold text-slate-deep' : 'border-line bg-white/80 text-slate-deep hover:border-ember/60',
                      )}
                    >
                      {s.text}
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
        <section aria-labelledby="pm-phrases">
          <h3 id="pm-phrases" className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate">
            Phrases
          </h3>
          <ul className="space-y-2">
            {round.phrases.map((p) => {
              const isUsed = used.has(p.id)
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => pickPhrase(p.id)}
                    disabled={!selected}
                    aria-pressed={isUsed}
                    className={cn(
                      'w-full rounded-2xl border px-4 py-3 text-left text-sm font-semibold transition-colors disabled:cursor-not-allowed',
                      isUsed ? 'border-line bg-sand/60 text-slate-soft' : 'border-line bg-white/80 text-slate-deep enabled:hover:border-moss',
                      !selected && !isUsed && 'opacity-70',
                    )}
                  >
                    “{p.text}”
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      </div>
    </div>
  )
}

export default PhraseMatchGame
