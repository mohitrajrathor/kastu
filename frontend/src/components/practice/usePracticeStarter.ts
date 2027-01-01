import { useState } from 'react'
import { startPractice } from '../../lib/learning'
import { navigate } from '../../lib/router'

/** Start (or resume) today's practice for an article, then open it. */
export function usePracticeStarter() {
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState<{ id: string; message: string } | null>(null)
  const start = async (articleId: string) => {
    setPending(articleId)
    setError(null)
    try {
      const session = await startPractice(articleId)
      navigate(`/practice/${session.id}`)
    } catch (err) {
      setError({ id: articleId, message: err instanceof Error ? err.message : 'Couldn’t start this practice.' })
    } finally {
      setPending(null)
    }
  }
  return { pending, error, start }
}
