import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState } from 'react'
import { BookOpen, Check, Mic, RefreshCw, Sparkles, X } from 'lucide-react'
import type {
  OnboardingQuestion,
  OnboardingReading,
  OnboardingReadingResult,
  OnboardingResult,
  OnboardingVocabResult,
} from '../types/learning'
import {
  answerOnboardingVocab,
  finishOnboarding,
  LEVEL_CEFR,
  levelLabel,
  startOnboarding,
  submitOnboardingReading,
  wordCount,
} from '../lib/learning'
import { useImmersive, useShell } from '../components/shell/ShellContext'
import { Link, OptionList, Page, PageHeader, Ring } from '../components/learn/ui'
import { Mascot } from '../components/Mascot'
import { cn } from '../lib/utils'

const VoiceSession = lazy(() => import('../components/VoiceSession'))

type Phase = 'intro' | 'vocab' | 'reading' | 'summary' | 'speaking-intro' | 'speaking' | 'finishing' | 'result'

const FEEDBACK_MS = 700
const MIN_SUMMARY_WORDS = 10

const STEPS = [
  { label: 'Vocabulary', icon: Sparkles },
  { label: 'Reading', icon: BookOpen },
  { label: 'Speaking', icon: Mic },
]

function stepIndex(phase: Phase): number {
  if (phase === 'vocab') return 0
  if (phase === 'reading' || phase === 'summary') return 1
  if (phase === 'speaking-intro' || phase === 'speaking' || phase === 'finishing') return 2
  return phase === 'result' ? 3 : -1
}

function Stepper({ phase }: { phase: Phase }) {
  const at = stepIndex(phase)
  return (
    <ol className="mb-6 flex items-center gap-2" aria-label="Check-in steps">
      {STEPS.map((s, i) => {
        const done = i < at
        const current = i === at
        return (
          <li key={s.label} className="flex flex-1 items-center gap-2" aria-current={current ? 'step' : undefined}>
            <span
              className={cn(
                'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-xs font-bold',
                done ? 'border-moss bg-moss text-white' : current ? 'border-ember bg-ember-soft text-ember-ink' : 'border-line bg-white text-slate-soft',
              )}
            >
              {done ? <Check className="h-4 w-4" aria-hidden="true" /> : i + 1}
            </span>
            <span className={cn('text-sm font-bold', current ? 'text-slate-deep' : 'text-slate-soft')}>
              {s.label}
              {done && <span className="sr-only"> (done)</span>}
            </span>
            {i < STEPS.length - 1 && <span className="h-px flex-1 bg-line" aria-hidden="true" />}
          </li>
        )
      })}
    </ol>
  )
}

function ErrorLine({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-error/30 bg-error-soft px-4 py-3 text-sm text-slate-deep">
      <span className="flex-1">{message}</span>
      {onRetry && (
        <button type="button" onClick={onRetry} className="btn-secondary px-3 py-1.5 text-xs">
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Try again
        </button>
      )}
    </div>
  )
}

interface Feedback {
  choice: number | null
  correct: boolean
  correctIndex: number
}

function VocabStep({
  attemptId,
  first,
  onDone,
}: {
  attemptId: string
  first: OnboardingQuestion
  onDone: (res: OnboardingVocabResult) => void
}) {
  const [question, setQuestion] = useState(first)
  const [startedAt, setStartedAt] = useState(() => Date.now())
  const [now, setNow] = useState(() => Date.now())
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const sentRef = useRef<string | null>(null)
  const [sentId, setSentId] = useState<string | null>(null)
  const pendingRef = useRef<number | null>(null)

  const limitMs = (question.timeLimitSec || 20) * 1000
  const leftMs = Math.max(0, limitMs - (now - startedAt))

  const send = async (choice: number | null) => {
    if (sentRef.current === question.id) return
    sentRef.current = question.id
    setSentId(question.id)
    pendingRef.current = choice
    setSelected(choice)
    setError(null)
    const elapsedMs = Math.min(Date.now() - startedAt, limitMs)
    try {
      const res = await answerOnboardingVocab(attemptId, { questionId: question.id, choice, elapsedMs })
      setFeedback({ choice, correct: res.correct, correctIndex: res.correctIndex })
      setTimeout(() => {
        if (res.next) {
          setQuestion(res.next)
          setFeedback(null)
          setSelected(null)
          const t = Date.now()
          setStartedAt(t)
          setNow(t)
        } else {
          onDone(res)
        }
      }, FEEDBACK_MS)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We couldn’t send that answer.')
    }
  }

  const retry = () => {
    sentRef.current = null
    void send(pendingRef.current)
  }

  const onTick = useEffectEvent(() => {
    const t = Date.now()
    setNow(t)
    if (!feedback && !error && sentRef.current !== question.id && t - startedAt >= limitMs) void send(null)
  })
  useEffect(() => {
    const id = setInterval(() => onTick(), 250)
    return () => clearInterval(id)
  }, [])

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.target instanceof HTMLElement && e.target.closest('input, textarea')) return
    const n = Number(e.key)
    if (n >= 1 && n <= question.options.length) {
      e.preventDefault()
      void send(n - 1)
    }
  })
  useEffect(() => {
    const h = (e: KeyboardEvent) => onKey(e)
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])

  const leftSec = Math.ceil(leftMs / 1000)
  return (
    <section className="card p-5 sm:p-7" aria-labelledby="vocab-q">
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="text-xs font-bold uppercase tracking-wider text-slate-soft">
          Question {question.index + 1} of {question.total}
        </p>
        <Ring
          value={feedback ? 0 : leftMs}
          max={limitMs}
          size={48}
          tone={leftSec <= 5 ? 'error' : leftSec <= 10 ? 'gold' : 'ember'}
          label={`${leftSec} seconds left`}
        >
          {feedback ? '–' : leftSec}
        </Ring>
      </div>
      <p className="font-display text-3xl font-semibold text-slate-deep">{question.word}</p>
      <h2 id="vocab-q" className="mb-4 mt-1 text-sm text-slate-soft">
        {question.prompt}
      </h2>
      <OptionList
        name={question.prompt || `Meaning of ${question.word}`}
        options={question.options}
        selected={selected}
        onSelect={(i) => void send(i)}
        correctIndex={feedback ? feedback.correctIndex : undefined}
        disabled={Boolean(feedback) || sentId === question.id}
      />
      <p className="mt-3 min-h-5 text-sm font-semibold" aria-live="polite">
        {feedback ? (
          feedback.correct ? (
            <span className="text-moss">Right.</span>
          ) : feedback.choice === null ? (
            <span className="text-ember-ink">Time’s up. On to the next one.</span>
          ) : (
            <span className="text-ember-ink">Not quite. On to the next one.</span>
          )
        ) : (
          <span className="text-slate-soft">
            Press <kbd className="rounded border border-line bg-cream px-1 font-sans">1</kbd>–<kbd className="rounded border border-line bg-cream px-1 font-sans">4</kbd> or tap an answer.
          </span>
        )}
      </p>
      {error && <ErrorLine message={error} onRetry={retry} />}
    </section>
  )
}

function ReadingStep({
  attemptId,
  reading,
  onDone,
}: {
  attemptId: string
  reading: OnboardingReading
  onDone: () => void
}) {
  const [startedAt] = useState(() => Date.now())
  const [readingMs, setReadingMs] = useState<number | null>(null)
  const [summary, setSummary] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<OnboardingReadingResult | null>(null)
  const words = wordCount(summary)

  const submit = async () => {
    if (readingMs === null) return
    if (words < MIN_SUMMARY_WORDS) {
      setError(`Write at least ${MIN_SUMMARY_WORDS} words.`)
      return
    }
    setBusy(true)
    setError(null)
    try {
      setResult(await submitOnboardingReading(attemptId, { readingMs, summary: summary.trim() }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We couldn’t check your summary.')
    } finally {
      setBusy(false)
    }
  }

  if (result) {
    return (
      <section className="card p-5 sm:p-7" aria-label="Reading result">
        <h2 className="font-display text-2xl font-semibold text-slate-deep">Nicely done</h2>
        <dl className="mt-4 grid grid-cols-2 gap-3">
          <div className="rounded-2xl bg-cream p-3">
            <dt className="text-xs font-bold text-slate-soft">Reading speed</dt>
            <dd className="font-display text-2xl font-semibold text-slate-deep">{Math.round(result.wpm)} wpm</dd>
          </div>
          <div className="rounded-2xl bg-cream p-3">
            <dt className="text-xs font-bold text-slate-soft">Summary score</dt>
            <dd className="font-display text-2xl font-semibold text-slate-deep">{Math.round(result.writing.score)} / 100</dd>
          </div>
        </dl>
        {result.writing.feedback && <p className="mt-4 text-sm leading-relaxed text-slate">{result.writing.feedback}</p>}
        <button type="button" onClick={onDone} className="btn-primary mt-5 px-5 py-2.5 text-sm">
          Continue to speaking
        </button>
      </section>
    )
  }

  return (
    <section className="card p-5 sm:p-7" aria-labelledby="reading-title">
      <p className="eyebrow mb-1">Read at your normal pace</p>
      <h2 id="reading-title" className="font-display text-2xl font-semibold text-slate-deep">
        {reading.title}
      </h2>
      <p className="mt-1 text-xs text-slate-soft">{reading.wordCount} words</p>
      <div className="mt-4 space-y-3 text-[15px] leading-relaxed text-slate-deep">
        {reading.body.split(/\n\s*\n/).map((p, i) => (
          <p key={i}>{p.trim()}</p>
        ))}
      </div>
      {readingMs === null ? (
        <button type="button" onClick={() => setReadingMs(Date.now() - startedAt)} className="btn-primary mt-6 px-5 py-2.5 text-sm">
          I’ve finished reading
        </button>
      ) : (
        <div className="mt-6 border-t border-line pt-5">
          <label htmlFor="onb-summary" className="block text-sm font-bold text-slate-deep">
            Sum it up in a few sentences
          </label>
          <p className="mb-2 text-xs text-slate-soft">What was the article about? Keep it short and cover the main points.</p>
          <textarea
            id="onb-summary"
            rows={5}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            aria-describedby="onb-summary-count"
            className="w-full rounded-2xl border border-line bg-white px-4 py-3 text-sm leading-relaxed text-slate-deep"
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
            <p id="onb-summary-count" className={cn('text-xs font-bold', words >= MIN_SUMMARY_WORDS ? 'text-moss' : 'text-slate-soft')}>
              {words} {words === 1 ? 'word' : 'words'}
              {words < MIN_SUMMARY_WORDS && ` · at least ${MIN_SUMMARY_WORDS}`}
            </p>
            <button type="button" onClick={submit} disabled={busy} className="btn-primary px-5 py-2.5 text-sm">
              {busy ? 'Checking…' : 'Submit summary'}
            </button>
          </div>
          {error && <ErrorLine message={error} />}
        </div>
      )}
    </section>
  )
}

function ResultCard({ result }: { result: OnboardingResult }) {
  const level = Math.round(result.level)
  const stats = [
    { label: 'Vocabulary level', value: String(result.vocabLevel) },
    { label: 'Reading speed', value: `${Math.round(result.readingWpm)} wpm` },
    { label: 'Writing', value: `${Math.round(result.writingScore)} / 100` },
    { label: 'Speaking', value: result.speakingScore === null ? 'Skipped' : `${Math.round(result.speakingScore)} / 100` },
  ]
  return (
    <section className="card relative overflow-hidden p-6 text-center sm:p-8" aria-label="Your result">
      <div className="dawn-sky pointer-events-none absolute inset-x-0 top-0 h-40" aria-hidden="true" />
      <div className="relative">
        <Mascot pose="celebrate" className="mx-auto mb-2 h-28 w-28" />
        <p className="eyebrow">Your level</p>
        <h2 className="mt-1 font-display text-4xl font-semibold text-slate-deep">
          Level {level} · {levelLabel(level)}
        </h2>
        <p className="mt-1 text-sm font-bold text-slate-soft">About CEFR {LEVEL_CEFR[level] ?? '–'}</p>
        <dl className="mx-auto mt-6 grid max-w-xl grid-cols-2 gap-3 sm:grid-cols-4">
          {stats.map((s) => (
            <div key={s.label} className="rounded-2xl border border-line bg-white/80 p-3">
              <dt className="text-[11px] font-bold uppercase tracking-wider text-slate-soft">{s.label}</dt>
              <dd className="mt-1 font-display text-lg font-semibold text-slate-deep">{s.value}</dd>
            </div>
          ))}
        </dl>
        {result.summary && <p className="mx-auto mt-5 max-w-lg text-sm leading-relaxed text-slate">{result.summary}</p>}
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Link href="/" className="btn-primary px-5 py-2.5 text-sm">
            Go to today
          </Link>
          <Link href="/feed" className="btn-secondary px-5 py-2.5 text-sm">
            Browse articles
          </Link>
        </div>
      </div>
    </section>
  )
}

export default function OnboardingPage() {
  const { user, refreshProfile } = useShell()
  const [phase, setPhase] = useState<Phase>('intro')
  const [attemptId, setAttemptId] = useState<string | null>(null)
  const [first, setFirst] = useState<OnboardingQuestion | null>(null)
  const [reading, setReading] = useState<OnboardingReading | null>(null)
  const [result, setResult] = useState<OnboardingResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const spokeRef = useRef(false)
  useImmersive(phase === 'speaking')

  const begin = async () => {
    setBusy(true)
    setError(null)
    try {
      const s = await startOnboarding()
      setAttemptId(s.attemptId)
      setFirst(s.question)
      setPhase('vocab')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We couldn’t start the check-in.')
    } finally {
      setBusy(false)
    }
  }

  const finish = async (skipSpeaking: boolean) => {
    if (!attemptId) return
    setPhase('finishing')
    setError(null)
    try {
      const r = await finishOnboarding(attemptId, { skipSpeaking })
      setResult(r)
      setPhase('result')
      refreshProfile()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We couldn’t work out your level.')
    }
  }

  if (phase === 'speaking' && attemptId) {
    return (
      <Suspense fallback={<p className="py-24 text-center text-sm font-semibold text-slate-soft" role="status">Preparing the speaking check…</p>}>
        <VoiceSession
          user={user}
          mode="assessment"
          attemptId={attemptId}
          title="Speaking check"
          subtitle="A short, friendly chat"
          closeLabel="See my result"
          onComplete={(r) => {
            spokeRef.current = r.turnCount > 0
          }}
          onEndSession={() => void finish(!spokeRef.current)}
        />
      </Suspense>
    )
  }

  return (
    <Page className="max-w-3xl">
      <PageHeader eyebrow="Level check-in" title="Let’s find your level" subtitle="Three short steps, about 10 minutes. You can retake it any time." />
      {phase !== 'intro' && <Stepper phase={phase} />}

      {phase === 'intro' && (
        <section className="card p-6 sm:p-8" aria-label="About the check-in">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
            <Mascot pose="wave" className="h-24 w-24 shrink-0" />
            <ol className="space-y-3 text-sm text-slate">
              <li>
                <span className="font-bold text-slate-deep">1. Vocabulary.</span> Ten words, 20 seconds each. They get harder as you go.
              </li>
              <li>
                <span className="font-bold text-slate-deep">2. Reading.</span> Read a short article, then sum it up in your own words.
              </li>
              <li>
                <span className="font-bold text-slate-deep">3. Speaking.</span> A 90-second chat with kastu. You can skip it.
              </li>
            </ol>
          </div>
          <button type="button" onClick={begin} disabled={busy} className="btn-primary mt-6 px-6 py-3 text-sm">
            {busy ? 'Starting…' : 'Start'}
          </button>
          {error && <ErrorLine message={error} onRetry={begin} />}
        </section>
      )}

      {phase === 'vocab' && attemptId && first && (
        <VocabStep
          attemptId={attemptId}
          first={first}
          onDone={(res) => {
            if (res.reading) {
              setReading(res.reading)
              setPhase('reading')
            } else {
              setPhase('speaking-intro')
            }
          }}
        />
      )}

      {(phase === 'reading' || phase === 'summary') && attemptId && reading && (
        <ReadingStep attemptId={attemptId} reading={reading} onDone={() => setPhase('speaking-intro')} />
      )}

      {phase === 'speaking-intro' && (
        <section className="card p-6 sm:p-8" aria-label="Speaking check">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
            <Mascot pose="listening" className="h-24 w-24 shrink-0" />
            <div>
              <h2 className="font-display text-2xl font-semibold text-slate-deep">A 90-second chat</h2>
              <p className="mt-1 text-sm leading-relaxed text-slate-soft">
                kastu asks three easy questions about you. Just answer naturally; nobody else hears it. You’ll need a microphone.
              </p>
            </div>
          </div>
          <div className="mt-6 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                spokeRef.current = false
                setPhase('speaking')
              }}
              className="btn-primary px-5 py-2.5 text-sm"
            >
              <Mic className="h-4 w-4" aria-hidden="true" />
              Start the speaking check
            </button>
            <button type="button" onClick={() => void finish(true)} className="btn-secondary px-5 py-2.5 text-sm">
              <X className="h-4 w-4" aria-hidden="true" />
              Skip this step
            </button>
          </div>
        </section>
      )}

      {phase === 'finishing' &&
        (error ? (
          <ErrorLine message={error} onRetry={() => void finish(!spokeRef.current)} />
        ) : (
          <p className="card p-8 text-center text-sm font-semibold text-slate-soft" role="status">
            Working out your level…
          </p>
        ))}

      {phase === 'result' && result && <ResultCard result={result} />}
    </Page>
  )
}
