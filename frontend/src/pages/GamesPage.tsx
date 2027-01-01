import { useState } from 'react'
import { ArrowRight, Link2, Trophy, Zap, type LucideIcon } from 'lucide-react'
import type { PageProps } from '../components/shell/AppShell'
import type { GameId } from '../types/learning'
import { Link, Page, PageHeader } from '../components/learn/ui'
import { LeaderboardPreview } from '../components/games/LeaderboardPreview'
import { GAME_META } from '../components/games/gameUtils'

const ICONS: Record<GameId, LucideIcon> = { 'word-sprint': Zap, 'phrase-match': Link2 }

function GameCard({ game }: { game: GameId }) {
  const meta = GAME_META[game]
  const Icon = ICONS[game]
  const [best, setBest] = useState<number | null | undefined>(undefined)
  return (
    <article className="card flex flex-col p-6" aria-labelledby={`game-${game}`}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-ember-soft text-ember-ink">
          <Icon className="h-5 w-5" aria-hidden="true" />
        </span>
        <span className="inline-flex items-center gap-1 rounded-full bg-gold-soft px-3 py-1 text-xs font-bold text-slate-deep" data-testid={`best-${game}`}>
          <Trophy className="h-3.5 w-3.5 text-ember-ink" aria-hidden="true" />
          {best === undefined ? 'Your best: …' : best === null ? 'No best yet' : `Your best: ${best}`}
        </span>
      </div>
      <h2 id={`game-${game}`} className="font-display text-2xl font-semibold text-slate-deep">
        {meta.title}
      </h2>
      <p className="mt-1.5 text-sm leading-relaxed text-slate-soft">{meta.blurb}</p>
      <div className="mt-5 flex-1">
        <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate">Top players, all time</p>
        <LeaderboardPreview
          game={game}
          period="all"
          limit={3}
          caption={`${meta.title} all-time top 3`}
          onLoaded={(b) => setBest(b.you?.score ?? null)}
        />
      </div>
      <Link href={meta.href} className="btn-primary mt-5 self-start px-5 py-2.5 text-sm">
        Play {meta.title}
        <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Link>
    </article>
  )
}

export default function GamesPage(_props: PageProps) {
  void _props
  return (
    <Page>
      <PageHeader
        eyebrow="Games"
        title="Play with words"
        subtitle="Short rounds that make new words and phrases stick. Your best score goes on the board."
        pose="celebrate"
        action={
          <Link href="/leaderboard" className="btn-secondary px-4 py-2 text-sm">
            <Trophy className="h-4 w-4 text-ember-ink" aria-hidden="true" />
            Leaderboards
          </Link>
        }
      />
      <div className="grid gap-5 md:grid-cols-2">
        <GameCard game="word-sprint" />
        <GameCard game="phrase-match" />
      </div>
    </Page>
  )
}
