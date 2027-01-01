import { useState } from 'react'
import type { PageProps } from '../components/shell/AppShell'
import type { GameId, LeaderboardPeriod } from '../types/learning'
import { getLeaderboard } from '../lib/learning'
import { useAsync } from '../hooks/useAsync'
import { ChipGroup, EmptyState, ErrorState, Link, LoadingBlock, Page, PageHeader } from '../components/learn/ui'
import { LeaderboardTable } from '../components/games/shared'
import { GAME_META } from '../components/games/gameUtils'

const GAMES: { value: GameId; label: string }[] = [
  { value: 'word-sprint', label: 'Word Sprint' },
  { value: 'phrase-match', label: 'Phrase Match' },
]
const PERIODS: { value: LeaderboardPeriod; label: string }[] = [
  { value: 'day', label: 'Today' },
  { value: 'week', label: 'This week' },
  { value: 'all', label: 'All time' },
]

function initialGame(): GameId {
  const g = new URLSearchParams(window.location.search).get('game')
  return g === 'phrase-match' ? 'phrase-match' : 'word-sprint'
}

export default function LeaderboardPage(_props: PageProps) {
  void _props
  const [game, setGame] = useState<GameId>(initialGame)
  const [period, setPeriod] = useState<LeaderboardPeriod>('week')
  const board = useAsync(() => getLeaderboard(game, period), `${game}:${period}`)
  const periodLabel = PERIODS.find((p) => p.value === period)?.label ?? ''

  return (
    <Page className="max-w-3xl">
      <PageHeader
        eyebrow="Community"
        title="Leaderboards"
        subtitle="Your best round counts. Only learners who chose to show up in the community are listed."
      />
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <ChipGroup label="Game" value={game} options={GAMES} onChange={setGame} />
        <ChipGroup label="Period" value={period} options={PERIODS} onChange={setPeriod} />
      </div>

      {board.status === 'loading' && <LoadingBlock label="Loading the leaderboard…" rows={1} />}
      {board.status === 'error' && <ErrorState message={board.error.message} onRetry={board.reload} />}
      {board.status === 'ready' &&
        (board.data.entries.length === 0 && !board.data.you ? (
          <EmptyState
            pose="wave"
            title="No scores yet"
            body={`Nobody has played ${GAME_META[game].title} ${period === 'all' ? 'yet' : periodLabel.toLowerCase()}. A single round puts you on top.`}
            action={
              <Link href={GAME_META[game].href} className="btn-primary px-5 py-2.5 text-sm">
                Play {GAME_META[game].title}
              </Link>
            }
          />
        ) : (
          <div className="card p-3 sm:p-4">
            <LeaderboardTable
              entries={board.data.entries}
              you={board.data.you}
              caption={`${GAME_META[game].title}, ${periodLabel}`}
            />
            {!board.data.you && (
              <p className="mt-3 px-3 text-xs text-slate-soft">
                You haven’t played this one {period === 'all' ? 'yet' : periodLabel.toLowerCase()}.{' '}
                <Link href={GAME_META[game].href} className="font-bold text-ember-ink underline underline-offset-2">
                  Play a round
                </Link>
              </p>
            )}
          </div>
        ))}
    </Page>
  )
}
