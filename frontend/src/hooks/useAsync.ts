import { useCallback, useEffect, useEffectEvent, useState } from 'react'

export type AsyncState<T> =
  | { status: 'loading'; data: T | undefined; error: null }
  | { status: 'ready'; data: T; error: null }
  | { status: 'error'; data: T | undefined; error: Error }

interface Settled<T> {
  key: string
  epoch: number
  data?: T
  error?: Error
}

/**
 * Load data for a page. Re-runs when `key` changes or `reload()` is called.
 * `mutate` replaces the loaded value locally (e.g. after a POST returns the new object).
 * While a reload is in flight the previous data stays available (no layout jump).
 */
export function useAsync<T>(load: () => Promise<T>, key = '') {
  const [epoch, setEpoch] = useState(0)
  const [settled, setSettled] = useState<Settled<T> | null>(null)
  const [last, setLast] = useState<T | undefined>(undefined)
  const run = useEffectEvent(load)

  useEffect(() => {
    let cancelled = false
    run().then(
      (data) => {
        if (cancelled) return
        setLast(data)
        setSettled({ key, epoch, data })
      },
      (err: unknown) => {
        if (cancelled) return
        setSettled({ key, epoch, error: err instanceof Error ? err : new Error(String(err)) })
      },
    )
    return () => {
      cancelled = true
    }
  }, [key, epoch])

  const reload = useCallback(() => setEpoch((e) => e + 1), [])
  const mutate = useCallback(
    (data: T) => {
      setLast(data)
      setSettled((s) => (s ? { ...s, data, error: undefined } : s))
    },
    [],
  )

  const current = settled && settled.key === key && settled.epoch === epoch ? settled : null
  let state: AsyncState<T>
  if (!current) state = { status: 'loading', data: settled?.key === key ? last : undefined, error: null }
  else if (current.error) state = { status: 'error', data: undefined, error: current.error }
  else state = { status: 'ready', data: current.data as T, error: null }
  return { ...state, reload, mutate }
}
