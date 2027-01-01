import { EmptyState, Link, Page } from '../components/learn/ui'

export default function NotFoundPage() {
  return (
    <Page>
      <EmptyState
        pose="thinking"
        title="This path leads nowhere"
        body="The page you were looking for isn’t here. Let’s head back to today’s practice."
        action={
          <Link href="/" className="btn-primary px-5 py-2.5 text-sm">
            Back to today
          </Link>
        }
      />
    </Page>
  )
}
