import type { ActivityTimeline, IdleRequestStatus } from '@/types/activity'

export interface TimelineEntry {
  key: string
  kind: 'APP' | 'IDLE'
  start: string
  end: string
  seconds: number
  app: string | null
  domain: string | null
  /** IDLE entries: the segment id and its idle-as-work request status. */
  clientEventId?: string | null
  requestStatus?: IdleRequestStatus | null
}

/** Joins back-to-back events of the same app and website (the desktop app uploads in short slices). */
export function mergeTimeline(timeline: ActivityTimeline, gapSeconds = 10): TimelineEntry[] {
  const out: TimelineEntry[] = []
  for (const item of timeline.items) {
    // Idle segments are shown (including approved ones, which now count as ACTIVE); plain active periods are not.
    if (item.kind === 'STATE' && item.state !== 'IDLE' && !item.idle_request_status) continue
    const kind = item.kind === 'APP' ? 'APP' : 'IDLE'
    const prev = out[out.length - 1]
    const gap = prev ? (new Date(item.started_at).getTime() - new Date(prev.end).getTime()) / 1000 : Infinity
    if (prev && kind === 'APP' && prev.kind === kind && prev.app === item.app_name && prev.domain === item.domain && gap <= gapSeconds) {
      prev.end = item.ended_at
      prev.seconds += item.duration_seconds
      continue
    }
    out.push({
      key: `${item.kind}-${item.started_at}`,
      kind,
      start: item.started_at,
      end: item.ended_at,
      seconds: item.duration_seconds,
      app: item.app_name,
      domain: item.domain,
      clientEventId: item.client_event_id ?? null,
      requestStatus: item.idle_request_status ?? null,
    })
  }
  return out
}

