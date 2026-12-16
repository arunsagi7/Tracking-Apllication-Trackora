import { useEffect, useRef, useState } from 'react'

/** How often on-screen data refreshes itself. */
export const LIVE_REFRESH_MS = 15_000
/** Coming back to the tab refreshes at once, unless the last refresh was this recent. */
const RETURN_GAP_MS = 3_000

/**
 * Calls `refresh` every `ms` while the page is visible, and straight away when the user comes back to the tab
 * or window. Hidden tabs make no requests, so many open tabs don't load the server.
 */
export function useLiveRefresh(refresh: () => void, ms: number = LIVE_REFRESH_MS, enabled = true) {
  const callback = useRef(refresh)
  useEffect(() => {
    callback.current = refresh
  })

  useEffect(() => {
    if (!enabled || ms <= 0) return
    let last = Date.now()
    const run = () => {
      last = Date.now()
      callback.current()
    }
    const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden'
    const timer = window.setInterval(() => { if (visible()) run() }, ms)
    const onReturn = () => { if (visible() && Date.now() - last >= RETURN_GAP_MS) run() }
    document.addEventListener('visibilitychange', onReturn)
    window.addEventListener('focus', onReturn)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onReturn)
      window.removeEventListener('focus', onReturn)
    }
  }, [ms, enabled])
}

/**
 * A counter that goes up on every live refresh. Add it to a loading effect's dependencies (not to the
 * request key) so the data reloads quietly in the background without a loading state.
 */
export function useLiveTick(ms: number = LIVE_REFRESH_MS, enabled = true): number {
  const [tick, setTick] = useState(0)
  useLiveRefresh(() => setTick((t) => t + 1), ms, enabled)
  return tick
}
