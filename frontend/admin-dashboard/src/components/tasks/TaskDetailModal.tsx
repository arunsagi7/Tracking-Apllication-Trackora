import { useState } from 'react'
import { Button } from '@/components/common/Button'
import { Modal } from '@/components/common/Modal'
import { TaskActivityTimeline } from '@/components/tasks/TaskActivityTimeline'
import { TaskAttachments } from '@/components/tasks/TaskAttachments'
import { TaskComments } from '@/components/tasks/TaskComments'
import { TaskSessions } from '@/components/tasks/TaskSessions'
import { TaskStatusBadge } from '@/components/tasks/TaskStatusBadge'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { toUserMessage } from '@/utils/apiError'
import { formatHours, taskCodeLabel, TASK_PRIORITY_LABELS } from '@/utils/task'
import type { Task, TaskQuality } from '@/types/task'

const QUALITIES: TaskQuality[] = ['EXCELLENT', 'GOOD', 'NEEDS_IMPROVEMENT', 'REWORK_NEEDED', 'REJECTED']
const INPUT =
  'w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100'
const LABEL = 'mb-1 block text-xs font-medium text-ink-muted'
const CLOSED = ['COMPLETED', 'CANCELLED']

interface Props {
  taskId: string
  onClose: () => void
  onChanged: () => void
  onEdit: (task: Task) => void
}

type Action = null | 'approve' | 'rework' | 'cancel'

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-ink-faint">{label}</p>
      <p className="text-sm text-ink">{value || '—'}</p>
    </div>
  )
}

export function TaskDetailModal({ taskId, onClose, onChanged, onEdit }: Props) {
  const { data: task, loading, error, reload } = useRemote(`task-${taskId}`, () => taskService.get(taskId))
  const [action, setAction] = useState<Action>(null)
  const [quality, setQuality] = useState<TaskQuality>('GOOD')
  const [rating, setRating] = useState('')
  const [remarks, setRemarks] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const run = async (fn: () => Promise<Task>) => {
    setBusy(true)
    setActionError(null)
    try {
      await fn()
      setAction(null)
      setRemarks('')
      setRating('')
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
              <Field label="Assignee" value={`${task.assignee_name} (${task.assignee_code})`} />
              <Field label="Department" value={task.department_name ?? '—'} />
              <Field label="Priority" value={TASK_PRIORITY_LABELS[task.priority]} />
              <Field label="Due" value={task.due_date ? `${task.due_date}${task.due_time ? ` ${task.due_time.slice(0, 5)}` : ''}` : '—'} />
              <Field label="Allotted" value={formatHours(task.allotted_time)} />
              <Field label="Taken" value={formatHours(task.total_time_taken)} />
              <Field label="Remaining" value={formatHours(task.remaining_or_over_time)} />
              <Field label="Assigned by" value={task.assigned_by_name ?? '—'} />
              <Field label="Rework count" value={String(task.rework_count)} />
            </div>

            {(task.task_sheet_link || task.employee_remarks || task.submitted_date) && (
              <div className="rounded-lg bg-slate-50 p-3">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-faint">Submission</p>
                {task.task_sheet_link && (
                  <a href={task.task_sheet_link} target="_blank" rel="noreferrer" className="break-all text-sm text-brand-700 underline">
                    {task.task_sheet_link}
                  </a>
                )}
                {task.employee_remarks && <p className="mt-1 text-sm text-ink-muted">{task.employee_remarks}</p>}
              </div>
            )}

            {(task.quality_of_task || task.admin_remarks) && (
              <div className="rounded-lg bg-slate-50 p-3">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-faint">Review</p>
                {task.quality_of_task && <p className="text-sm text-ink">Quality: {task.quality_of_task}{task.rating ? ` · ${task.rating}/5` : ''}</p>}
                {task.admin_remarks && <p className="mt-1 text-sm text-ink-muted">{task.admin_remarks}</p>}
              </div>
            )}

            <TaskAttachments taskId={task.id} />

            <TaskSessions taskId={task.id} />

            <TaskComments taskId={task.id} />

            <TaskActivityTimeline taskId={task.id} />

            {/* ---- action panels ---- */}
            {action === 'approve' && (
              <div className="space-y-3 rounded-lg border border-line p-3">
                <p className="text-sm font-medium text-ink">Approve task</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className={LABEL} htmlFor="q">Quality</label>
                    <select id="q" className={INPUT} value={quality} onChange={(e) => setQuality(e.target.value as TaskQuality)}>
                      {QUALITIES.map((q) => <option key={q} value={q}>{q.replace(/_/g, ' ').toLowerCase()}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className={LABEL} htmlFor="r">Rating (1–5, optional)</label>
                    <input id="r" type="number" min="1" max="5" className={INPUT} value={rating} onChange={(e) => setRating(e.target.value)} />
                  </div>
                </div>
                <textarea className={INPUT} rows={2} placeholder="Remarks (optional)" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
              </div>
            )}
            {action === 'rework' && (
              <div className="space-y-2 rounded-lg border border-line p-3">
                <p className="text-sm font-medium text-ink">Request rework</p>
                <textarea className={INPUT} rows={2} placeholder="What needs fixing?" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
              </div>
            )}
            {action === 'cancel' && (
              <div className="space-y-2 rounded-lg border border-line p-3">
                <p className="text-sm font-medium text-ink">Cancel task</p>
                <textarea className={INPUT} rows={2} placeholder="Reason (optional)" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
              </div>
            )}
            {actionError && <p className="text-sm text-rose-600">{actionError}</p>}
          </>
        )}
      </div>

      {task && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-6 py-4">
          {action ? (
            <>
              <Button variant="secondary" onClick={() => { setAction(null); setActionError(null) }} disabled={busy}>Back</Button>
              {action === 'approve' && (
                <Button variant="primary" className="bg-emerald-600 hover:bg-emerald-700" disabled={busy}
                  onClick={() => void run(() => taskService.approve(task.id, { quality_of_task: quality, rating: rating ? Number(rating) : null, admin_remarks: remarks }))}>
                  {busy ? 'Saving…' : 'Confirm approve'}
                </Button>
              )}
              {action === 'rework' && (
                <Button variant="primary" className="bg-rose-600 hover:bg-rose-700" disabled={busy}
                  onClick={() => void run(() => taskService.rework(task.id, { admin_remarks: remarks }))}>
                  {busy ? 'Saving…' : 'Confirm rework'}
                </Button>
              )}
              {action === 'cancel' && (
                <Button variant="primary" className="bg-rose-600 hover:bg-rose-700" disabled={busy}
                  onClick={() => void run(() => taskService.cancel(task.id, { cancel_reason: remarks }))}>
                  {busy ? 'Saving…' : 'Confirm cancel'}
                </Button>
              )}
            </>
          ) : (
            <>
              {!CLOSED.includes(task.status) && (
                <Button variant="secondary" onClick={() => onEdit(task)} disabled={busy}>Edit</Button>
              )}
              {(task.status === 'SUBMITTED' || task.status === 'RESUBMITTED') && (
                <>
                  <Button variant="secondary" className="text-rose-600" onClick={() => setAction('rework')} disabled={busy}>Request rework</Button>
                  <Button variant="primary" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => setAction('approve')} disabled={busy}>Approve</Button>
                </>
              )}
              {!CLOSED.includes(task.status) && task.status !== 'ON_HOLD' && (
                <Button variant="secondary" disabled={busy} onClick={() => void run(() => taskService.hold(task.id))}>Hold</Button>
              )}
              {task.status === 'ON_HOLD' && (
                <Button variant="secondary" disabled={busy} onClick={() => void run(() => taskService.releaseHold(task.id))}>Release hold</Button>
              )}
              {!CLOSED.includes(task.status) && (
                <Button variant="secondary" className="text-rose-600" onClick={() => setAction('cancel')} disabled={busy}>Cancel task</Button>
              )}
            </>
          )}
        </div>
      )}
    </Modal>
  )
}
