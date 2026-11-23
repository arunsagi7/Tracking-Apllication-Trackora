import { useCallback, useEffect, useRef, useState } from 'react'
import { toUserMessage } from '@/utils/apiError'

interface Result<T> {
  key: string
  data: T | null
  error: string | null
}

/**
 * Loads data when `key` changes (or `reload` is called). While a new request is running the previous data
 * stays available (`loading` is true), and a failed request exposes a user-safe `error` message.
 */
export function useRemote<T>(key: string, load: () => Promise<T>, enabled = true) {
  const [tick, setTick] = useState(0)
  const [result, setResult] = useState<Result<T> | null>(null)
  const loader = useRef(load)
  useEffect(() => {
    loader.current = load
  })
  const fullKey = `${key}#${tick}`

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    loader.current()
      .then((data) => { if (!cancelled) setResult({ key: fullKey, data, error: null }) })
      .catch((e: unknown) => { if (!cancelled) setResult({ key: fullKey, data: null, error: toUserMessage(e) }) })
    return () => { cancelled = true }
  }, [fullKey, enabled])

  const reload = useCallback(() => setTick((t) => t + 1), [])
  const current = result?.key === fullKey
  return {
    data: result?.data ?? null,
    loading: enabled && !current,
    error: current ? result.error : null,
    reload,
  }
}
