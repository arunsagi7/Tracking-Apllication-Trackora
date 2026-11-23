import { useState, type FormEvent } from 'react'
import { AlertCircle, Eye, Loader2 } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Modal } from '@/components/common/Modal'
import type { MonitorRow } from '@/types/screenShare'

/** Must match the server (StartDirectView.reason: 10–500 characters after trimming). */
export const REASON_MIN = 10
export const REASON_MAX = 500

interface Props {
  employee: MonitorRow
  busy: boolean
  error: string | null
  onCancel: () => void
  onConfirm: (reason: string) => void
}

/**
 * Asks the viewer why they need to see this screen now. The reason is mandatory, kept in the audit log and
 * shown to the employee next to the viewer's name, so the dialog says so plainly before anything starts.
 */
export function DirectViewDialog({ employee, busy, error, onCancel, onConfirm }: Props) {
  const [reason, setReason] = useState('')
  const trimmed = reason.trim()
  const valid = trimmed.length >= REASON_MIN && trimmed.length <= REASON_MAX

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (valid && !busy) onConfirm(trimmed)
  }

  return (
    <Modal title={`View ${employee.employee_name}'s screen`} description={`${employee.employee_code}${employee.department ? ` · ${employee.department}` : ''}`} onClose={onCancel} busy={busy}>
      <form onSubmit={submit} className="space-y-4 px-6 py-5">
        <div>
          <label htmlFor="direct-reason" className="text-sm font-medium text-ink">Reason for viewing</label>
          <textarea
            id="direct-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={REASON_MAX}
            rows={3}
            required
            disabled={busy}
            placeholder="For example: Checking the deployment the employee reported as stuck"
            className="mt-1.5 w-full resize-y rounded-lg border border-line px-3 py-2 text-sm text-ink outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100 disabled:bg-slate-50"
          />
          <p className="mt-1 flex justify-between text-xs text-ink-muted">
            <span>{trimmed.length < REASON_MIN ? `At least ${REASON_MIN} characters` : 'Required'}</span>
            <span>{trimmed.length}/{REASON_MAX}</span>
          </p>
        </div>

        <ul className="space-y-1 rounded-lg border border-line bg-slate-50 px-4 py-3 text-xs text-ink-muted">
          <li>{employee.employee_name} will see a notice with your name and this reason while you watch.</li>
          <li>They can stop sharing at any time.</li>
          <li>Your name, the reason and the start and end time are kept in the audit log. Nothing is recorded.</li>
        </ul>

        {error && (
          <div role="alert" className="flex gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700">
            <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden /> {error}
          </div>
        )}

        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <Button onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!valid || busy}>
            {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Eye size={16} aria-hidden />}
            Start viewing
          </Button>
        </div>
      </form>
    </Modal>
  )
}
