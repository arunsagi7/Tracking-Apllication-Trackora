import { useState } from 'react'
import { Button } from '@/components/common/Button'
import { Modal } from '@/components/common/Modal'
import { TaskActivityTimeline } from '@/components/tasks/TaskActivityTimeline'
import { TaskAttachments } from '@/components/tasks/TaskAttachments'
import { TaskStatusBadge } from '@/components/tasks/TaskStatusBadge'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { toUserMessage } from '@/utils/apiError'
import { formatHours, taskCodeLabel, TASK_PRIORITY_LABELS } from '@/utils/task'
import type { Task } from '@/types/task'

const INPUT =
  'w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100'
const LABEL = 'mb-1 block text-xs font-medium text-ink-muted'

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-ink-faint">{label}</p>
      <p className="text-sm text-ink">{value || '—'}</p>
    </div>
  )
}

export function EmployeeTaskModal({ taskId, onClose, onChanged }: { taskId: string; onClose: () => void; onChanged: () => void }) {
  const { data: task, loading, error, reload } = useRemote(`my-task-${taskId}`, () => taskService.get(taskId))
  const [submitting, setSubmitting] = useState(false)
  const [link, setLink] = useState('')
  const [remarks, setRemarks] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const run = async (fn: () => Promise<Task>) => {
    setBusy(true)
    setActionError(null)
    try {
      await fn()
      setSubmitting(false)
      reload()
      onChanged()
    } catch (err) {
      setActionError(toUserMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Task" description={task ? taskCodeLabel(task) : undefined} onClose={onClose} busy={busy}>
      <div className="max-h-[70vh] space-y-5 overflow-y-auto px-6 py-5">
        {loading && !task ? (
          <p className="text-sm text-ink-muted">Loading…</p>
        ) : error || !task ? (
          <p className="text-sm text-rose-600">{error ?? 'Not found'}</p>
        ) : (
          <>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-ink">{task.task_name}</h3>
                {task.project_name && <p className="text-sm text-ink-muted">{task.project_name}</p>}
              </div>
              <TaskStatusBadge status={task.status} />
            </div>

            {task.task_details && <p className="whitespace-pre-wrap text-sm text-ink-muted">{task.task_details}</p>}

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              <Field label="Priority" value={TASK_PRIORITY_LABELS[task.priority]} />
              <Field label="Due" value={task.due_date ? `${task.due_date}${task.due_time ? ` ${task.due_time.slice(0, 5)}` : ''}` : '—'} />
              <Field label="Allotted" value={formatHours(task.allotted_time)} />
              <Field label="Taken" value={formatHours(task.total_time_taken)} />
              <Field label="Remaining" value={formatHours(task.remaining_or_over_time)} />
              <Field label="Assigned by" value={task.assigned_by_name ?? '—'} />
            </div>

            {(task.status === 'REWORK_NEEDED' || task.quality_of_task) && task.admin_remarks && (
              <div className="rounded-lg border border-rose-100 bg-rose-50 p-3">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-rose-700">Manager feedback</p>
                <p className="text-sm text-rose-700">{task.admin_remarks}</p>
              </div>
            )}

            <TaskAttachments taskId={task.id} />

            <TaskActivityTimeline taskId={task.id} />

            {submitting && (
              <div className="space-y-3 rounded-lg border border-line p-3">
                <p className="text-sm font-medium text-ink">Submit for review</p>
                <div>
                  <label className={LABEL} htmlFor="sheet">Work link (optional)</label>
                  <input id="sheet" className={INPUT} placeholder="https://…" value={link} onChange={(e) => setLink(e.target.value)} />
                </div>
                <div>
                  <label className={LABEL} htmlFor="rem">Remarks (optional)</label>
                  <textarea id="rem" rows={2} className={INPUT} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
                </div>
              </div>
            )}
            {actionError && <p className="text-sm text-rose-600">{actionError}</p>}
          </>
        )}
      </div>

      {task && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-6 py-4">
          {submitting ? (
            <>
              <Button variant="secondary" onClick={() => { setSubmitting(false); setActionError(null) }} disabled={busy}>Back</Button>
              <Button variant="primary" disabled={busy}
                onClick={() => void run(() => taskService.submit(task.id, { task_sheet_link: link, employee_remarks: remarks }))}>
                {busy ? 'Submitting…' : 'Confirm submit'}
              </Button>
            </>
          ) : (
            <>
              {(task.status === 'NOT_STARTED' || task.status === 'REWORK_NEEDED') && (
                <Button variant="primary" disabled={busy} onClick={() => void run(() => taskService.start(task.id))}>Start</Button>
              )}
              {task.status === 'PAUSED' && (
                <Button variant="primary" disabled={busy} onClick={() => void run(() => taskService.resume(task.id))}>Resume</Button>
              )}
              {task.status === 'IN_PROGRESS' && (
                <Button variant="secondary" disabled={busy} onClick={() => void run(() => taskService.pause(task.id, {}))}>Pause</Button>
              )}
              {task.status === 'IN_PROGRESS' && (
                <Button variant="primary" className="bg-emerald-600 hover:bg-emerald-700" disabled={busy}
                  onClick={() => { setLink(task.task_sheet_link); setRemarks(task.employee_remarks); setSubmitting(true) }}>
                  Submit
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </Modal>
  )
}
