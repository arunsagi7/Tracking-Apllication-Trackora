import { useState } from 'react'
import { ClipboardList, Plus } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { PageHeader } from '@/components/common/PageHeader'
import { TaskDetailModal } from '@/components/tasks/TaskDetailModal'
import { TaskFormModal } from '@/components/tasks/TaskFormModal'
import { TaskReportPanel } from '@/components/tasks/TaskReportPanel'
import { TaskStatusBadge } from '@/components/tasks/TaskStatusBadge'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { cn } from '@/utils/cn'
import {
  formatHours,
  taskCodeLabel,
  TASK_PRIORITY_BADGE,
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  TASK_STATUS_ORDER,
} from '@/utils/task'
import type { Task, TaskStatus } from '@/types/task'

export default function TasksPage() {
  const [status, setStatus] = useState<TaskStatus | 'ALL'>('ALL')
  const list = useRemote(`tasks-${status}`, () =>
    taskService.listForReview({ page: 1, page_size: 100, status: status === 'ALL' ? undefined : status }),
  )
  const [creating, setCreating] = useState(false)
  const [view, setView] = useState<'list' | 'reports'>('list')
  const [editing, setEditing] = useState<Task | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)

  const items = list.data?.items ?? []
  const refresh = () => list.reload()

  return (
    <>
      <PageHeader
        title="Tasks"
        description="Assign work, track progress and review submissions."
        actions={
          <>
            <Button variant="secondary" onClick={() => setView((v) => (v === 'list' ? 'reports' : 'list'))}>
              {view === 'list' ? 'Reports' : 'Task list'}
            </Button>
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus size={16} aria-hidden /> New task
            </Button>
          </>
        }
      />

      {view === 'reports' ? (
        <TaskReportPanel />
      ) : (
        <>
      <div className="flex items-center gap-2">
        <select
          className="rounded-lg border border-line bg-white px-3 py-1.5 text-sm text-ink outline-none focus:border-brand-400"
          value={status}
          onChange={(e) => setStatus(e.target.value as TaskStatus | 'ALL')}
        >
          <option value="ALL">All statuses</option>
          {TASK_STATUS_ORDER.map((s) => (
            <option key={s} value={s}>{TASK_STATUS_LABELS[s]}</option>
          ))}
        </select>
      </div>

      <Card>
        {list.loading && !list.data ? (
          <p className="px-6 py-10 text-center text-sm text-ink-muted">Loading…</p>
        ) : list.error ? (
          <p className="px-6 py-10 text-center text-sm text-rose-600">{list.error}</p>
        ) : items.length === 0 ? (
          <EmptyState icon={ClipboardList} title="No tasks" description="Create a task to assign work to your team." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-faint">
                  <th className="px-6 py-3 font-medium">Code</th>
                  <th className="px-6 py-3 font-medium">Task</th>
                  <th className="px-6 py-3 font-medium">Assignee</th>
                  <th className="px-6 py-3 font-medium">Priority</th>
                  <th className="px-6 py-3 font-medium">Status</th>
                  <th className="px-6 py-3 font-medium">Time</th>
                  <th className="px-6 py-3" />
                </tr>
              </thead>
              <tbody>
                {items.map((t) => (
                  <tr key={t.id} className="border-b border-line/70 last:border-0">
                    <td className="px-6 py-3 font-mono text-xs text-ink-muted">{taskCodeLabel(t)}</td>
                    <td className="px-6 py-3">
                      <p className="text-ink">{t.task_name}</p>
                      {t.project_name && <p className="text-xs text-ink-faint">{t.project_name}</p>}
                    </td>
                    <td className="px-6 py-3 text-ink-muted">{t.assignee_name}</td>
                    <td className="px-6 py-3">
                      <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', TASK_PRIORITY_BADGE[t.priority])}>
                        {TASK_PRIORITY_LABELS[t.priority]}
                      </span>
                    </td>
                    <td className="px-6 py-3"><TaskStatusBadge status={t.status} /></td>
                    <td className="px-6 py-3 text-ink-muted">
                      {formatHours(t.total_time_taken)}{t.allotted_time != null ? ` / ${formatHours(t.allotted_time)}` : ''}
                    </td>
                    <td className="px-6 py-3 text-right">
                      <Button variant="secondary" onClick={() => setDetailId(t.id)}>Open</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
        </>
      )}

      {creating && <TaskFormModal onClose={() => setCreating(false)} onSaved={() => { setCreating(false); refresh() }} />}
      {editing && <TaskFormModal task={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh() }} />}
      {detailId && (
        <TaskDetailModal
          taskId={detailId}
          onClose={() => setDetailId(null)}
          onChanged={refresh}
          onEdit={(t) => { setDetailId(null); setEditing(t) }}
        />
      )}
    </>
  )
}
