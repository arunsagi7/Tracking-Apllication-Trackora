import { useEffect, useState } from 'react'
import { END_REASONS } from '@/components/liveMonitoring/endReasons'
import type { ViewerConnection } from '@/components/liveMonitoring/LiveViewer'
import type { ShareRequest } from '@/types/screenShare'

/** One sentence that says where a live-view request stands, in plain words. */
export function requestStatusText(
  request: ShareRequest, connection: ViewerConnection | null, name: string, now: number,
): { text: string; tone: string } {
  switch (request.status) {
    case 'PENDING': {
      const left = Math.max(0, Math.round((new Date(request.expires_at).getTime() - now) / 1000))
      return { text: `Waiting for ${name} to approve… (${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} left)`, tone: 'text-ink' }
    }
    case 'APPROVED':
      return {
        text: request.mode === 'DIRECT'
          ? `Starting the live view on ${name}'s computer. They are shown your name and reason…`
          : `${name} approved. Waiting for them to choose a screen…`,
        tone: 'text-ink',
      }
    case 'ACTIVE':
      if (connection === 'failed' || connection === 'disconnected') {
        return { text: 'Could not show the live view. The employee is sharing, but this browser could not connect.', tone: 'text-rose-700' }
      }
      return { text: connection === 'live' ? 'Live' : connection === 'reconnecting' ? 'Reconnecting…' : 'Connecting to the live view…', tone: 'text-emerald-700' }
    case 'REJECTED':
      return { text: 'Request rejected. The employee declined.', tone: 'text-rose-700' }
    default:
      return { text: END_REASONS[request.end_reason ?? ''] ?? 'Screen sharing has ended.', tone: 'text-ink-muted' }
  }
}

/** Re-renders every second while a request is waiting, so the countdown moves. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [active])
  return now
}
