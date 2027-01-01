import { lazy, Suspense, useEffect, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import type { PageProps } from '../components/shell/AppShell'
import type { Article, PracticeSession, StepKey } from '../types/learning'
import { useImmersive, useShell } from '../components/shell/ShellContext'
import { errorStatus, getArticle, getPractice, submitStep } from '../lib/learning'
import { useAsync } from '../hooks/useAsync'
import { EmptyState, ErrorState, Link, Page, Skeleton } from '../components/learn/ui'
import { Stepper } from '../components/practice/Stepper'
import {
  ComprehensionStep,
  FinishCard,
  GameStep,
  PhrasesStep,
  QuizStep,
  ReadStep,
  SummaryStep,
  VocabStep,
  VoiceStep,
} from '../components/practice/steps'

const VoiceSession = lazy(() => import('../components/VoiceSession'))

const NEVER = new Promise<never>(() => undefined)

/** The step to show: the server's `current`, else the first active / pending one. */
function currentStep(s: PracticeSession): StepKey | null {
  if (s.completedAt) return null
  if (s.current) return s.current
  return (s.steps.find((x) => x.status === 'active') ?? s.steps.find((x) => x.status === 'pending'))?.key ?? null
}

const learningKey = (id: string) => `kastu_practice_learning_${id}`

function loadLearning(id: string): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(learningKey(id)) ?? '[]') as unknown
    return Array.isArray(raw) ? raw.filter((w): w is string => typeof w === 'string') : []
  } catch {
    return []
  }
}

export default function PracticePage({ params }: PageProps) {
  const id = params.id ?? ''
  const { user, profile, refreshProfile } = useShell()
  const session = useAsync(() => getPractice(id), id)
  const articleId = session.data?.articleId ?? ''
  const article = useAsync<Article>(() => (articleId ? getArticle(articleId) : NEVER), articleId)
  const [learningWords, setLearningWords] = useState<string[]>(() => loadLearning(id))
  const [voiceOpen, setVoiceOpen] = useState(false)
  const [voiceError, setVoiceError] = useState<string | null>(null)
  const [voicePosting, setVoicePosting] = useState(false)
  const [pendingVoiceId, setPendingVoiceId] = useState<string | null>(null)
  useImmersive(voiceOpen)

  const completed = Boolean(session.data?.completedAt)
  // the streak changes when the last step lands: re-read the profile once
  useEffect(() => {
    if (completed) refreshProfile()
  }, [completed, refreshProfile])

  const onLearning = (words: string[]) => {
    setLearningWords(words)
    try {
      localStorage.setItem(learningKey(id), JSON.stringify(words))
    } catch {
      /* private mode */
    }
  }

  const postVoice = async (voiceSessionId: string) => {
    setVoicePosting(true)
    setVoiceError(null)
    setPendingVoiceId(voiceSessionId)
    try {
      const res = await submitStep(id, 'voice', { voiceSessionId })
      session.mutate(res.session)
      setPendingVoiceId(null)
    } catch (err) {
      setVoiceError(err instanceof Error ? `We couldn’t save your conversation: ${err.message}` : 'We couldn’t save your conversation.')
    } finally {
      setVoicePosting(false)
    }
  }

  if (voiceOpen && session.data && article.data) {
    return (
      <Suspense fallback={<div className="flex flex-1 items-center justify-center text-sm font-semibold text-slate-soft">Preparing your tutor…</div>}>
        <VoiceSession
          user={user}
          mode="practice"
          practiceId={session.data.id}
          title={article.data.title}
          subtitle="Article discussion"
          targetWords={article.data.vocab.map((v) => v.word)}
          closeLabel="Continue"
          onComplete={(r) => void postVoice(r.sessionId)}
          onEndSession={() => setVoiceOpen(false)}
        />
      </Suspense>
    )
  }

  const back = (
    <Link href="/feed" className="mb-4 inline-flex items-center gap-1.5 rounded-full text-sm font-bold text-slate hover:text-ember-ink">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      All articles
    </Link>
  )

  if (session.status === 'error' && !session.data) {
    const status = errorStatus(session.error)
    return (
      <Page>
        {back}
        {status === 404 || status === 403 ? (
          <EmptyState
            pose="thinking"
            title="We couldn’t find that practice"
            body="It may be from another day. Pick an article and start a fresh one."
            action={
              <Link href="/feed" className="btn-primary px-5 py-2.5 text-sm">
                Open the feed
              </Link>
            }
          />
        ) : (
          <ErrorState message={session.error.message} onRetry={session.reload} />
        )}
      </Page>
    )
  }

  const s = session.data
  const a = article.data

  return (
    <Page>
      {back}
      <header className="mb-5">
        <p className="eyebrow mb-1">Daily practice</p>
        {s ? (
          <h1 className="font-display text-3xl font-semibold tracking-tight text-slate-deep sm:text-4xl">{s.articleTitle}</h1>
        ) : (
          <Skeleton className="h-10 w-3/4" />
        )}
      </header>

      {s ? <Stepper steps={s.steps} current={currentStep(s)} /> : <Skeleton className="mb-6 h-[4.6rem]" />}

      {!s || (article.status === 'loading' && !a) ? (
        <div role="status" aria-busy="true">
          <Skeleton className="h-96" />
          <span className="sr-only">Opening your practice…</span>
        </div>
      ) : article.status === 'error' && !a ? (
        <ErrorState title="The article didn’t load" message={article.error.message} onRetry={article.reload} />
      ) : a ? (
        <StepView
          session={s}
          article={a}
          onSession={session.mutate}
          learningWords={learningWords}
          onLearning={onLearning}
          profile={profile}
          onStartVoice={() => {
            setVoiceError(null)
            setVoiceOpen(true)
          }}
          voiceError={voiceError}
          voicePosting={voicePosting}
          onRetryVoice={pendingVoiceId ? () => void postVoice(pendingVoiceId) : null}
        />
      ) : null}
    </Page>
  )
}

function StepView({
  session,
  article,
  onSession,
  learningWords,
  onLearning,
  profile,
  onStartVoice,
  voiceError,
  voicePosting,
  onRetryVoice,
}: {
  session: PracticeSession
  article: Article
  onSession: (s: PracticeSession) => void
  learningWords: string[]
  onLearning: (w: string[]) => void
  profile: ReturnType<typeof useShell>['profile']
  onStartVoice: () => void
  voiceError: string | null
  voicePosting: boolean
  onRetryVoice: (() => void) | null
}) {
  const key = currentStep(session)
  const common = { session, article, onSession }
  if (session.completedAt || key === null) return <FinishCard session={session} profile={profile} learningWords={learningWords} />
  switch (key) {
    case 'vocab':
      return <VocabStep key={key} {...common} onLearning={onLearning} />
    case 'phrases':
      return <PhrasesStep key={key} {...common} />
    case 'read':
      return <ReadStep key={key} {...common} />
    case 'comprehension':
      return <ComprehensionStep key={key} {...common} />
    case 'summary':
      return <SummaryStep key={key} {...common} />
    case 'voice':
      return (
        <VoiceStep
          key={key}
          {...common}
          profile={profile}
          onStart={onStartVoice}
          voiceError={voiceError}
          onRetryVoice={onRetryVoice}
          posting={voicePosting}
        />
      )
    case 'quiz':
      return <QuizStep key={key} {...common} />
    case 'game':
      return <GameStep key={key} {...common} />
  }
}
