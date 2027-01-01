import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { Play, RotateCcw, Zap } from 'lucide-react'
import type { GameResult, WordSprintAnswer, WordSprintRound } from '../../types/learning'
import { errorStatus, getWordSprintRound, submitWordSprint } from '../../lib/learning'
import { cn } from '../../lib/utils'
import { Ring } from '../learn/ui'
import { GameResultCard } from './shared'
import { clock, isTypingTarget } from './gameUtils'

export interface WordSprintGameProps {
  /** smaller layout for the practice flow's step 8 */
  compact?: boolean
  /** called once the round is scored by the server */
  onFinished?: (result: GameResult) => void
  /** show "Play again" on the result screen (the games page); practice hides it */
  showPlayAgain?: boolean
}

type Phase =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'playing'; round: WordSprintRound; startedAt: number }
  | { kind: 'submitting' }
  | { kind: 'result'; result: GameResult }
  | { kind: 'error'; message: string }

/** How long the picked option stays highlighted before the next word. */
const ADVANCE_MS = 160

/**
 * Word Sprint: 60 seconds, one word at a time, four meanings. Correctness is
 * checked server-side, so the learner sees "answered" feedback while playing
 * and the score on the result screen. Unanswered words are left out of the
 * submission (they simply don't score).
 */
export function WordSprintGame({ compact = false, onFinished, showPlayAgain = false }: WordSprintGameProps) {
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [index, setIndex] = useState(0)
  const [picked, setPicked] = useState<number | null>(null)
  const [now, setNow] = useState(0)
  const answersRef = useRef<WordSprintAnswer[]>([])
  const shownAtRef = useRef(0)
  const doneRef = useRef(false)
  const advanceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (advanceRef.current) clearTimeout(advanceRef.current)
    },
    [],
  )

  const start = useCallback(async () => {
    setPhase({ kind: 'loading' })
    try {
      const round = await getWordSprintRound()
      answersRef.current = []
      doneRef.current = false
      const t = Date.now()
      shownAtRef.current = t
      setIndex(0)
      setPicked(null)
      setNow(t)
      setPhase({ kind: 'playing', round, startedAt: t })
    } catch (err) {
      setPhase({ kind: 'error', message: err instanceof Error ? err.message : 'We couldn’t start a round.' })
    }
  }, [])

  const finish = useCallback(
    async (roundId: string) => {
      if (doneRef.current) return
      doneRef.current = true
      if (advanceRef.current) clearTimeout(advanceRef.current)
      setPhase({ kind: 'submitting' })
      try {
        const result = await submitWordSprint(roundId, answersRef.current)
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

  // countdown: tick a few times a second, submit when the time is up
  useEffect(() => {
    if (!playing) return
    const deadline = playing.startedAt + playing.round.durationSec * 1000
    const id = setInterval(() => {
      const t = Date.now()
      setNow(t)
      if (t >= deadline) void finish(playing.round.roundId)
    }, 250)
    return () => clearInterval(id)
  }, [playing, finish])

  const answer = (choice: number) => {
    if (!playing || picked !== null || doneRef.current) return
    const q = playing.round.questions[index]
    if (!q || choice < 0 || choice >= q.options.length) return
    const t = Date.now()
    answersRef.current = [...answersRef.current, { id: q.id, choice, ms: Math.max(0, t - shownAtRef.current) }]
    setPicked(choice)
    const last = index >= playing.round.questions.length - 1
    advanceRef.current = setTimeout(() => {
      advanceRef.current = null
      if (last) {
        void finish(playing.round.roundId)
        return
      }
      shownAtRef.current = Date.now()
      setPicked(null)
      setIndex((i) => i + 1)
    }, ADVANCE_MS)
  }

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (isTypingTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return
    const n = Number(e.key)
    if (Number.isInteger(n) && n >= 1 && n <= 4) {
      e.preventDefault()
      answer(n - 1)
    }
  })
  useEffect(() => {
    if (!playing) return
    const h = (e: KeyboardEvent) => onKey(e)
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [playing])

  const pad = compact ? 'p-5' : 'p-6 sm:p-8'

  if (phase.kind === 'idle') {
    return (
      <div className={cn('card flex flex-col items-center text-center', pad)}>
        <span className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-ember-soft text-ember-ink">
          <Zap className="h-6 w-6" aria-hidden="true" />
        </span>
        <h2 className="font-display text-2xl font-semibold text-slate-deep">Word Sprint</h2>
        <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-slate-soft">
          You get 60 seconds. Pick the meaning of each word, using the mouse or the keys 1 to 4. Faster right answers score a bonus.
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
      <div className={cn('card flex min-h-[18rem] flex-col items-center justify-center text-center', pad)} role="status" aria-busy="true">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-line border-t-ember motion-reduce:animate-none" aria-hidden="true" />
        <p className="mt-3 text-sm font-semibold text-slate-soft">
          {phase.kind === 'loading' ? 'Getting the words ready…' : 'Adding up your score…'}
        </p>
      </div>
    )
  }

  if (phase.kind === 'error') {
    return (
      <div className={cn('card flex flex-col items-center text-center', pad)} role="alert">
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
    return (
      <GameResultCard
        title="Word Sprint"
        result={phase.result}
        compact={compact}
        onPlayAgain={showPlayAgain ? () => void start() : undefined}
      />
    )
  }

  const { round, startedAt } = phase
  const q = round.questions[Math.min(index, round.questions.length - 1)]
  const left = Math.max(0, round.durationSec - (now - startedAt) / 1000)
  const tone = left <= 10 ? 'error' : left <= 20 ? 'gold' : 'ember'

  return (
    <div className={cn('card', pad)}>
      <div className="mb-5 flex items-center justify-between gap-3">
        <p className="text-xs font-bold uppercase tracking-wider text-slate-soft">
          Word {Math.min(index + 1, round.questions.length)} of {round.questions.length}
        </p>
        <Ring value={left} max={round.durationSec} size={48} tone={tone} label={`${clock(left)} left`}>
          {Math.ceil(left)}
        </Ring>
      </div>
      {q ? (
        <>
          <p className="mb-1 text-xs font-bold text-slate-soft">What does this word mean?</p>
          <h2 className={cn('mb-5 font-display font-semibold text-slate-deep', compact ? 'text-3xl' : 'text-4xl')} aria-live="polite">
            {q.word}
          </h2>
          <div role="group" aria-label={`Meanings of ${q.word}`} className="grid gap-2 sm:grid-cols-2">
            {q.options.map((o, i) => (
              <button
                key={`${q.id}-${i}`}
                type="button"
                onClick={() => answer(i)}
                disabled={picked !== null}
                aria-pressed={picked === i}
                className={cn(
                  'flex min-h-[3.5rem] items-start gap-3 rounded-2xl border px-4 py-3 text-left text-sm transition-colors disabled:cursor-default',
                  picked === i ? 'border-ember bg-ember-soft font-semibold text-slate-deep' : 'border-line bg-white/80 text-slate-deep hover:border-ember/60',
                )}
              >
                <kbd className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-line bg-cream font-sans text-[10px] font-bold text-slate-soft">
                  {i + 1}
                </kbd>
                <span>{o}</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <p className="text-sm text-slate-soft">No words in this round.</p>
      )}
    </div>
  )
}

export default WordSprintGame
