import { useEffect } from 'react'
import { Maximize2, Minimize2, MonitorX } from 'lucide-react'
import { LiveViewer } from '@/components/liveMonitoring/LiveViewer'
import { requestStatusText, useNow } from '@/components/liveMonitoring/requestStatusText'
import { env } from '@/utils/env'
import { onBeforeLogout } from '@/services/logoutHooks'
import { screenShareService } from '@/services/screenShareService'
import { tokenStore } from '@/services/tokenStore'
import { isOpenRequest, useLiveViewStore } from '@/stores/liveViewStore'
import { toUserMessage } from '@/utils/apiError'
import { cn } from '@/utils/cn'

const REQUEST_REFRESH_MS = 2000

/**
 * Keeps the open live view alive across the whole staff dashboard and shows it in a floating window.
 *
 * Mounted once in the admin layout, so moving between pages never ends the view. It ends only when the viewer
 * presses Stop, the employee stops, the server ends it (break, clock-out, time limit, authorization withdrawn),
 * the viewer signs out, or the browser tab is closed. Nothing is recorded.
 */
export function LiveViewSession() {
  const session = useLiveViewStore((s) => s.session)
  const viewer = useLiveViewStore((s) => s.viewer)
  const connection = useLiveViewStore((s) => s.connection)
  const size = useLiveViewStore((s) => s.size)
  const { update, setViewer, setConnection, setError, setSize, stop } = useLiveViewStore.getState()

  const requestId = session?.request.id
  const status = session?.request.status
  const open = isOpenRequest(session?.request)

  // Follow the request's status for as long as it is open, whichever page the viewer is on.
  useEffect(() => {
    if (!requestId || !open) return
    const id = setInterval(() => {
      screenShareService.get(requestId).then(update).catch(() => { /* keep the last status; the next poll retries */ })
    }, REQUEST_REFRESH_MS)
    return () => clearInterval(id)
  }, [requestId, open, update])

  // A view-only token, once the employee has approved (or the direct view has started).
  useEffect(() => {
    if (!requestId || viewer) return
    if (status !== 'APPROVED' && status !== 'ACTIVE') return
    screenShareService.viewerToken(requestId).then(setViewer).catch((e: unknown) => setError(toUserMessage(e)))
  }, [requestId, status, viewer, setViewer, setError])

  // Signing out ends the view first, while the session token still works.
  useEffect(() => onBeforeLogout(() => useLiveViewStore.getState().stop()), [])

  // Leaving the staff area (this component unmounts) ends the view.
  useEffect(() => () => { void useLiveViewStore.getState().stop() }, [])

  // Closing or reloading the tab: best-effort stop that survives the page going away.
  useEffect(() => {
    const onPageHide = () => {
      const s = useLiveViewStore.getState().session
      const token = tokenStore.getAccessToken()
      if (!s || !isOpenRequest(s.request) || !token) return
      void fetch(`${env.apiBaseUrl}/screen-share/requests/${s.request.id}/stop`, {
        method: 'POST', keepalive: true, headers: { Authorization: `Bearer ${token}` },
      }).catch(() => undefined)
    }
    window.addEventListener('pagehide', onPageHide)
    return () => window.removeEventListener('pagehide', onPageHide)
  }, [])

  const now = useNow(status === 'PENDING')
  if (!session || !open) return null
  const name = session.employee.employee_name
  const { text } = requestStatusText(session.request, connection, name, now)
  const large = size === 'large'

  return (
    <section
      aria-label={`Live view of ${name}'s screen`}
      data-testid="floating-viewer"
      className={cn(
        'fixed bottom-4 right-4 z-50 overflow-hidden rounded-2xl border border-line bg-white shadow-2xl',
        large ? 'w-[min(960px,calc(100vw-2rem))]' : 'w-[min(380px,calc(100vw-2rem))]',
      )}
    >
      <header className="flex items-center gap-2 border-b border-line px-3 py-2">
        <span className={cn('h-2 w-2 shrink-0 rounded-full', connection === 'live' ? 'animate-pulse bg-red-500' : 'bg-amber-500')} aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-ink">{name}</p>
          <p className="truncate text-xs text-ink-muted" data-testid="floating-status">{text}</p>
        </div>
        <button
          type="button"
          onClick={() => setSize(large ? 'mini' : 'large')}
          className="rounded-lg p-1.5 text-ink-muted hover:bg-slate-100 hover:text-ink"
          aria-label={large ? 'Make the live view smaller' : 'Make the live view larger'}
          title={large ? 'Smaller' : 'Larger'}
        >
          {large ? <Minimize2 size={16} aria-hidden /> : <Maximize2 size={16} aria-hidden />}
        </button>
        <button
          type="button"
          onClick={() => void stop()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
          aria-label={session.request.status === 'PENDING' ? 'Cancel the request' : 'End the live view'}
        >
          <MonitorX size={14} aria-hidden /> {session.request.status === 'PENDING' ? 'Cancel' : 'End'}
        </button>
      </header>
      {viewer ? (
        <LiveViewer url={viewer.url} token={viewer.token} onConnectionChange={setConnection} />
      ) : (
        <div className="flex aspect-video items-center justify-center bg-[#0F1F3D] p-6 text-center text-sm text-slate-200">{text}</div>
      )}
    </section>
  )
}
