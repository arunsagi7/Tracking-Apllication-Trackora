import { useState } from 'react'
import { Coffee } from 'lucide-react'
import { IdleStatusBadge } from '@/components/activity/IdleStatusBadge'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { useRemote } from '@/hooks/useRemote'
import { activityService } from '@/services/activityService'
import { formatDuration } from '@/utils/analytics'
import { toUserMessage } from '@/utils/apiError'
import type { IdleRequest, IdleRequestStatus } from '@/types/activity'

const FILTERS: { key: IdleRequestStatus; label: string }[] = [
  { key: 'PENDING', label: 'Pending' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'REJECTED', label: 'Rejected' },
]

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })

/** Admin/manager queue: employees' requests to count idle time as work. Approve = work, reject = stays idle. */
export function IdleRequestsPanel() {
  const [status, setStatus] = useState<IdleRequestStatus>('PENDING')
  const list = useRemote(`idle-requests-${status}`, () => activityService.idleRequests(status))
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notes, setNotes] = useState<Record<string, string>>({})

  const decide = async (r: IdleRequest, decision: 'APPROVE' | 'REJECT') => {
    setBusy(r.id)
    setError(null)
    try {
      await activityService.decideIdleRequest(r.id, decision, notes[r.id])
      list.reload()
    } catch (e) {
      setError(toUserMessage(e))
    } finally {
      setBusy(null)
    }
  }

  const items = list.data ?? []

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setStatus(f.key)}
            className={`rounded-lg border px-3.5 py-1.5 text-sm font-medium transition-colors ${
              status === f.key ? 'border-brand-200 bg-brand-50 text-brand-700' : 'border-line bg-white text-ink-muted hover:bg-slate-50'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}

      <Card>
        {list.loading && !list.data ? (
          <p className="px-6 py-10 text-center text-sm text-ink-muted">Loading…</p>
        ) : list.error ? (
          <p className="px-6 py-10 text-center text-sm text-rose-600">{list.error}</p>
        ) : items.length === 0 ? (
          <EmptyState icon={Coffee} title="Nothing here" description="No idle-time requests match this filter." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-faint">
                  <th className="px-6 py-3 font-medium">Employee</th>
                  <th className="px-6 py-3 font-medium">Idle period</th>
                  <th className="px-6 py-3 font-medium">Reason</th>
                  <th className="px-6 py-3 font-medium">{status === 'PENDING' ? 'Note to employee' : 'Decision'}</th>
                  {status === 'PENDING' && <th className="px-6 py-3 text-right font-medium">Action</th>}
                </tr>
              </thead>
              <tbody>
                {items.map((r) => (
                  <tr key={r.id} className="border-b border-line/70 align-top last:border-0">
                    <td className="px-6 py-3">
                      <p className="font-medium text-ink">{r.employee_name}</p>
                      <p className="text-xs text-ink-faint">{r.employee_code}{r.department_name ? ` · ${r.department_name}` : ''}</p>
                    </td>
                    <td className="px-6 py-3 text-ink-muted">
                      <p className="font-medium text-ink">{formatDuration(r.idle_seconds)}</p>
                      <p className="text-xs">{when(r.idle_started_at)} – {time(r.idle_ended_at)}</p>
                    </td>
                    <td className="max-w-xs px-6 py-3 text-ink">{r.reason}<p className="text-xs text-ink-faint">Asked {when(r.requested_at)}</p></td>
                    <td className="px-6 py-3">
                      {status === 'PENDING' ? (
                        <input
                          aria-label={`Note for ${r.employee_name}`}
                          value={notes[r.id] ?? ''}
                          maxLength={500}
                          onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value }))}
                          placeholder="Optional"
                          className="w-48 rounded-lg border border-line px-2.5 py-1.5 text-sm outline-none focus:border-brand-400"
                        />
                      ) : (
                        <div className="space-y-1">
                          <IdleStatusBadge status={r.status} />
                          <p className="text-xs text-ink-faint">{r.decided_by_name ?? '—'}{r.decided_at ? ` · ${when(r.decided_at)}` : ''}</p>
                          {r.admin_note && <p className="text-xs text-ink-muted">{r.admin_note}</p>}
                        </div>
                      )}
                    </td>
                    {status === 'PENDING' && (
                      <td className="px-6 py-3">
                        <div className="flex justify-end gap-2">
                          <Button variant="secondary" className="text-rose-600" disabled={busy === r.id}
                            onClick={() => void decide(r, 'REJECT')} aria-label={`Reject ${r.employee_name}`}>Reject</Button>
                          <Button variant="primary" className="bg-emerald-600 hover:bg-emerald-700" disabled={busy === r.id}
                            onClick={() => void decide(r, 'APPROVE')} aria-label={`Approve ${r.employee_name}`}>Approve</Button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  )
}
