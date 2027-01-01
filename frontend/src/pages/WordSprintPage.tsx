import { ArrowLeft } from 'lucide-react'
import type { PageProps } from '../components/shell/AppShell'
import { Link, Page, PageHeader } from '../components/learn/ui'
import { WordSprintGame } from '../components/games/WordSprintGame'

export default function WordSprintPage(_props: PageProps) {
  void _props
  return (
    <Page className="max-w-3xl">
      <PageHeader
        eyebrow={
          <Link href="/games" className="inline-flex items-center gap-1 hover:underline">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Games
          </Link>
        }
        title="Word Sprint"
        action={
          <Link href="/leaderboard?game=word-sprint" className="btn-secondary px-4 py-2 text-sm">
            Leaderboard
          </Link>
        }
      />
      <WordSprintGame showPlayAgain />
    </Page>
  )
}
