import { Medal, RotateCcw, Trophy } from 'lucide-react'
import type { GameResult, LeaderboardEntry } from '../../types/learning'
import { cn } from '../../lib/utils'
import { Link } from '../learn/ui'
import { Mascot } from '../Mascot'

export function GameResultCard({
  title,
  result,
  onPlayAgain,
  compact = false,
}: {
  title: string
  result: GameResult
  onPlayAgain?: () => void
  compact?: boolean
}) {
  return (
    <div className={cn('card flex flex-col items-center text-center animate-fade-up', compact ? 'p-5' : 'px-6 py-8')} role="status">
      <Mascot pose="celebrate" className={compact ? 'mb-2 h-16 w-16' : 'mb-3 h-24 w-24'} />
      <p className="eyebrow">{title}</p>
      <p className="mt-1 font-display text-5xl font-semibold text-slate-deep" data-testid="game-score">
        {result.score}
        <span className="sr-only"> points</span>
      </p>
      <p className="mt-1 text-sm text-slate-soft">
        {result.correct} of {result.total} right
      </p>
      <div className="mt-4 flex flex-wrap justify-center gap-2 text-xs font-bold">
        {result.rank !== null && result.rank !== undefined && (
          <span className="inline-flex items-center gap-1 rounded-full bg-sand px-3 py-1 text-slate-deep">
            <Medal className="h-3.5 w-3.5 text-ember-ink" aria-hidden="true" />
            Rank #{result.rank}
          </span>
        )}
        {result.isPersonalBest ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-gold-soft px-3 py-1 text-slate-deep">
            <Trophy className="h-3.5 w-3.5 text-ember-ink" aria-hidden="true" />
            New personal best
          </span>
        ) : (
          <span className="rounded-full bg-sand px-3 py-1 text-slate">Your best: {result.personalBest}</span>
        )}
      </div>
      {onPlayAgain && (
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <button type="button" onClick={onPlayAgain} className="btn-primary px-5 py-2.5 text-sm">
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Play again
          </button>
          <Link href="/leaderboard" className="btn-secondary px-5 py-2.5 text-sm">
            Leaderboard
          </Link>
        </div>
      )}
    </div>
  )
}

export function LeaderboardTable({
  entries,
  you,
  limit,
  caption,
}: {
  entries: LeaderboardEntry[]
  you: { rank: number; score: number } | null
  limit?: number
  caption: string
}) {
  const shown = limit ? entries.slice(0, limit) : entries
  const youShown = shown.some((e) => e.isYou)
  return (
    <table className="w-full text-sm">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr className="text-left text-[11px] font-bold uppercase tracking-wider text-slate-soft">
          <th scope="col" className="w-14 pb-2 pl-3">
            Rank
          </th>
          <th scope="col" className="pb-2">
            Name
          </th>
          <th scope="col" className="pb-2 pr-3 text-right">
            Score
          </th>
        </tr>
      </thead>
      <tbody>
        {shown.map((e) => (
          <tr
            key={`${e.rank}-${e.displayName}`}
            className={cn('border-t border-line/70', e.isYou && 'bg-ember-soft font-bold')}
            aria-current={e.isYou ? 'true' : undefined}
          >
            <td className="py-2 pl-3 tabular-nums text-slate">
              {e.rank <= 3 ? <span aria-label={`Rank ${e.rank}`}>{['🥇', '🥈', '🥉'][e.rank - 1]}</span> : e.rank}
            </td>
            <td className="py-2 text-slate-deep">
              {e.displayName}
              {e.isYou && <span className="ml-1.5 text-xs font-bold text-ember-ink">(you)</span>}
            </td>
            <td className="py-2 pr-3 text-right tabular-nums font-semibold text-slate-deep">{e.score}</td>
          </tr>
        ))}
        {you && !youShown && (
          <tr className="border-t-2 border-dashed border-line bg-ember-soft font-bold" aria-current="true">
            <td className="py-2 pl-3 tabular-nums text-slate">{you.rank}</td>
            <td className="py-2 text-slate-deep">
              You
            </td>
            <td className="py-2 pr-3 text-right tabular-nums text-slate-deep">{you.score}</td>
          </tr>
        )}
      </tbody>
    </table>
  )
}
