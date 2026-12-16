import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ClipboardCheck } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { IdleRequestsPanel } from '@/components/activity/IdleRequestsPanel'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { PageHeader } from '@/components/common/PageHeader'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { toUserMessage } from '@/utils/apiError'
import type { Correction, CorrectionStatus } from '@/types/task'

const FILTERS: { key: CorrectionStatus; label: string }[] = [
  { key: 'PENDING', label: 'Pending' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'REJECTED', label: 'Rejected' },
]

export default function CorrectionsPage() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'idle' ? 'idle' : 'task'
  return (
    <>
      <PageHeader title="Time Corrections" description="Review employee requests: task timer fixes, and idle time they say was work." />
      <div role="tablist" aria-label="Correction type" className="flex gap-1 border-b border-line">
        {([['task', 'Task time'], ['idle', 'Idle time']] as const).map(([key, label]) => (
          <button
            key={key}
            role="tab"
            type="button"
            aria-selected={tab === key}
            onClick={() => setParams(key === 'idle' ? { tab: 'idle' } : {}, { replace: true })}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === key ? 'border-brand-600 font-semibold text-brand-700' : 'border-transparent text-ink-muted hover:text-ink'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'idle' ? <IdleRequestsPanel /> : <TaskCorrections />}
    </>
  )
}

function TaskCorrections() {
  const [status, setStatus] = useState<CorrectionStatus>('PENDING')
  const list = useRemote(`corrections-${status}`, () => taskService.listCorrections(status))
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notes, setNotes] = useState<Record<string, string>>({})

  const decide = async (c: Correction, decision: 'APPROVE' | 'REJECT') => {
    setBusy(c.id)
    setError(null)
    try {
      await taskService.decideCorrection(c.id, { decision, admin_notes: notes[c.id] ?? '' })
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

      {error && <p className="text-sm text-rose-600">{error}</p>}

      <Card>
        {list.loading && !list.data ? (
          <p className="px-6 py-10 text-center text-sm text-ink-muted">Loading…</p>
        ) : list.error ? (
          <p className="px-6 py-10 text-center text-sm text-rose-600">{list.error}</p>
        ) : items.length === 0 ? (
          <EmptyState icon={ClipboardCheck} title="Nothing here" description="There are no correction requests matching this filter." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-faint">
                  <th className="px-6 py-3 font-medium">Employee</th>
                  <th className="px-6 py-3 font-medium">Task</th>
                  <th className="px-6 py-3 font-medium">Reason</th>
                  <th className="px-6 py-3 font-medium">Correction</th>
                  <th className="px-6 py-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {items.map((c) => (
                  <tr key={c.id} className="border-b border-line/70 align-top last:border-0">
                    <td className="px-6 py-3">
                      <p className="font-medium text-ink">{c.requested_by_name}</p>
                      <p className="text-xs text-ink-faint">{c.requested_by_code}</p>
                    </td>
                    <td className="px-6 py-3 font-mono text-xs text-ink-muted">{c.task_code}</td>
                    <td className="px-6 py-3 text-ink-muted">{c.reason}</td>
                    <td className="px-6 py-3 text-ink-muted">
                      <p>{c.original_end_time ? new Date(c.original_end_time).toLocaleString() : '—'}</p>
                      <p className="text-xs text-ink-faint">→ {new Date(c.requested_end_time).toLocaleString()}</p>
                    </td>
                    <td className="px-6 py-3">
                      {c.status === 'PENDING' ? (
                        <div className="flex flex-col items-end gap-2">
                          <input
                            className="w-48 rounded-lg border border-line px-2 py-1 text-xs text-ink outline-none focus:border-brand-400"
                            placeholder="Note (optional)"
                            value={notes[c.id] ?? ''}
                            onChange={(e) => setNotes((n) => ({ ...n, [c.id]: e.target.value }))}
                          />
                          <div className="flex gap-2">
                            <Button variant="secondary" className="text-rose-600" disabled={busy === c.id} onClick={() => void decide(c, 'REJECT')}>Reject</Button>
                            <Button variant="primary" className="bg-emerald-600 hover:bg-emerald-700" disabled={busy === c.id} onClick={() => void decide(c, 'APPROVE')}>Approve</Button>
                          </div>
                        </div>
                      ) : (
                        <p className="text-right text-xs text-ink-faint">{c.admin_notes || '—'}</p>
                      )}
                    </td>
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
