import { useState, type FormEvent, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, CheckCircle2, Drama, MessageCircle, XCircle } from 'lucide-react'
import type { PageProps } from '../components/shell/AppShell'
import type { Exercise, ExerciseResult, Lesson, Register } from '../types/learning'
import { checkExercise, errorStatus, getLesson } from '../lib/learning'
import { useAsync } from '../hooks/useAsync'
import { cn } from '../lib/utils'
import { DifficultyDots, EmptyState, ErrorState, Link, LoadingBlock, OptionList, Page } from '../components/learn/ui'

const REGISTER_STYLE: Record<Register, string> = {
  casual: 'bg-moss-soft text-moss',
  neutral: 'bg-sand text-slate',
  formal: 'bg-gold-soft text-slate-deep',
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="card p-5 sm:p-6" aria-labelledby={id}>
      <h2 id={id} className="mb-4 font-display text-xl font-semibold text-slate-deep">
        {title}
      </h2>
      {children}
    </section>
  )
}

type Check = { status: 'idle' } | { status: 'checking' } | { status: 'done'; result: ExerciseResult } | { status: 'error'; message: string }

function Feedback({ check }: { check: Check }) {
  if (check.status === 'error') {
    return (
      <p role="alert" className="mt-3 text-sm text-error">
        {check.message}
      </p>
    )
  }
  if (check.status !== 'done') return null
  const { correct, explanation } = check.result
  return (
    <div
      role="status"
      className={cn(
        'mt-3 flex items-start gap-2 rounded-2xl border px-3.5 py-2.5 text-sm animate-fade-up',
        correct ? 'border-moss/30 bg-moss-soft text-moss' : 'border-error/30 bg-error-soft text-error',
      )}
    >
      {correct ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
      <span>
        <span className="font-bold">{correct ? 'That’s right.' : 'Not quite. Try again.'}</span>
        {explanation && <span className="block text-slate-deep">{explanation}</span>}
      </span>
    </div>
  )
}

function ExerciseCard({ lessonId, ex, index }: { lessonId: string; ex: Exercise; index: number }) {
  const [choice, setChoice] = useState<number | null>(null)
  const [text, setText] = useState('')
  const [check, setCheck] = useState<Check>({ status: 'idle' })
  const solved = check.status === 'done' && check.result.correct

  const submit = async (answer: number | string) => {
    setCheck({ status: 'checking' })
    try {
      const result = await checkExercise(lessonId, ex.id, answer)
      setCheck({ status: 'done', result })
    } catch (err) {
      setCheck({ status: 'error', message: err instanceof Error ? err.message : 'We couldn’t check that. Try again.' })
    }
  }

  const label = `Exercise ${index + 1}`
  if (ex.type === 'mcq') {
    return (
      <li className="rounded-2xl border border-line bg-white/80 p-4">
        <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-soft">{label}</p>
        <p className="mb-3 text-sm font-semibold text-slate-deep">{ex.question}</p>
        <OptionList
          name={ex.question}
          options={ex.options}
          selected={choice}
          onSelect={(i) => {
            setChoice(i)
            if (check.status === 'done' || check.status === 'error') setCheck({ status: 'idle' })
          }}
          disabled={solved || check.status === 'checking'}
        />
        {!solved && (
          <button
            type="button"
            className="btn-primary mt-3 px-4 py-2 text-sm"
            disabled={choice === null || check.status === 'checking'}
            onClick={() => choice !== null && void submit(choice)}
          >
            {check.status === 'checking' ? 'Checking…' : 'Check'}
          </button>
        )}
        <Feedback check={check} />
      </li>
    )
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (text.trim()) void submit(text.trim())
  }
  const inputId = `fill-${ex.id}`
  return (
    <li className="rounded-2xl border border-line bg-white/80 p-4">
      <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-soft">{label}</p>
      <form onSubmit={onSubmit}>
        <label htmlFor={inputId} className="mb-3 block text-sm font-semibold text-slate-deep">
          Fill the gap: {ex.sentence}
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            id={inputId}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              if (check.status === 'done' || check.status === 'error') setCheck({ status: 'idle' })
            }}
            disabled={solved}
            autoComplete="off"
            className="min-w-0 flex-1 rounded-full border border-line bg-white px-4 py-2 text-sm text-slate-deep focus:border-ember"
            placeholder="Type the missing word"
          />
          {!solved && (
            <button type="submit" className="btn-primary px-4 py-2 text-sm" disabled={!text.trim() || check.status === 'checking'}>
              {check.status === 'checking' ? 'Checking…' : 'Check'}
            </button>
          )}
        </div>
      </form>
      <Feedback check={check} />
    </li>
  )
}

function LessonBody({ lesson }: { lesson: Lesson }) {
  return (
    <div className="space-y-5">
      {lesson.keyPhrases.length > 0 && (
        <Section id="phrases-h" title="Key phrases">
          <ul className="grid gap-3 sm:grid-cols-2">
            {lesson.keyPhrases.map((p) => (
              <li key={p.id} className="rounded-2xl border border-line bg-white/80 p-4">
                <div className="mb-1.5 flex items-start justify-between gap-2">
                  <p className="font-display text-lg font-semibold text-slate-deep">{p.phrase}</p>
                  <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider', REGISTER_STYLE[p.register] ?? 'bg-sand text-slate')}>
                    {p.register}
                  </span>
                </div>
                <p className="text-xs text-slate-soft">Use it {p.use.replace(/^use it /i, '')}</p>
                <p className="mt-2 text-sm italic text-slate">“{p.example}”</p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {lesson.structures.length > 0 && (
        <Section id="structures-h" title="Structures">
          <ul className="space-y-4">
            {lesson.structures.map((s) => (
              <li key={s.pattern}>
                <p className="inline-block rounded-xl bg-ember-soft px-3 py-1 font-bold text-ember-ink">{s.pattern}</p>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-soft">{s.explanation}</p>
                <ul className="mt-2 space-y-1">
                  {s.examples.map((e) => (
                    <li key={e} className="flex items-start gap-2 text-sm text-slate-deep">
                      <ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-ember" aria-hidden="true" />
                      {e}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {lesson.dialogue.length > 0 && (
        <Section id="dialogue-h" title="Dialogue">
          <ol className="space-y-2.5">
            {lesson.dialogue.map((d, i) => {
              const first = d.speaker === lesson.dialogue[0].speaker
              return (
                <li key={i} className={cn('flex', first ? 'justify-start' : 'justify-end')}>
                  <div
                    className={cn(
                      'max-w-[85%] rounded-3xl px-4 py-2.5 text-sm leading-relaxed shadow-soft',
                      first ? 'rounded-bl-md border border-line bg-white text-slate-deep' : 'rounded-br-md bg-slate text-cream',
                    )}
                  >
                    <span className={cn('block text-[11px] font-bold', first ? 'text-ember-ink' : 'text-gold')}>{d.speaker}</span>
                    {d.line}
                  </div>
                </li>
              )
            })}
          </ol>
        </Section>
      )}

      {lesson.commonMistakes.length > 0 && (
        <Section id="mistakes-h" title="Common mistakes">
          <ul className="space-y-3">
            {lesson.commonMistakes.map((m) => (
              <li key={m.wrong} className="rounded-2xl border border-line bg-white/80 p-4">
                <p className="text-sm text-slate-soft line-through decoration-error/50">
                  <span className="sr-only">Not: </span>
                  {m.wrong}
                </p>
                <p className="mt-0.5 flex items-start gap-1.5 text-base font-bold text-moss">
                  <ArrowRight className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    <span className="sr-only">Say: </span>
                    {m.right}
                  </span>
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-soft">{m.why}</p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {lesson.speakingPrompts.length > 0 && (
        <Section id="prompts-h" title="Say it out loud">
          <ul className="space-y-2">
            {lesson.speakingPrompts.map((p) => (
              <li key={p} className="flex items-start gap-2.5 text-sm text-slate-deep">
                <MessageCircle className="mt-0.5 h-4 w-4 shrink-0 text-ember-ink" aria-hidden="true" />
                {p}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {lesson.exercises.length > 0 && (
        <Section id="exercises-h" title="Check yourself">
          <ol className="space-y-3">
            {lesson.exercises.map((ex, i) => (
              <ExerciseCard key={ex.id} lessonId={lesson.id} ex={ex} index={i} />
            ))}
          </ol>
        </Section>
      )}
    </div>
  )
}

export default function LessonPage({ params }: PageProps) {
  const id = params.id ?? ''
  const state = useAsync(() => getLesson(id), id)
  const lesson = state.data

  return (
    <Page>
      <Link href="/lessons" className="mb-4 inline-flex items-center gap-1.5 rounded-full text-sm font-bold text-slate hover:text-ember-ink">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        All lessons
      </Link>

      {state.status === 'loading' && !lesson && <LoadingBlock label="Opening the lesson…" rows={4} />}
      {state.status === 'error' &&
        (errorStatus(state.error) === 404 ? (
          <EmptyState
            pose="thinking"
            title="We couldn’t find that lesson"
            body="It may have moved. Pick another one from the list."
            action={
              <Link href="/lessons" className="btn-primary px-5 py-2.5 text-sm">
                All lessons
              </Link>
            }
          />
        ) : (
          <ErrorState message={state.error.message} onRetry={state.reload} />
        ))}

      {lesson && state.status !== 'error' && (
        <>
          <header className="card relative mb-5 overflow-hidden p-6 sm:p-8">
            <div className="dawn-sky pointer-events-none absolute inset-x-0 top-0 h-32 opacity-70" aria-hidden="true" />
            <div className="relative">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-sand px-2.5 py-0.5 text-[11px] font-bold text-slate">{lesson.function.replaceAll('-', ' ')}</span>
                <DifficultyDots value={lesson.difficulty} showLabel />
              </div>
              <h1 className="font-display text-3xl font-semibold tracking-tight text-slate-deep sm:text-4xl">{lesson.title}</h1>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-soft">{lesson.summary}</p>
              <Link href="/scenarios" className="btn-secondary mt-5 px-4 py-2 text-sm">
                <Drama className="h-4 w-4 text-ember-ink" aria-hidden="true" />
                Practise this in a scenario
              </Link>
            </div>
          </header>
          <LessonBody lesson={lesson} />
        </>
      )}
    </Page>
  )
}
