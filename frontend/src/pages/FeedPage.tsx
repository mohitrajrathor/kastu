import { useState } from 'react'
import type { PageProps } from '../components/shell/AppShell'
import type { ArticleTopic } from '../types/learning'
import { getFeed, TOPIC_LABELS } from '../lib/learning'
import { useAsync } from '../hooks/useAsync'
import { ChipGroup, EmptyState, ErrorState, Page, PageHeader, Skeleton } from '../components/learn/ui'
import { ArticleCardItem } from '../components/practice/ArticleCardItem'
import { usePracticeStarter } from '../components/practice/usePracticeStarter'

type Filter = ArticleTopic | 'all'

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  ...(Object.keys(TOPIC_LABELS) as ArticleTopic[]).map((t) => ({ value: t, label: TOPIC_LABELS[t] })),
]

export default function FeedPage(_props: PageProps) {
  void _props
  const [topic, setTopic] = useState<Filter>('all')
  const feed = useAsync(() => getFeed({ topic: topic === 'all' ? '' : topic }), topic)
  const starter = usePracticeStarter()

  return (
    <Page>
      <PageHeader
        eyebrow="Practice"
        title="Pick today’s article"
        subtitle="Each article leads into a short daily session: words, phrases, reading, a summary and a talk with kastu."
        pose="idle"
      />
      <ChipGroup label="Filter by topic" value={topic} options={FILTERS} onChange={setTopic} className="mb-6" />

      {feed.status === 'loading' && (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2" role="status" aria-busy="true">
          {[1, 2, 3, 4].map((n) => (
            <Skeleton key={n} className="h-56" />
          ))}
          <span className="sr-only">Finding articles…</span>
        </div>
      )}
      {feed.status === 'error' && <ErrorState message={feed.error.message} onRetry={feed.reload} />}
      {feed.status === 'ready' && feed.data.length === 0 && (
        <EmptyState
          pose="thinking"
          title="Nothing here yet"
          body={topic === 'all' ? 'New articles are on their way.' : 'No articles in this topic yet. Try another one.'}
        />
      )}
      {feed.status === 'ready' && feed.data.length > 0 && (
        <ul className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {feed.data.map((a, i) => (
            <li key={a.id} className="animate-fade-up" style={{ animationDelay: `${i * 50}ms` }}>
              <ArticleCardItem
                article={a}
                pending={starter.pending === a.id}
                error={starter.error?.id === a.id ? starter.error.message : null}
                onPractice={() => void starter.start(a.id)}
              />
            </li>
          ))}
        </ul>
      )}
    </Page>
  )
}
