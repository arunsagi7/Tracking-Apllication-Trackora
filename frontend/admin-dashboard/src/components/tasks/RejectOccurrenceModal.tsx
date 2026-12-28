import { useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { taskService } from '@/services/taskService'
import type { Task } from '@/types/task'
import { formatDisplayDate } from '@/utils/allocationDates'
import { toUserMessage } from '@/utils/apiError'
import { taskCodeLabel } from '@/utils/task'

/** HRMS: a submitted recurring day is approved or rejected. Rejecting closes that day; it is never reworked. */
export function RejectOccurrenceModal({ task, onClose, onRejected }: { task: Task; onClose: () => void; onRejected: () => void }) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const submit = async () => {
    if (!reason.trim()) {
      setError('Enter a reason for rejecting this occurrence.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      await taskService.rejectRecurring(task.id, reason.trim())
      onRejected()
    } catch (err) {
      setError(toUserMessage(err))
      setSaving(false)
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/45 p-4" onClick={(e) => { if (e.target === e.currentTarget && !saving) onClose() }}>
      <div role="dialog" aria-modal="true" aria-label="Reject This Recurring Occurrence" className="w-full max-w-[460px] rounded-[14px] bg-white p-6 shadow-[0_20px_60px_rgba(15,23,42,0.22)]">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-[16px] font-bold text-[#172b4d]">Reject This Recurring Occurrence</h3>
          <button type="button" disabled={saving} onClick={onClose} aria-label="Close reject modal" className="rounded-lg p-1 text-[#64748b] hover:bg-slate-100 hover:text-[#172b4d]"><X size={17} /></button>
        </div>
        <div className="mb-4 flex flex-wrap items-center gap-2.5 rounded-[10px] bg-[#f4f7fb] px-3.5 py-2.5 text-[13px] font-bold text-[#172b4d]">
          <span className="rounded bg-[#eef4ff] px-2 py-0.5 text-[11px] text-[#2563eb]">{taskCodeLabel(task)}</span>
          {task.task_name}
          {task.generated_for_date && <span className="text-[12px] font-medium text-[#64748b]">{formatDisplayDate(task.generated_for_date)}</span>}
        </div>
        <label htmlFor="recurring-reject-reason" className="mb-1.5 block text-[12px] font-bold text-[#475569]">
          <span className="mr-0.5 text-rose-500">*</span>Reason for rejection
        </label>
        <textarea
          id="recurring-reject-reason" rows={4} value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder="Explain why this date's submission was rejected"
          className="w-full rounded-[8px] border border-[#e2e8f0] px-3 py-2 text-[13px] text-[#172b4d] outline-none placeholder:text-[#94a3b8] focus:border-[#D14E9A]"
        />
        {error && <p role="alert" className="mt-1 text-[12px] text-rose-600">{error}</p>}
        <p className="mt-2 text-[12px] text-[#64748b]">This occurrence will be closed. It will not be sent back for rework.</p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" disabled={saving} onClick={onClose} className="h-9 rounded-[8px] border border-[#e2e8f0] bg-white px-4 text-[13px] font-semibold text-[#172b4d] hover:bg-slate-50">Cancel</button>
          <button type="button" disabled={saving} onClick={() => void submit()} className="h-9 rounded-[8px] bg-[#ff4d4f] px-4 text-[13px] font-semibold text-white hover:bg-[#ff7875] disabled:opacity-60">
            {saving ? 'Rejecting…' : 'Reject Occurrence'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
