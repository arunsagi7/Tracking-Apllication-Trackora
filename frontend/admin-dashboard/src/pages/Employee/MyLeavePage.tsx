import { type FormEvent, useState } from 'react'
import { CalendarClock, Plus } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { PageHeader } from '@/components/common/PageHeader'
import { LeaveStatusBadge } from '@/components/leave/LeaveStatusBadge'
import { useRemote } from '@/hooks/useRemote'
import { leaveService } from '@/services/leaveService'
import { toUserMessage } from '@/utils/apiError'
import { formatLeaveWhen } from '@/utils/leave'
import type { LeaveRequestInput, LeaveType } from '@/types/leave'

const EMPTY: LeaveRequestInput = {
  request_type: 'LEAVE',
  subject: '',
  reason: '',
  start_date: '',
  end_date: '',
  start_time: '',
  end_time: '',
}

const INPUT =
  'w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100'
const LABEL = 'mb-1 block text-xs font-medium text-ink-muted'

export default function MyLeavePage() {
  const [form, setForm] = useState<LeaveRequestInput>(EMPTY)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const mine = useRemote('leave-mine', () => leaveService.listMine({ page: 1, page_size: 50 }))

  const isLeave = form.request_type === 'LEAVE'
  const set = (patch: Partial<LeaveRequestInput>) => setForm((f) => ({ ...f, ...patch }))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setOk(null)
    // Client-side mirror of the backend rules for a friendlier message; the server re-validates.
    if (!form.subject?.trim()) return setError('Please enter a subject.')
    if (isLeave && (!form.start_date || !form.end_date)) return setError('A leave request needs a start and end date.')
    if (isLeave && form.start_date && form.end_date && form.end_date < form.start_date)
      return setError('The end date must not be before the start date.')
    if (!isLeave && (!form.start_date || !form.start_time || !form.end_time))
      return setError('A permission needs a date, a start time and an end time.')
    if (!isLeave && form.start_time && form.end_time && form.end_time <= form.start_time)
      return setError('The end time must be after the start time.')

    const payload: LeaveRequestInput = isLeave
      ? {
          request_type: 'LEAVE',
          subject: form.subject,
          reason: form.reason,
          start_date: form.start_date,
          end_date: form.end_date,
        }
      : {
          request_type: 'PERMISSION',
          subject: form.subject,
          reason: form.reason,
          start_date: form.start_date,
          end_date: form.start_date,
          start_time: form.start_time,
          end_time: form.end_time,
        }

    setSubmitting(true)
    try {
      await leaveService.create(payload)
      setForm(EMPTY)
      setOk('Request submitted.')
      mine.reload()
    } catch (err) {
      setError(toUserMessage(err))
    } finally {
      setSubmitting(false)
    }
  }

  const items = mine.data?.items ?? []

  return (
    <>
      <PageHeader title="Leave & Permission" description="Request time off or a short permission, and track your requests." />

      <Card className="p-6">
        <form className="space-y-4" onSubmit={(e) => void submit(e)}>
          <div className="flex gap-2">
            {(['LEAVE', 'PERMISSION'] as LeaveType[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => set({ request_type: t })}
                className={`rounded-lg border px-4 py-2 text-sm font-medium transition-colors ${
                  form.request_type === t
                    ? 'border-brand-200 bg-brand-50 text-brand-700'
                    : 'border-line bg-white text-ink-muted hover:bg-slate-50'
                }`}
              >
                {t === 'LEAVE' ? 'Leave (full days)' : 'Permission (hours)'}
              </button>
            ))}
          </div>

          <div>
            <label className={LABEL} htmlFor="leave-subject">
              Subject
            </label>
            <input
              id="leave-subject"
              className={INPUT}
              value={form.subject}
              maxLength={200}
              onChange={(e) => set({ subject: e.target.value })}
              placeholder={isLeave ? 'e.g. Family function' : 'e.g. Bank work'}
            />
          </div>

          {isLeave ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className={LABEL} htmlFor="leave-start">
                  Start date
                </label>
                <input id="leave-start" type="date" className={INPUT} value={form.start_date ?? ''} onChange={(e) => set({ start_date: e.target.value })} />
              </div>
              <div>
                <label className={LABEL} htmlFor="leave-end">
                  End date
                </label>
                <input id="leave-end" type="date" className={INPUT} value={form.end_date ?? ''} onChange={(e) => set({ end_date: e.target.value })} />
              </div>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className={LABEL} htmlFor="perm-date">
                  Date
                </label>
                <input id="perm-date" type="date" className={INPUT} value={form.start_date ?? ''} onChange={(e) => set({ start_date: e.target.value })} />
              </div>
              <div>
                <label className={LABEL} htmlFor="perm-start">
                  From
                </label>
                <input id="perm-start" type="time" className={INPUT} value={form.start_time ?? ''} onChange={(e) => set({ start_time: e.target.value })} />
              </div>
              <div>
                <label className={LABEL} htmlFor="perm-end">
                  To
                </label>
                <input id="perm-end" type="time" className={INPUT} value={form.end_time ?? ''} onChange={(e) => set({ end_time: e.target.value })} />
              </div>
            </div>
          )}

          <div>
            <label className={LABEL} htmlFor="leave-reason">
              Reason (optional)
            </label>
            <textarea id="leave-reason" rows={3} maxLength={5000} className={INPUT} value={form.reason ?? ''} onChange={(e) => set({ reason: e.target.value })} />
          </div>

          {error && <p className="text-sm text-rose-600">{error}</p>}
          {ok && <p className="text-sm text-emerald-600">{ok}</p>}

          <div className="flex justify-end">
            <Button type="submit" variant="primary" disabled={submitting}>
              <Plus size={16} aria-hidden /> {submitting ? 'Submitting…' : 'Submit request'}
            </Button>
          </div>
        </form>
      </Card>

      <Card>
        <div className="border-b border-line px-6 py-4">
          <h2 className="text-sm font-semibold text-ink">My requests</h2>
        </div>
        {mine.loading && !mine.data ? (
          <p className="px-6 py-10 text-center text-sm text-ink-muted">Loading…</p>
        ) : mine.error ? (
          <p className="px-6 py-10 text-center text-sm text-rose-600">{mine.error}</p>
        ) : items.length === 0 ? (
          <EmptyState icon={CalendarClock} title="No requests yet" description="Your submitted leave and permission requests will appear here." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-faint">
                  <th className="px-6 py-3 font-medium">Type</th>
                  <th className="px-6 py-3 font-medium">Subject</th>
                  <th className="px-6 py-3 font-medium">When</th>
                  <th className="px-6 py-3 font-medium">Status</th>
                  <th className="px-6 py-3 font-medium">Note</th>
                </tr>
              </thead>
              <tbody>
                {items.map((r) => (
                  <tr key={r.id} className="border-b border-line/70 last:border-0">
                    <td className="px-6 py-3 text-ink">{r.request_type === 'LEAVE' ? 'Leave' : 'Permission'}</td>
                    <td className="px-6 py-3 text-ink">{r.subject}</td>
                    <td className="px-6 py-3 text-ink-muted">{formatLeaveWhen(r)}</td>
                    <td className="px-6 py-3">
                      <LeaveStatusBadge status={r.status} />
                    </td>
                    <td className="px-6 py-3 text-ink-muted">{r.decision_note || '—'}</td>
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
