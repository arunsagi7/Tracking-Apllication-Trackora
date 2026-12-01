import { useState } from 'react'
import { CalendarClock, Check, X } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { Modal } from '@/components/common/Modal'
import { PageHeader } from '@/components/common/PageHeader'
import { LeaveStatusBadge } from '@/components/leave/LeaveStatusBadge'
import { useRemote } from '@/hooks/useRemote'
import { leaveService } from '@/services/leaveService'
import { toUserMessage } from '@/utils/apiError'
import { formatLeaveWhen } from '@/utils/leave'
import type { LeaveRequest, LeaveStatus } from '@/types/leave'

type Filter = 'ALL' | LeaveStatus
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'ALL', label: 'All' },
  { key: 'PENDING', label: 'Pending' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'REJECTED', label: 'Rejected' },
]

export default function LeavePage() {
  const [filter, setFilter] = useState<Filter>('PENDING')
  const list = useRemote(`leave-review-${filter}`, () =>
    leaveService.listForReview({ page: 1, page_size: 100, status: filter === 'ALL' ? undefined : filter }),
  )
  const [decision, setDecision] = useState<{ req: LeaveRequest; action: 'APPROVED' | 'REJECTED' } | null>(null)

  const items = list.data?.items ?? []

  return (
    <>
      <PageHeader title="Leave & Permission" description="Review and decide on employee leave and permission requests." />

      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            className={`rounded-lg border px-3.5 py-1.5 text-sm font-medium transition-colors ${
              filter === f.key ? 'border-brand-200 bg-brand-50 text-brand-700' : 'border-line bg-white text-ink-muted hover:bg-slate-50'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      <Card>
        {list.loading && !list.data ? (
          <p className="px-6 py-10 text-center text-sm text-ink-muted">Loading…</p>
        ) : list.error ? (
          <p className="px-6 py-10 text-center text-sm text-rose-600">{list.error}</p>
        ) : items.length === 0 ? (
          <EmptyState icon={CalendarClock} title="Nothing here" description="There are no requests matching this filter." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-faint">
                  <th className="px-6 py-3 font-medium">Employee</th>
                  <th className="px-6 py-3 font-medium">Type</th>
                  <th className="px-6 py-3 font-medium">Subject</th>
                  <th className="px-6 py-3 font-medium">When</th>
                  <th className="px-6 py-3 font-medium">Status</th>
                  <th className="px-6 py-3 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody>
                {items.map((r) => (
                  <tr key={r.id} className="border-b border-line/70 align-top last:border-0">
                    <td className="px-6 py-3">
                      <p className="font-medium text-ink">{r.employee_name}</p>
                      <p className="text-xs text-ink-faint">{r.employee_code}</p>
                    </td>
                    <td className="px-6 py-3 text-ink">{r.request_type === 'LEAVE' ? 'Leave' : 'Permission'}</td>
                    <td className="px-6 py-3 text-ink">
                      <p>{r.subject}</p>
                      {r.reason && <p className="mt-0.5 text-xs text-ink-muted">{r.reason}</p>}
                    </td>
                    <td className="px-6 py-3 text-ink-muted">{formatLeaveWhen(r)}</td>
                    <td className="px-6 py-3">
                      <LeaveStatusBadge status={r.status} />
                    </td>
                    <td className="px-6 py-3">
                      {r.status === 'PENDING' ? (
                        <div className="flex justify-end gap-2">
                          <Button variant="primary" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => setDecision({ req: r, action: 'APPROVED' })}>
                            <Check size={16} aria-hidden /> Approve
                          </Button>
                          <Button variant="secondary" className="text-rose-600" onClick={() => setDecision({ req: r, action: 'REJECTED' })}>
                            <X size={16} aria-hidden /> Reject
                          </Button>
                        </div>
                      ) : (
                        <p className="text-right text-xs text-ink-faint">{r.decision_note || '—'}</p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {decision && (
        <DecisionModal
          req={decision.req}
          action={decision.action}
          onClose={() => setDecision(null)}
          onDone={() => {
            setDecision(null)
            list.reload()
          }}
        />
      )}
    </>
  )
}

function DecisionModal({
  req,
  action,
  onClose,
  onDone,
}: {
  req: LeaveRequest
  action: 'APPROVED' | 'REJECTED'
  onClose: () => void
  onDone: () => void
}) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const approve = action === 'APPROVED'

  const confirm = async () => {
    setBusy(true)
    setError(null)
    try {
      await leaveService.decide(req.id, { status: action, decision_note: note })
      onDone()
    } catch (err) {
      setError(toUserMessage(err))
      setBusy(false)
    }
  }

  return (
    <Modal title={approve ? 'Approve request' : 'Reject request'} description={`${req.employee_name} · ${req.subject}`} onClose={onClose} busy={busy}>
      <div className="space-y-4 px-6 py-5">
        <div className="rounded-lg bg-slate-50 px-4 py-3 text-sm text-ink-muted">
          <span className="font-medium text-ink">{req.request_type === 'LEAVE' ? 'Leave' : 'Permission'}</span> · {formatLeaveWhen(req)}
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-ink-muted" htmlFor="decision-note">
            Note (optional)
          </label>
          <textarea
            id="decision-note"
            rows={3}
            maxLength={2000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100"
            placeholder="Add a note for the employee…"
          />
        </div>
        {error && <p className="text-sm text-rose-600">{error}</p>}
      </div>
      <div className="flex justify-end gap-2 border-t border-line px-6 py-4">
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button
          variant="primary"
          className={approve ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'}
          onClick={() => void confirm()}
          disabled={busy}
        >
          {busy ? 'Saving…' : approve ? 'Approve' : 'Reject'}
        </Button>
      </div>
    </Modal>
  )
}
