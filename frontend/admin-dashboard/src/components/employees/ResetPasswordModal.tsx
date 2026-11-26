import { AlertCircle, KeyRound, Loader2 } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Modal } from '@/components/common/Modal'
import { employeeService } from '@/services/employeeService'
import type { EmployeeRecord } from '@/types/employee'
import { toUserMessage } from '@/utils/apiError'
import { cn } from '@/utils/cn'
import { fullName } from '@/utils/employee'

interface Props {
  employee: EmployeeRecord
  onClose: () => void
  onDone: () => void
}

const fieldClass = (invalid: boolean) =>
  cn(
    'w-full rounded-lg border bg-white px-3 py-2 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-ink-muted',
    invalid ? 'border-red-400 focus:ring-red-200' : 'border-line focus:border-brand-500 focus:ring-brand-100',
  )

/** Client-side mirror of the backend policy: 8+ characters with at least one letter and one digit. */
function passwordProblem(pw: string): string | null {
  if (pw.length < 8) return 'Use at least 8 characters.'
  if (!/[A-Za-z]/.test(pw)) return 'Include at least one letter.'
  if (!/\d/.test(pw)) return 'Include at least one number.'
  return null
}

export function ResetPasswordModal({ employee, onClose, onDone }: Props) {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [apiError, setApiError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    setApiError(null)
    const problem = passwordProblem(password)
    if (problem) { setError(problem); return }
    if (password !== confirm) { setError('The two passwords do not match.'); return }
    setError(null)
    setSaving(true)
    try {
      await employeeService.setPassword(employee.id, password)
      onDone()
    } catch (e) {
      setApiError(toUserMessage(e))
      setSaving(false)
    }
  }

  return (
    <Modal title="Reset password" description={`Set a new password for ${fullName(employee)}.`} onClose={onClose} busy={saving}>
      <form onSubmit={handleSubmit} noValidate>
        <div className="space-y-5 px-6 py-5">
          {apiError && (
            <div role="alert" className="flex gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800">
              <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden />
              <p>{apiError}</p>
            </div>
          )}
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-800">
            This signs the employee out of all their sessions and clears any login lockout. Tell them the new password privately.
          </div>
          <div>
            <label htmlFor="new_password" className="mb-1 block text-sm font-medium text-ink">New password</label>
            <input id="new_password" type="password" value={password} onChange={(e) => { setPassword(e.target.value); setError(null) }} maxLength={128} aria-invalid={!!error} className={fieldClass(!!error)} autoComplete="new-password" autoFocus />
            <p className="mt-1 text-xs text-ink-faint">At least 8 characters with at least one letter and one number.</p>
          </div>
          <div>
            <label htmlFor="confirm_password" className="mb-1 block text-sm font-medium text-ink">Confirm new password</label>
            <input id="confirm_password" type="password" value={confirm} onChange={(e) => { setConfirm(e.target.value); setError(null) }} maxLength={128} aria-invalid={!!error} className={fieldClass(!!error)} autoComplete="new-password" />
            {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
          </div>
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-6 py-4">
          <button type="button" onClick={onClose} disabled={saving} className="rounded-lg border border-line bg-white px-4 py-2 text-sm font-medium text-ink hover:bg-slate-50 disabled:opacity-50">Cancel</button>
          <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-70">
            {saving ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <KeyRound size={16} aria-hidden />}
            Update password
          </button>
        </div>
      </form>
    </Modal>
  )
}
