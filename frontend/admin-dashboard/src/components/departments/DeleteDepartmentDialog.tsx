import { AlertCircle, AlertTriangle, Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Modal } from '@/components/common/Modal'
import { departmentService } from '@/services/employeeService'
import type { Department } from '@/types/employee'
import { toUserMessage } from '@/utils/apiError'

interface Props {
  department: Department
  onClose: () => void
  onDeleted: (name: string, unassigned: number) => void
}

/**
 * Safe deletion. The employee count is re-read from the server when the dialog opens. With no employees
 * the delete is a plain confirmation; with employees it needs an explicit, separate acknowledgement and
 * the backend would refuse (409) without it. Employee records are never deleted.
 */
export function DeleteDepartmentDialog({ department, onClose, onDeleted }: Props) {
  const [fresh, setFresh] = useState<{ count: number } | { error: string } | null>(null)
  const [acknowledged, setAcknowledged] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    departmentService
      .get(department.id)
      .then((d) => { if (!cancelled) setFresh({ count: d.employee_count }) })
      .catch((e: unknown) => { if (!cancelled) setFresh({ error: toUserMessage(e) }) })
    return () => { cancelled = true }
  }, [department.id])

  const count = fresh && 'count' in fresh ? fresh.count : null

  async function confirm() {
    if (count === null) return
    setBusy(true)
    setError(null)
    try {
      await departmentService.remove(department.id, count > 0)
      onDeleted(department.name, count)
    } catch (e) {
      setError(toUserMessage(e))
      setBusy(false)
    }
  }

  return (
    <Modal title="Delete department?" onClose={onClose} busy={busy}>
      <div className="space-y-4 px-6 py-5">
        {fresh === null && (
          <p className="flex items-center gap-2 text-sm text-ink-muted"><Loader2 size={16} className="animate-spin" aria-hidden /> Checking assigned employees…</p>
        )}
        {fresh && 'error' in fresh && (
          <div role="alert" className="flex gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800">
            <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden /><p>{fresh.error}</p>
          </div>
        )}
        {count === 0 && (
          <p className="text-sm text-ink-muted">“{department.name}” has no employees and will be permanently deleted.</p>
        )}
        {count !== null && count > 0 && (
          <div className="space-y-3">
            <div role="alert" className="flex gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-900">
              <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden />
              <p>
                <strong>{count} employee{count === 1 ? ' is' : 's are'} assigned to “{department.name}”.</strong>{' '}
                They will <strong>not</strong> be deleted, but they will be left without a department.{' '}
                <Link to={`/employees?department=${department.id}`} className="font-medium underline" onClick={onClose}>View these employees</Link> to reassign them first.
              </p>
            </div>
            <label className="flex items-start gap-2.5 text-sm text-ink">
              <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} className="mt-0.5 h-4 w-4 accent-brand-600" />
              <span>I understand — delete the department and leave these {count} employee{count === 1 ? '' : 's'} without a department.</span>
            </label>
          </div>
        )}
        {error && (
          <div role="alert" className="flex gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800">
            <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden /><p>{error}</p>
          </div>
        )}
      </div>
      <div className="flex justify-end gap-2 border-t border-line px-6 py-4">
        <button type="button" onClick={onClose} disabled={busy} className="rounded-lg border border-line bg-white px-4 py-2 text-sm font-medium text-ink hover:bg-slate-50 disabled:opacity-50">Cancel</button>
        <button
          type="button"
          onClick={() => void confirm()}
          disabled={busy || count === null || (count > 0 && !acknowledged)}
          className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy && <Loader2 size={16} className="animate-spin" aria-hidden />}
          {count !== null && count > 0 ? 'Delete and unassign employees' : 'Delete department'}
        </button>
      </div>
    </Modal>
  )
}
