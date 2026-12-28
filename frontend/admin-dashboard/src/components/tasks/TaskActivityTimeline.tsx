import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import type { TaskActivityAction } from '@/types/task'

const LABELS: Record<TaskActivityAction, string> = {
  CREATED: 'Created',
  ASSIGNED: 'Assigned',
  EDITED: 'Edited',
  STARTED: 'Started',
  PAUSED: 'Paused',
  RESUMED: 'Resumed',
  SUBMITTED: 'Submitted',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  REWORK_REQUESTED: 'Rework requested',
  HOLD: 'Put on hold',
  RELEASED_HOLD: 'Hold released',
  CANCELLED: 'Cancelled',
  ATTACHMENT_ADDED: 'Attachment added',
  ATTACHMENT_REMOVED: 'Attachment removed',
  CORRECTION_REQUESTED: 'Correction requested',
  CORRECTION_DECIDED: 'Correction decided',
  COMMENT: 'Comment',
  REQUEST_SENT: 'Request sent',
  REQUEST_RESPONDED: 'Request response submitted',
  REQUEST_REWORK_REQUESTED: 'Rework requested for response',
  REQUEST_ACCEPTED: 'Request response accepted',
  REQUEST_CLOSED: 'Request closed',
  DEPARTMENT_REQUEST_APPROVED: 'Department request approved',
  DEPARTMENT_REQUEST_REJECTED: 'Department request rejected',
  DEPARTMENT_REQUEST_SENT: 'Department request sent',
}

export function TaskActivityTimeline({ taskId }: { taskId: string }) {
  const { data, loading, error } = useRemote(`task-activity-${taskId}`, () => taskService.activity(taskId))
  const items = data ?? []
  return (
    <div>
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-faint">Activity</p>
      {loading && !data ? (
        <p className="text-xs text-ink-muted">Loading…</p>
      ) : error ? (
        <p className="text-xs text-rose-600">{error}</p>
      ) : items.length === 0 ? (
        <p className="text-xs text-ink-faint">No activity yet.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((a) => (
            <li key={a.id} className="flex gap-2 text-xs">
              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-400" aria-hidden />
              <div>
                <p className="text-ink">
                  <span className="font-medium">{LABELS[a.action] ?? a.action}</span>
                  {a.note ? ` — ${a.note}` : ''}
                </p>
                <p className="text-ink-faint">
                  {a.actor_name ?? 'System'} · {new Date(a.created_at).toLocaleString()}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
