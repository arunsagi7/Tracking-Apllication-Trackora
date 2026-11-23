import { useState } from 'react'
import { AlertCircle, ChevronLeft, ChevronRight, History, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { useRemote } from '@/hooks/useRemote'
import { screenShareService } from '@/services/screenShareService'
import type { ShareSession } from '@/types/screenShare'
import { END_REASONS } from '@/components/liveMonitoring/endReasons'

const PAGE_SIZE = 10

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

function duration(s: ShareSession): string {
  if (!s.started_at) return '—'
  const end = s.ended_at ? new Date(s.ended_at).getTime() : Date.now()
  const secs = Math.max(0, Math.round((end - new Date(s.started_at).getTime()) / 1000))
  const m = Math.floor(secs / 60)
  return m > 0 ? `${m} min ${secs % 60} s` : `${secs} s`
}

function outcome(s: ShareSession): string {
  if (['PENDING', 'APPROVED', 'ACTIVE'].includes(s.status)) return s.status === 'ACTIVE' ? 'Live now' : 'Starting'
  if (s.status === 'REJECTED') return 'Declined by the employee'
  if (s.end_reason === 'ADMIN_STOPPED') return 'Stopped by the viewer'
  if (s.end_reason === 'ADMIN_CANCELLED') return 'Cancelled by the viewer'
  if (s.end_reason === 'VIEWER_ACCESS_REVOKED') return "The viewer's access changed"
  return END_REASONS[s.end_reason ?? ''] ?? 'Ended'
}

/** Audit trail of every live view: who watched whom, why, for how long, and how it ended. Administrators only. */
export function ViewingHistory({ refreshKey }: { refreshKey: string }) {
  const [page, setPage] = useState(1)
  const res = useRemote(`ss-sessions:${page}:${refreshKey}`, () => screenShareService.sessions({ page, page_size: PAGE_SIZE }))
  const data = res.data

  return (
    <Card className="overflow-hidden" data-testid="viewing-history">
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
        <div className="flex items-center gap-2">
          <History size={18} className="text-ink-muted" aria-hidden />
          <h2 className="text-base font-semibold text-ink">Viewing history</h2>
        </div>
        <Button onClick={res.reload} aria-label="Refresh viewing history"><RefreshCw size={16} aria-hidden /></Button>
      </div>

      {res.error && !data ? (
        <div role="alert" className="flex items-center gap-2 px-5 py-6 text-sm text-red-700">
          <AlertCircle size={16} aria-hidden /> {res.error}
        </div>
      ) : !data ? (
        <div className="flex items-center gap-2 px-5 py-6 text-sm text-ink-muted" aria-busy="true">
          <Loader2 size={16} className="animate-spin" aria-hidden /> Loading history…
        </div>
      ) : data.items.length === 0 ? (
        <p className="px-5 py-6 text-sm text-ink-muted">No screens have been viewed yet.</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-slate-50 text-xs uppercase tracking-wide text-ink-muted">
                <tr>
                  <th className="px-5 py-3 font-medium">When</th>
                  <th className="px-5 py-3 font-medium">Employee</th>
                  <th className="px-5 py-3 font-medium">Viewed by</th>
                  <th className="px-5 py-3 font-medium">Type</th>
                  <th className="px-5 py-3 font-medium">Reason</th>
                  <th className="px-5 py-3 font-medium">Duration</th>
                  <th className="px-5 py-3 font-medium">Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.items.map((s) => (
                  <tr key={s.id} className="align-top">
                    <td className="whitespace-nowrap px-5 py-3 text-ink-muted">{when(s.requested_at)}</td>
                    <td className="px-5 py-3">
                      <p className="font-medium text-ink">{s.employee_name}</p>
                      <p className="text-xs text-ink-muted">{s.employee_code}{s.department ? ` · ${s.department}` : ''}</p>
                    </td>
                    <td className="px-5 py-3 text-ink-muted">{s.requested_by_name ?? '—'}</td>
                    <td className="whitespace-nowrap px-5 py-3 text-ink-muted">{s.mode === 'DIRECT' ? 'Direct view' : 'Request'}</td>
                    <td className="max-w-xs px-5 py-3 text-ink-muted"><span className="break-words">{s.reason ?? '—'}</span></td>
                    <td className="whitespace-nowrap px-5 py-3 text-ink-muted">{duration(s)}</td>
                    <td className="px-5 py-3 text-ink-muted">{outcome(s)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.pages > 1 && (
            <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3 text-sm text-ink-muted">
              <span>Page {data.page} of {data.pages}</span>
              <Button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} aria-label="Previous page"><ChevronLeft size={16} aria-hidden /></Button>
              <Button onClick={() => setPage((p) => Math.min(data.pages, p + 1))} disabled={page >= data.pages} aria-label="Next page"><ChevronRight size={16} aria-hidden /></Button>
            </div>
          )}
        </>
      )}
    </Card>
  )
}
