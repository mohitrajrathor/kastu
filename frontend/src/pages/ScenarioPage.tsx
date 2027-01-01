import { lazy, Suspense, useState } from 'react'
import { ArrowLeft, BookOpen, CheckCircle2, Circle, Clock, Crown, Lock, Mic, RotateCcw, Target, UserRound } from 'lucide-react'
import type { PageProps } from '../components/shell/AppShell'
import type { Scenario, ScenarioContext } from '../types/learning'
import { errorStatus, formatMinutes, getScenario } from '../lib/learning'
import { useAsync } from '../hooks/useAsync'
import { useImmersive, useProfile, useShell } from '../components/shell/ShellContext'
import { DifficultyDots, EmptyState, ErrorState, Link, LoadingBlock, Page } from '../components/learn/ui'
import { Mascot } from '../components/Mascot'
import type { VoiceSessionResult } from '../components/VoiceSession'

const VoiceSession = lazy(() => import('../components/VoiceSession'))

const CONTEXT_LABELS: Record<ScenarioContext, string> = {
  professional: 'Professional',
  casual: 'Casual',
  party: 'Party',
  meeting: 'Meeting',
  exam: 'Exam',
}

type Phase = { kind: 'setup' } | { kind: 'live'; run: number } | { kind: 'done'; result: VoiceSessionResult | null }

function Recap({ scenario, result, onRetry }: { scenario: Scenario; result: VoiceSessionResult | null; onRetry: () => void }) {
  return (
    <Page>
      <div className="card relative overflow-hidden p-6 sm:p-8">
        <div className="dawn-sky pointer-events-none absolute inset-x-0 top-0 h-40" aria-hidden="true" />
        <div className="relative flex flex-col items-center text-center">
          <Mascot pose="celebrate" className="h-24 w-24" />
          <p className="eyebrow mt-2">{scenario.title}</p>
          <h1 className="font-display text-3xl font-semibold text-slate-deep">How did it go?</h1>
          {result && (
            <p className="mt-1 text-sm text-slate-soft">
              {formatMinutes(result.durationSeconds)} · {result.turnCount} {result.turnCount === 1 ? 'turn' : 'turns'}
              {result.selfCorrected > 0 && ` · ${result.selfCorrected} self-corrected`}
            </p>
          )}
        </div>
        <div className="relative mx-auto mt-6 max-w-lg">
          <p className="mb-2 text-xs font-bold uppercase tracking-wider text-slate">Think back: did you…</p>
          <ul className="space-y-2">
            {scenario.successCriteria.map((c) => (
              <li key={c} className="flex items-start gap-2.5 rounded-2xl border border-line bg-white/80 px-4 py-3 text-sm text-slate-deep">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-moss" aria-hidden="true" />
                {c}
              </li>
            ))}
          </ul>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <button type="button" onClick={onRetry} className="btn-primary px-5 py-2.5 text-sm">
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Try again
            </button>
            <Link href="/scenarios" className="btn-secondary px-5 py-2.5 text-sm">
              Back to scenarios
            </Link>
          </div>
        </div>
      </div>
    </Page>
  )
}

export default function ScenarioPage({ params }: PageProps) {
  const id = params.id ?? ''
  const { user } = useShell()
  const profile = useProfile()
  const state = useAsync(() => getScenario(id), id)
  const [phase, setPhase] = useState<Phase>({ kind: 'setup' })
  const [lastResult, setLastResult] = useState<VoiceSessionResult | null>(null)
  const live = phase.kind === 'live'
  useImmersive(live)

  const locked = Boolean(profile && !profile.isPro && profile.limits.voiceSecondsLeftToday <= 0)
  const scenario = state.data

  if (live && scenario) {
    return (
      <Suspense fallback={<div className="flex flex-1 items-center justify-center text-sm font-semibold text-slate-soft" role="status">Setting the scene…</div>}>
        <VoiceSession
          key={phase.run}
          user={user}
          mode="scenario"
          scenarioId={scenario.id}
          title={scenario.title}
          subtitle={scenario.persona}
          closeLabel="Done"
          onComplete={(r) => setLastResult(r)}
          onEndSession={() => setPhase({ kind: 'done', result: null })}
        />
      </Suspense>
    )
  }

  if (state.status === 'loading' && !scenario) {
    return (
      <Page>
        <LoadingBlock label="Setting the scene…" rows={3} />
      </Page>
    )
  }
  if (state.status === 'error') {
    return (
      <Page>
        {errorStatus(state.error) === 404 ? (
          <EmptyState
            pose="thinking"
            title="We couldn’t find that scenario"
            body="It may have been renamed or retired. Pick another scene to practise."
            action={
              <Link href="/scenarios" className="btn-primary px-5 py-2.5 text-sm">
                All scenarios
              </Link>
            }
          />
        ) : (
          <ErrorState message={state.error.message} onRetry={state.reload} />
        )}
      </Page>
    )
  }
  if (!scenario) return null

  const start = () => setPhase((p) => ({ kind: 'live', run: (p.kind === 'live' ? p.run : 0) + 1 }))

  if (phase.kind === 'done') return <Recap scenario={scenario} result={lastResult} onRetry={start} />

  return (
    <Page>
      <Link href="/scenarios" className="mb-4 inline-flex items-center gap-1.5 rounded-full text-sm font-bold text-slate hover:text-ember-ink">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        All scenarios
      </Link>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.4fr_1fr]">
        <section className="card relative overflow-hidden p-6 sm:p-8" aria-labelledby="scenario-title">
          <div className="dawn-sky pointer-events-none absolute inset-x-0 top-0 h-36 opacity-70" aria-hidden="true" />
          <div className="relative">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-ember-soft px-2.5 py-0.5 text-[11px] font-bold text-ember-ink">
                {CONTEXT_LABELS[scenario.context] ?? scenario.context}
              </span>
              <DifficultyDots value={scenario.difficulty} showLabel />
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-soft">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                {scenario.durationMinutes} min
              </span>
            </div>
            <h1 id="scenario-title" className="font-display text-3xl font-semibold tracking-tight text-slate-deep sm:text-4xl">
              {scenario.title}
            </h1>
            <dl className="mt-5 space-y-4 text-sm">
              <div className="flex gap-3">
                <UserRound className="mt-0.5 h-5 w-5 shrink-0 text-ember-ink" aria-hidden="true" />
                <div>
                  <dt className="text-xs font-bold uppercase tracking-wider text-slate">You’ll be talking to</dt>
                  <dd className="mt-0.5 leading-relaxed text-slate-deep">{scenario.persona}</dd>
                </div>
              </div>
              <div className="flex gap-3">
                <Target className="mt-0.5 h-5 w-5 shrink-0 text-ember-ink" aria-hidden="true" />
                <div>
                  <dt className="text-xs font-bold uppercase tracking-wider text-slate">Your goal</dt>
                  <dd className="mt-0.5 leading-relaxed text-slate-deep">{scenario.goal}</dd>
                </div>
              </div>
            </dl>
            {scenario.setup && (
              <p className="mt-5 rounded-2xl border border-line bg-cream px-4 py-3 text-sm italic leading-relaxed text-slate">{scenario.setup}</p>
            )}

            <div className="mt-6">
              {locked ? (
                <div className="flex flex-col gap-3 rounded-2xl border border-gold/50 bg-gold-soft p-4 sm:flex-row sm:items-center">
                  <Lock className="h-5 w-5 shrink-0 text-ember-ink" aria-hidden="true" />
                  <p className="flex-1 text-sm text-slate-deep">
                    You’ve used today’s free voice time. It comes back tomorrow, or go Pro for longer sessions.
                  </p>
                  <Link href="/pro" className="btn-secondary px-4 py-2 text-sm">
                    <Crown className="h-4 w-4 text-ember-ink" aria-hidden="true" />
                    See Pro
                  </Link>
                </div>
              ) : null}
              <button type="button" onClick={start} disabled={locked} className="btn-primary mt-3 px-6 py-3 text-base">
                <Mic className="h-5 w-5" aria-hidden="true" />
                Start the scene
              </button>
              {profile && !profile.isPro && !locked && (
                <p className="mt-2 text-xs text-slate-soft">
                  Free plan: {formatMinutes(profile.limits.voiceSecondsLeftToday)} of voice time left today.
                </p>
              )}
            </div>
          </div>
        </section>

        <div className="space-y-5">
          <section className="card p-5" aria-labelledby="criteria-h">
            <h2 id="criteria-h" className="mb-3 font-display text-lg font-semibold text-slate-deep">
              What good looks like
            </h2>
            <ul className="space-y-2">
              {scenario.successCriteria.map((c) => (
                <li key={c} className="flex items-start gap-2.5 text-sm text-slate-deep">
                  <Circle className="mt-0.5 h-4 w-4 shrink-0 text-ember" aria-hidden="true" />
                  {c}
                </li>
              ))}
            </ul>
          </section>
          {scenario.lessonIds.length > 0 && (
            <section className="card p-5" aria-labelledby="lessons-h">
              <h2 id="lessons-h" className="mb-3 font-display text-lg font-semibold text-slate-deep">
                Warm up with a lesson
              </h2>
              <ul className="space-y-1.5">
                {scenario.lessonIds.map((lid) => (
                  <li key={lid}>
                    <Link
                      href={`/lessons/${encodeURIComponent(lid)}`}
                      className="flex items-center gap-2 rounded-xl px-2 py-1.5 text-sm font-semibold text-slate hover:bg-sand hover:text-ember-ink"
                    >
                      <BookOpen className="h-4 w-4" aria-hidden="true" />
                      {lid.replaceAll('-', ' ')}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </Page>
  )
}
