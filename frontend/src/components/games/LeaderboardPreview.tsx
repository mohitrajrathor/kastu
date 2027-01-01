import type { GameId, Leaderboard, LeaderboardPeriod } from '../../types/learning'
import { getLeaderboard } from '../../lib/learning'
import { useAsync } from '../../hooks/useAsync'
import { Skeleton } from '../learn/ui'
import { LeaderboardTable } from './shared'

/** A small top-N table, used on the games hub and the community page. */
export function LeaderboardPreview({
  game,
  period,
  limit = 3,
  caption,
  onLoaded,
}: {
  game: GameId
  period: LeaderboardPeriod
  limit?: number
  caption: string
  onLoaded?: (board: Leaderboard) => void
}) {
  const board = useAsync(async () => {
    const b = await getLeaderboard(game, period)
    onLoaded?.(b)
    return b
  }, `${game}:${period}`)
  if (board.status === 'loading') return <Skeleton className="h-28 rounded-2xl" />
  if (board.status === 'error') {
    return (
      <p className="rounded-2xl bg-sand/60 px-4 py-3 text-xs text-slate-soft">
        The leaderboard didn’t load.{' '}
        <button type="button" onClick={board.reload} className="font-bold text-ember-ink underline underline-offset-2">
          Try again
        </button>
      </p>
    )
  }
  if (board.data.entries.length === 0 && !board.data.you) {
    return <p className="rounded-2xl bg-sand/60 px-4 py-3 text-xs text-slate-soft">No scores yet. Be the first on the board.</p>
  }
  return <LeaderboardTable entries={board.data.entries} you={board.data.you} limit={limit} caption={caption} />
}
