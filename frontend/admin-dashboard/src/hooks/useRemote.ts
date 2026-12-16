import { useCallback, useEffect, useRef, useState } from 'react'
import { LIVE_REFRESH_MS, useLiveRefresh } from '@/hooks/useLive'
import { toUserMessage } from '@/utils/apiError'

interface Result<T> {
  key: string
  data: T | null
  error: string | null
}

interface Options {
  /**
   * Keep the data live: reload it quietly in the background (default every LIVE_REFRESH_MS while the page
   * is visible, and on returning to the tab). Pass a number for another interval, or false for data that
   * seeds a form or that the caller already refreshes itself.
   */
  live?: boolean | number
}

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return false
  }
}

/**
 * Loads data when `key` changes (or `reload` is called). While a new request is running the previous data
 * stays available (`loading` is true), and a failed request exposes a user-safe `error` message.
 * The data also stays live on its own: background refreshes swap in new data without a loading state, keep
 * the old data if a refresh fails, and leave the object untouched when nothing changed.
 */
export function useRemote<T>(key: string, load: () => Promise<T>, enabled = true, options: Options = {}) {
  const [tick, setTick] = useState(0)
  const [result, setResult] = useState<Result<T> | null>(null)
  const loader = useRef(load)
  useEffect(() => {
    loader.current = load
  })
  const fullKey = `${key}#${tick}`
  const keyRef = useRef(fullKey)
  useEffect(() => {
    keyRef.current = fullKey
  })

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

  const liveMs = options.live === false ? 0 : typeof options.live === 'number' ? options.live : LIVE_REFRESH_MS
  useLiveRefresh(() => {
    const requested = keyRef.current
    loader.current()
      .then((data) => {
        setResult((prev) => {
          if (!prev || prev.key !== requested || keyRef.current !== requested) return prev
          if (prev.error === null && same(prev.data, data)) return prev
          return { key: requested, data, error: null }
        })
      })
      .catch(() => undefined) // a failed background refresh keeps showing the last good data
  }, liveMs, enabled && current)

  return {
    data: result?.data ?? null,
    loading: enabled && !current,
    error: current ? result.error : null,
    reload,
  }
}
