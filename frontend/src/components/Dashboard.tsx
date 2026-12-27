import { useEffect, useState, type ReactNode } from 'react'
import { ArrowRight, Briefcase, Coffee, Cpu, Keyboard, MessageCircle, Plane, RefreshCw, type LucideIcon } from 'lucide-react'
import type { Difficulty, Topic, User } from '../types'
import { fetchTopics } from '../lib/api'
import { displayNameFromEmail, timeOfDayGreeting } from '../lib/messages'
import { cn } from '../lib/utils'
import { Mascot } from './Mascot'

interface DashboardProps {
  user: User
  onSelectTopic: (topic: Topic) => void
}

type TopicsState =
  | { status: 'loading' }
  | { status: 'ready'; topics: Topic[] }
  | { status: 'error' }

const TOPIC_ICONS: Record<string, LucideIcon> = {
  'daily-life': Coffee,
  'travel-adventure': Plane,
  'tech-innovation': Cpu,
  'workplace-communication': Briefcase,
}

const DIFFICULTY: Record<Difficulty, { level: number; pill: string }> = {
  Beginner: { level: 1, pill: 'bg-moss-soft text-moss' },
  Intermediate: { level: 2, pill: 'bg-gold-soft text-slate' },
  Advanced: { level: 3, pill: 'bg-ember-soft text-ember-ink' },
}

function DifficultyBadge({ difficulty }: { difficulty: Difficulty }) {
  const meta = DIFFICULTY[difficulty] ?? { level: 1, pill: 'bg-sand text-slate' }
  return (
    <span className={cn('inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-bold', meta.pill)}>
      <span className="flex items-end gap-0.5" aria-hidden="true">
        {[1, 2, 3].map((n) => (
          <span
            key={n}
            className={cn('w-1 rounded-full bg-current', n <= meta.level ? 'opacity-90' : 'opacity-20')}
            style={{ height: `${4 + n * 3}px` }}
          />
        ))}
      </span>
      {difficulty}
    </span>
  )
}

function EmptyState({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center px-6 py-12 text-center">
      <Mascot pose="thinking" className="mb-4 h-28 w-28" />
      <h2 className="font-display text-2xl font-semibold text-slate-deep">{title}</h2>
      <p className="mt-2 max-w-sm text-sm leading-relaxed text-slate-soft">{body}</p>
      {action && <div className="mt-6">{action}</div>}
    </div>
  )
}

export function Dashboard({ user, onSelectTopic }: DashboardProps) {
  const [state, setState] = useState<TopicsState>({ status: 'loading' })
  const [epoch, setEpoch] = useState(0)

  useEffect(() => {
    let cancelled = false
    fetchTopics()
      .then((topics) => {
        if (!cancelled) setState({ status: 'ready', topics })
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error' })
      })
    return () => {
      cancelled = true
    }
  }, [epoch])

  const retry = () => {
    setState({ status: 'loading' })
    setEpoch((e) => e + 1)
  }

  const greeting = `${timeOfDayGreeting()}, ${displayNameFromEmail(user.email)}`

  return (
    <div className="mx-auto w-full max-w-5xl px-5 py-10 sm:px-8 sm:py-14">
      <header className="mb-10 flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          <Mascot pose="wave" className="h-20 w-20 shrink-0 sm:h-24 sm:w-24" />
          <div>
            <p className="eyebrow mb-1">{greeting}</p>
            <h1 className="font-display text-3xl font-semibold text-slate-deep sm:text-4xl">
              What shall we talk about?
            </h1>
            <p className="mt-1 text-sm text-slate-soft">Pick a topic. Speak as much or as little as you like.</p>
          </div>
        </div>
        <p className="inline-flex items-center gap-2 self-start rounded-full border border-line bg-white/70 px-3.5 py-2 text-xs font-semibold text-slate sm:self-center">
          <Keyboard className="h-4 w-4 text-ember-ink" aria-hidden="true" />
          Hold <kbd className="rounded-md border border-line bg-cream px-1.5 py-0.5 font-sans text-[11px]">Space</kbd> to talk
        </p>
      </header>

      {state.status === 'loading' && (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2" aria-busy="true" aria-label="Loading topics">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="card h-52 animate-pulse bg-sand/60" />
          ))}
        </div>
      )}

      {state.status === 'error' && (
        <EmptyState
          title="The forest is a little quiet"
          body="We couldn’t load the practice topics just now. Check your connection, then let’s try again."
          action={
            <button type="button" onClick={retry} className="btn-secondary px-5 py-2.5 text-sm">
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Try again
            </button>
          }
        />
      )}

      {state.status === 'ready' && state.topics.length === 0 && (
        <EmptyState
          title="No topics yet"
          body="New conversation topics are on their way. Check back soon."
        />
      )}

      {state.status === 'ready' && state.topics.length > 0 && (
        <ul className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {state.topics.map((topic, i) => {
            const Icon = TOPIC_ICONS[topic.id] ?? MessageCircle
            return (
              <li key={topic.id} className="animate-fade-up" style={{ animationDelay: `${i * 70}ms` }}>
                <button
                  type="button"
                  onClick={() => onSelectTopic(topic)}
                  className="card group flex h-full w-full flex-col p-6 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-ember/50 hover:shadow-lift"
                >
                  <div className="mb-4 flex items-center justify-between">
                    <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-ember-soft text-ember-ink transition-colors group-hover:bg-ember group-hover:text-white">
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <DifficultyBadge difficulty={topic.difficulty} />
                  </div>
                  <h2 className="font-display text-xl font-semibold text-slate-deep">{topic.title}</h2>
                  <p className="mt-1.5 flex-1 text-sm leading-relaxed text-slate-soft">{topic.description}</p>
                  <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-bold text-ember-ink">
                    Start conversation
                    <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" aria-hidden="true" />
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
