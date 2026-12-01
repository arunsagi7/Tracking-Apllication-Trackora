import type { LeaveRequest } from '@/types/leave'

/** Human-readable "when" for a request: a date range for leave, a date + time span for permission. */
export function formatLeaveWhen(r: LeaveRequest): string {
  if (r.request_type === 'LEAVE') {
    if (r.start_date && r.end_date) {
      return r.start_date === r.end_date ? r.start_date : `${r.start_date} → ${r.end_date}`
    }
    return r.start_date ?? '—'
  }
  const date = r.start_date ?? ''
  const span = r.start_time && r.end_time ? `${r.start_time.slice(0, 5)}–${r.end_time.slice(0, 5)}` : ''
  return [date, span].filter(Boolean).join(' ') || '—'
}
