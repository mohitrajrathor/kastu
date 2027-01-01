import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, BookOpen, Camera, Check, CheckCircle2, Clock, Loader2, Mic, SkipForward, XCircle } from 'lucide-react'
import type {
  Article,
  ArticleVocab,
  PracticeSession,
  Profile,
  QuestionResult,
  ScoredResult,
  StepKey,
  SummaryStepResult,
} from '../../types/learning'
import { getPracticeQuiz, skipStep, submitStep, wordCount, formatMinutes } from '../../lib/learning'
import { useAsync } from '../../hooks/useAsync'
import { cn } from '../../lib/utils'
import { ErrorState, LoadingBlock, OptionList, ProBadge, Link } from '../learn/ui'
import { WordSprintGame } from '../games/WordSprintGame'
import { Mascot } from '../Mascot'

export interface StepProps {
  session: PracticeSession
  article: Article
  /** lift the server's updated session (moves the flow on) */
  onSession: (s: PracticeSession) => void
}

/* ------------------------------------------------------------------ shared */

function useSubmit() {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async <T,>(fn: () => Promise<T>): Promise<T | null> => {
    setPending(true)
    setError(null)
    try {
      return await fn()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.')
      return null
    } finally {
      setPending(false)
    }
  }
  return { pending, error, run }
}

function StepCard({
  eyebrow,
  title,
  intro,
  children,
  footer,
}: {
  eyebrow: string
  title: string
  intro?: ReactNode
  children: ReactNode
  footer?: ReactNode
}) {
  return (
    <section className="card p-5 sm:p-7 animate-fade-up" aria-labelledby="step-title">
      <p className="eyebrow mb-1">{eyebrow}</p>
      <h2 id="step-title" className="font-display text-2xl font-semibold text-slate-deep sm:text-3xl">
        {title}
      </h2>
      {intro && <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-slate-soft">{intro}</p>}
      <div className="mt-5">{children}</div>
      {footer && <div className="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-line pt-5">{footer}</div>}
    </section>
  )
}

function SubmitError({ error }: { error: string | null }) {
  if (!error) return null
  return (
    <p role="alert" className="mr-auto rounded-xl bg-error-soft px-3 py-2 text-xs font-semibold text-error">
      {error}
    </p>
  )
}

function PrimaryButton({
  children,
  onClick,
  pending,
  disabled,
}: {
  children: ReactNode
  onClick: () => void
  pending?: boolean
  disabled?: boolean
}) {
  return (
    <button type="button" onClick={onClick} disabled={pending || disabled} className="btn-primary px-5 py-2.5 text-sm">
      {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
      {children}
      {!pending && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
    </button>
  )
}

function SkipButton({ session, stepKey, onSession }: { session: PracticeSession; stepKey: StepKey; onSession: (s: PracticeSession) => void }) {
  const { pending, error, run } = useSubmit()
  return (
    <>
      <SubmitError error={error} />
      <button
        type="button"
        disabled={pending}
        onClick={async () => {
          const res = await run(() => skipStep(session.id, stepKey))
          if (res) onSession(res.session)
        }}
        className="btn-secondary px-4 py-2.5 text-sm"
      >
        <SkipForward className="h-4 w-4" aria-hidden="true" />
        {pending ? 'Skipping…' : 'Skip this step'}
      </button>
    </>
  )
}

/** Per-question results after a scored step. */
function ResultsList({
  items,
  results,
}: {
  items: { id: string; prompt: string; options: string[] }[]
  results: QuestionResult[]
}) {
  return (
    <ol className="space-y-3">
      {items.map((q, i) => {
        const r = results.find((x) => x.id === q.id)
        return (
          <li key={q.id} className={cn('rounded-2xl border p-4', r?.correct ? 'border-moss/30 bg-moss/[0.05]' : 'border-error/25 bg-error-soft/50')}>
            <p className="flex items-start gap-2 text-sm font-bold text-slate-deep">
              {r?.correct ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-moss" aria-label="Correct" />
              ) : (
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-error" aria-label="Not quite" />
              )}
              <span>
                {i + 1}. {q.prompt}
              </span>
            </p>
            {r && q.options[r.correctIndex] !== undefined && (
              <p className="mt-1.5 pl-6 text-sm text-moss">
                <span className="font-semibold">Answer:</span> {q.options[r.correctIndex]}
              </p>
            )}
            {r?.explanation && <p className="mt-1 pl-6 text-xs leading-relaxed text-slate-soft">{r.explanation}</p>}
          </li>
        )
      })}
    </ol>
  )
}

function ScoreBanner({ result, label }: { result: ScoredResult; label: string }) {
  return (
    <div className="mb-5 flex items-center gap-4 rounded-2xl bg-cream px-4 py-3">
      <p className="font-display text-3xl font-semibold text-slate-deep">
        {result.correct}/{result.total}
      </p>
      <p className="text-sm text-slate-soft">
        {label} · score {result.score}
      </p>
    </div>
  )
}

/* ------------------------------------------------------------------ 1. vocab */

export function VocabStep({ session, article, onSession, onLearning }: StepProps & { onLearning: (words: string[]) => void }) {
  const [marks, setMarks] = useState<Record<string, 'known' | 'learning'>>({})
  const { pending, error, run } = useSubmit()
  const allMarked = article.vocab.every((v) => marks[v.id])

  const submit = async () => {
    // unmarked words count as "learning": better to see them again than to lose them
    const learning = article.vocab.filter((v) => marks[v.id] !== 'known')
    const known = article.vocab.filter((v) => marks[v.id] === 'known')
    const res = await run(() =>
      submitStep(session.id, 'vocab', { learning: learning.map((v) => v.id), known: known.map((v) => v.id) }),
    )
    if (res) {
      onLearning(learning.map((v) => v.word))
      onSession(res.session)
    }
  }

  return (
    <StepCard
      eyebrow="Step 1 · Words"
      title="Words from today’s article"
      intro="Mark the ones you already use. The rest go into your review deck."
      footer={
        <>
          <SubmitError error={error} />
          {!allMarked && <span className="mr-auto text-xs text-slate-soft">Unmarked words are saved as “Learning”.</span>}
          <PrimaryButton onClick={submit} pending={pending}>
            Continue
          </PrimaryButton>
        </>
      }
    >
      {article.vocab.length === 0 ? (
        <p className="text-sm text-slate-soft">No new words for this article. Carry on.</p>
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {article.vocab.map((v) => {
            const mark = marks[v.id]
            return (
              <li key={v.id} className={cn('rounded-3xl border bg-white/80 p-4', mark === 'known' ? 'border-moss/40' : mark === 'learning' ? 'border-ember/40' : 'border-line')}>
                <p className="font-display text-xl font-semibold text-slate-deep">{v.word}</p>
                {v.pronunciation && <p className="text-xs font-semibold text-slate-soft">{v.pronunciation}</p>}
                <p className="mt-1.5 text-sm text-slate-deep">{v.definition}</p>
                <p className="mt-1 text-sm italic text-slate-soft">“{v.example}”</p>
                <div className="mt-3 flex gap-2" role="group" aria-label={`How well do you know ${v.word}?`}>
                  <button
                    type="button"
                    aria-pressed={mark === 'known'}
                    onClick={() => setMarks((m) => ({ ...m, [v.id]: 'known' }))}
                    className={cn(
                      'rounded-full border px-3 py-1.5 text-xs font-bold transition-colors',
                      mark === 'known' ? 'border-moss bg-moss text-white' : 'border-line bg-white text-slate hover:border-moss',
                    )}
                  >
                    I know it
                  </button>
                  <button
                    type="button"
                    aria-pressed={mark === 'learning'}
                    onClick={() => setMarks((m) => ({ ...m, [v.id]: 'learning' }))}
                    className={cn(
                      'rounded-full border px-3 py-1.5 text-xs font-bold transition-colors',
                      mark === 'learning' ? 'border-ember-deep bg-ember-deep text-white' : 'border-line bg-white text-slate hover:border-ember',
                    )}
                  >
                    Learning
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </StepCard>
  )
}

/* ------------------------------------------------------------------ 2. phrases */

export function PhrasesStep({ session, article, onSession }: StepProps) {
  const { pending, error, run } = useSubmit()
  return (
    <StepCard
      eyebrow="Step 2 · Phrases"
      title="Phrases worth borrowing"
      intro="Read each one out loud once. You’ll meet them again in the article."
      footer={
        <>
          <SubmitError error={error} />
          <PrimaryButton
            pending={pending}
            onClick={async () => {
              const res = await run(() => submitStep(session.id, 'phrases', {}))
              if (res) onSession(res.session)
            }}
          >
            Continue
          </PrimaryButton>
        </>
      }
    >
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {article.phrases.map((p) => (
          <li key={p.id} className="rounded-3xl border border-line bg-white/80 p-4">
            <p className="font-display text-lg font-semibold text-slate-deep">{p.phrase}</p>
            <p className="mt-1 text-sm text-slate-deep">{p.meaning}</p>
            <p className="mt-1 text-sm italic text-slate-soft">“{p.example}”</p>
          </li>
        ))}
      </ul>
    </StepCard>
  )
}

/* ------------------------------------------------------------------ 3. read */

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function HighlightedBody({ body, vocab }: { body: string; vocab: ArticleVocab[] }) {
  const [open, setOpen] = useState<string | null>(null)
  const paragraphs = body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
  const words = [...vocab].sort((a, b) => b.word.length - a.word.length)
  const re = words.length ? new RegExp(`\\b(${words.map((v) => escapeRe(v.word)).join('|')})(?:s|es|d|ed|ing)?\\b`, 'gi') : null
  const find = (hit: string) => words.find((v) => hit.toLowerCase().startsWith(v.word.toLowerCase()))
  let n = 0

  return (
    <div className="space-y-4 text-[1.05rem] leading-[1.8] text-slate-deep">
      {paragraphs.map((para, pi) => {
        if (!re) return <p key={pi}>{para}</p>
        const parts: ReactNode[] = []
        let last = 0
        for (const m of para.matchAll(re)) {
          const at = m.index ?? 0
          if (at > last) parts.push(para.slice(last, at))
          const v = find(m[0])
          const id = `w-${n++}`
          const isOpen = open === id
          parts.push(
            <span key={id} className="relative inline-block">
              <button
                type="button"
                aria-expanded={isOpen}
                aria-label={`${m[0]}: show meaning`}
                onClick={() => setOpen(isOpen ? null : id)}
                className="rounded-md bg-gold-soft px-0.5 font-semibold text-slate-deep underline decoration-ember decoration-2 underline-offset-4 hover:bg-ember-soft"
              >
                {m[0]}
              </button>
              {isOpen && v && (
                <span
                  role="tooltip"
                  className="absolute left-0 top-full z-20 mt-1 block w-64 rounded-2xl border border-line bg-white p-3 text-left text-sm font-normal leading-snug text-slate-deep shadow-lift animate-fade-in"
                >
                  <span className="block font-bold">{v.word}</span>
                  {v.definition}
                </span>
              )}
            </span>,
          )
          last = at + m[0].length
        }
        if (last < para.length) parts.push(para.slice(last))
        return <p key={pi}>{parts}</p>
      })}
    </div>
  )
}

export function ReadStep({ session, article, onSession }: StepProps) {
  const startRef = useRef(0)
  const [seconds, setSeconds] = useState(0)
  const [wpm, setWpm] = useState<{ wpm: number; next: PracticeSession } | null>(null)
  const { pending, error, run } = useSubmit()

  useEffect(() => {
    startRef.current = Date.now()
    const id = setInterval(() => setSeconds(Math.floor((Date.now() - startRef.current) / 1000)), 1000)
    return () => clearInterval(id)
  }, [])

  const finish = async () => {
    const readingMs = Math.max(1000, Date.now() - startRef.current)
    const res = await run(() => submitStep(session.id, 'read', { readingMs }))
    if (res) setWpm({ wpm: res.result.wpm, next: res.session })
  }

  return (
    <StepCard
      eyebrow="Step 3 · Read"
      title={article.title}
      intro="Read at your normal pace. Tap a highlighted word for its meaning."
      footer={
        wpm ? (
          <>
            <p className="mr-auto text-sm text-slate" role="status">
              You read at <strong className="font-bold text-slate-deep">{Math.round(wpm.wpm)} words a minute</strong>.
            </p>
            <PrimaryButton onClick={() => onSession(wpm.next)}>Continue</PrimaryButton>
          </>
        ) : (
          <>
            <SubmitError error={error} />
            <PrimaryButton onClick={finish} pending={pending}>
              I’ve finished reading
            </PrimaryButton>
          </>
        )
      }
    >
      <p className="mb-4 inline-flex items-center gap-1.5 rounded-full bg-sand px-3 py-1 text-xs font-bold tabular-nums text-slate" aria-label={`Reading for ${formatMinutes(seconds)}`}>
        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
        <span className="font-semibold text-slate-soft">· about {article.readingMinutes} min</span>
      </p>
      <article className="max-w-prose">
        <HighlightedBody body={article.body} vocab={article.vocab} />
      </article>
    </StepCard>
  )
}

/* ------------------------------------------------------------------ 4. comprehension & 7. quiz */

function McqSet({
  items,
  answers,
  onAnswer,
}: {
  items: { id: string; prompt: string; options: string[] }[]
  answers: Record<string, number>
  onAnswer: (id: string, i: number) => void
}) {
  return (
    <ol className="space-y-5">
      {items.map((q, i) => (
        <li key={q.id}>
          <p className="mb-2 text-sm font-bold text-slate-deep" id={`q-${q.id}`}>
            {i + 1}. {q.prompt}
          </p>
          <OptionList name={`Question ${i + 1}`} options={q.options} selected={answers[q.id] ?? null} onSelect={(o) => onAnswer(q.id, o)} />
        </li>
      ))}
    </ol>
  )
}

export function ComprehensionStep({ session, article, onSession }: StepProps) {
  const [answers, setAnswers] = useState<Record<string, number>>({})
  const [result, setResult] = useState<{ r: ScoredResult; next: PracticeSession } | null>(null)
  const { pending, error, run } = useSubmit()
  const items = article.comprehension.map((q) => ({ id: q.id, prompt: q.question, options: q.options }))
  const complete = items.every((q) => answers[q.id] !== undefined)

  const submit = async () => {
    const res = await run(() =>
      submitStep(session.id, 'comprehension', { answers: items.map((q) => answers[q.id] ?? -1) }),
    )
    if (res) setResult({ r: res.result, next: res.session })
  }

  return (
    <StepCard
      eyebrow="Step 4 · Comprehension"
      title="What did the article say?"
      intro={result ? undefined : 'Answer from memory. No peeking back.'}
      footer={
        result ? (
          <PrimaryButton onClick={() => onSession(result.next)}>Continue</PrimaryButton>
        ) : (
          <>
            <SubmitError error={error} />
            {!complete && <span className="mr-auto text-xs text-slate-soft">Answer every question to check.</span>}
            <PrimaryButton onClick={submit} pending={pending} disabled={!complete}>
              Check answers
            </PrimaryButton>
          </>
        )
      }
    >
      {result ? (
        <>
          <ScoreBanner result={result.r} label="correct" />
          <ResultsList items={items} results={result.r.results} />
        </>
      ) : (
        <McqSet items={items} answers={answers} onAnswer={(id, i) => setAnswers((a) => ({ ...a, [id]: i }))} />
      )}
    </StepCard>
  )
}

export function QuizStep({ session, onSession }: StepProps) {
  const quiz = useAsync(() => getPracticeQuiz(session.id), session.id)
  const [answers, setAnswers] = useState<Record<string, number>>({})
  const [result, setResult] = useState<{ r: ScoredResult; next: PracticeSession } | null>(null)
  const { pending, error, run } = useSubmit()
  const items = quiz.status === 'ready' ? quiz.data.questions.map((q) => ({ id: q.id, prompt: q.prompt, options: q.options })) : []
  const complete = items.length > 0 && items.every((q) => answers[q.id] !== undefined)

  const submit = async () => {
    const res = await run(() =>
      submitStep(session.id, 'quiz', { answers: items.map((q) => ({ id: q.id, answer: answers[q.id] ?? -1 })) }),
    )
    if (res) setResult({ r: res.result, next: res.session })
  }

  return (
    <StepCard
      eyebrow="Step 7 · Quiz"
      title="A quick check-up"
      intro={result ? undefined : 'Words, phrases and a few sentences from your own conversation.'}
      footer={
        quiz.status !== 'ready' ? undefined : result ? (
          <PrimaryButton onClick={() => onSession(result.next)}>Continue</PrimaryButton>
        ) : (
          <>
            <SubmitError error={error} />
            <PrimaryButton onClick={submit} pending={pending} disabled={!complete}>
              Check answers
            </PrimaryButton>
          </>
        )
      }
    >
      {quiz.status === 'loading' && <LoadingBlock label="Building your quiz…" rows={3} />}
      {quiz.status === 'error' && <ErrorState title="The quiz didn’t load" message={quiz.error.message} onRetry={quiz.reload} />}
      {quiz.status === 'ready' && items.length === 0 && <p className="text-sm text-slate-soft">No questions today.</p>}
      {quiz.status === 'ready' &&
        items.length > 0 &&
        (result ? (
          <>
            <ScoreBanner result={result.r} label="correct" />
            <ResultsList items={items} results={result.r.results} />
          </>
        ) : (
          <McqSet items={items} answers={answers} onAnswer={(id, i) => setAnswers((a) => ({ ...a, [id]: i }))} />
        ))}
    </StepCard>
  )
}

/* ------------------------------------------------------------------ 5. summary */

const MIN_SUMMARY_WORDS = 10

export function SummaryStep({ session, article, onSession }: StepProps) {
  const [text, setText] = useState('')
  const [result, setResult] = useState<{ r: SummaryStepResult; next: PracticeSession } | null>(null)
  const { pending, error, run } = useSubmit()
  const words = wordCount(text)

  const submit = async () => {
    const res = await run(() => submitStep(session.id, 'summary', { text: text.trim() }))
    if (res) setResult({ r: res.result, next: res.session })
  }

  return (
    <StepCard
      eyebrow="Step 5 · Summary"
      title="Say it in a few lines"
      intro={`Summarise “${article.title}” in your own words. Aim for three or four sentences that cover the main points.`}
      footer={
        result ? (
          <PrimaryButton onClick={() => onSession(result.next)}>Continue</PrimaryButton>
        ) : (
          <>
            <SubmitError error={error} />
            <PrimaryButton onClick={submit} pending={pending} disabled={words < MIN_SUMMARY_WORDS}>
              Get feedback
            </PrimaryButton>
          </>
        )
      }
    >
      {result ? (
        <div className="space-y-4">
          <div className="flex items-center gap-4 rounded-2xl bg-cream px-4 py-3">
            <p className="font-display text-3xl font-semibold text-slate-deep">{result.r.score}</p>
            <p className="text-sm text-slate">{result.r.feedback}</p>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-2xl border border-moss/25 bg-moss/[0.05] p-4">
              <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-moss">What worked</h3>
              <ul className="list-disc space-y-1 pl-4 text-sm text-slate-deep">
                {result.r.strengths.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </div>
            <div className="rounded-2xl border border-ember/25 bg-ember-soft/50 p-4">
              <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-ember-ink">Try next time</h3>
              <ul className="list-disc space-y-1 pl-4 text-sm text-slate-deep">
                {result.r.improvements.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </div>
          </div>
          {result.r.betterVersion && (
            <div className="rounded-2xl border border-line bg-white/80 p-4">
              <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate">A tighter version</h3>
              <p className="text-sm leading-relaxed text-slate-deep">{result.r.betterVersion}</p>
            </div>
          )}
        </div>
      ) : (
        <>
          <label htmlFor="summary-text" className="sr-only">
            Your summary
          </label>
          <textarea
            id="summary-text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={7}
            className="w-full resize-y rounded-2xl border border-line bg-white/90 p-4 text-sm leading-relaxed text-slate-deep placeholder:text-slate-soft focus:border-ember focus:outline-none"
            placeholder="The article explains how…"
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className={cn('font-bold', words >= MIN_SUMMARY_WORDS ? 'text-moss' : 'text-slate-soft')} aria-live="polite">
              {words} {words === 1 ? 'word' : 'words'}
              {words < MIN_SUMMARY_WORDS && ` · at least ${MIN_SUMMARY_WORDS}`}
            </span>
            <span className="inline-flex items-center gap-1 text-slate-soft">
              <Camera className="h-3.5 w-3.5" aria-hidden="true" />
              Photo upload coming later
            </span>
          </div>
        </>
      )}
    </StepCard>
  )
}

/* ------------------------------------------------------------------ 6. voice */

export function VoiceStep({
  session,
  onSession,
  profile,
  onStart,
  voiceError,
  onRetryVoice,
  posting,
}: StepProps & {
  profile: Profile | null
  onStart: () => void
  voiceError: string | null
  onRetryVoice: (() => void) | null
  posting: boolean
}) {
  const isPro = profile?.isPro ?? false
  const left = profile?.limits.voiceSecondsLeftToday ?? null
  const outOfTime = !isPro && left !== null && left <= 0
  return (
    <StepCard
      eyebrow="Step 6 · Talk"
      title="Talk it through with kastu"
      intro="kastu asks about the article, one question at a time. If you slip up, it gives you one quick tip and carries on; more tips appear on screen. Try to use today’s words."
      footer={
        <>
          {voiceError && (
            <p role="alert" className="mr-auto rounded-xl bg-error-soft px-3 py-2 text-xs font-semibold text-error">
              {voiceError}
            </p>
          )}
          <SkipButton session={session} stepKey="voice" onSession={onSession} />
          {voiceError && onRetryVoice ? (
            <PrimaryButton onClick={onRetryVoice} pending={posting}>
              Try saving again
            </PrimaryButton>
          ) : (
            <button type="button" onClick={onStart} disabled={outOfTime || posting} className="btn-primary px-5 py-2.5 text-sm">
              {posting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Mic className="h-4 w-4" aria-hidden="true" />}
              {posting ? 'Saving…' : 'Start the conversation'}
            </button>
          )}
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-cream px-4 py-3">
        <ProBadge />
        {isPro ? (
          <p className="text-sm text-slate">About {formatMinutes(480)} with your tutor.</p>
        ) : outOfTime ? (
          <p className="text-sm text-slate">
            You’ve used today’s free voice time.{' '}
            <Link href="/pro" className="font-bold text-ember-ink underline underline-offset-2">
              See Pro
            </Link>{' '}
            or skip this step.
          </p>
        ) : (
          <p className="text-sm text-slate">
            {left !== null ? (
              <>
                <strong className="font-bold text-slate-deep">{formatMinutes(left)}</strong> of free voice time left today.
              </>
            ) : (
              'Free accounts get a few minutes a day.'
            )}
          </p>
        )}
      </div>
    </StepCard>
  )
}

/* ------------------------------------------------------------------ 8. game */

export function GameStep({ session, onSession }: StepProps) {
  const [next, setNext] = useState<PracticeSession | null>(null)
  const { pending, error, run } = useSubmit()
  const [lastScore, setLastScore] = useState<number | null>(null)

  const save = async (score: number) => {
    setLastScore(score)
    const res = await run(() => submitStep(session.id, 'game', { score }))
    if (res) setNext(res.session)
  }

  return (
    <StepCard
      eyebrow="Step 8 · Game"
      title="One quick Word Sprint"
      intro="Sixty seconds, as many meanings as you can. Or skip it and finish up."
      footer={
        next ? (
          <PrimaryButton onClick={() => onSession(next)}>Finish</PrimaryButton>
        ) : (
          <>
            <SubmitError error={error} />
            {error && lastScore !== null && (
              <button type="button" className="btn-secondary px-4 py-2.5 text-sm" onClick={() => void save(lastScore)} disabled={pending}>
                Try saving again
              </button>
            )}
            <SkipButton session={session} stepKey="game" onSession={onSession} />
          </>
        )
      }
    >
      <WordSprintGame compact onFinished={(r) => void save(r.score)} />
    </StepCard>
  )
}

/* ------------------------------------------------------------------ finish */

export function FinishCard({
  session,
  profile,
  learningWords,
}: {
  session: PracticeSession
  profile: Profile | null
  learningWords: string[]
}) {
  return (
    <section className="card dawn-sky relative overflow-hidden p-6 text-center sm:p-10 animate-fade-up" aria-labelledby="finish-title">
      <Mascot pose="celebrate" className="mx-auto mb-2 h-32 w-32" />
      <h2 id="finish-title" className="font-display text-3xl font-semibold text-slate-deep sm:text-4xl">
        Today’s practice is done
      </h2>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-slate">
        {profile ? (
          <>
            You’re on a <strong className="font-bold">{profile.streak.current}-day streak</strong>. See you tomorrow.
          </>
        ) : (
          'Lovely work. See you tomorrow.'
        )}
      </p>

      <ul className="mx-auto mt-6 grid max-w-2xl grid-cols-2 gap-2 text-left sm:grid-cols-4">
        {session.steps.map((s) => (
          <li key={s.key} className="rounded-2xl border border-line bg-white/80 px-3 py-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-soft">{s.title}</p>
            <p className="flex items-center gap-1 text-sm font-bold text-slate-deep">
              {s.status === 'skipped' ? (
                'Skipped'
              ) : s.score !== null && s.score !== undefined ? (
                s.score
              ) : (
                <>
                  <Check className="h-4 w-4 text-moss" aria-hidden="true" /> Done
                </>
              )}
            </p>
          </li>
        ))}
      </ul>

      <div className="mx-auto mt-6 max-w-2xl rounded-2xl border border-line bg-white/80 p-4 text-left">
        <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate">
          <BookOpen className="h-3.5 w-3.5 text-ember-ink" aria-hidden="true" />
          What to review tomorrow
        </h3>
        {learningWords.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5">
            {learningWords.map((w) => (
              <li key={w} className="rounded-full bg-ember-soft px-3 py-1 text-xs font-bold text-ember-ink">
                {w}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-soft">The words and fixes from today are in your review deck.</p>
        )}
      </div>

      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <Link href="/review" className="btn-primary px-5 py-2.5 text-sm">
          Open review
        </Link>
        <Link href="/" className="btn-secondary px-5 py-2.5 text-sm">
          Back to today
        </Link>
      </div>
    </section>
  )
}
