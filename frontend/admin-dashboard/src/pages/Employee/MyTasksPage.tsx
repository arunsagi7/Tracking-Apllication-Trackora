import { useState } from 'react'
import { ClipboardList, Pause, Play, Timer } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { PageHeader } from '@/components/common/PageHeader'
import { EmployeeTaskModal } from '@/components/tasks/EmployeeTaskModal'
import { TaskStatusBadge } from '@/components/tasks/TaskStatusBadge'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { toUserMessage } from '@/utils/apiError'
import { cn } from '@/utils/cn'
import {
  formatHours,
  taskCodeLabel,
  TASK_PRIORITY_BADGE,
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  TASK_STATUS_ORDER,
} from '@/utils/task'
import type { TaskStatus } from '@/types/task'

export default function MyTasksPage() {
  const [status, setStatus] = useState<TaskStatus | 'ALL'>('ALL')
  const list = useRemote(`my-tasks-${status}`, () =>
    taskService.listMine({ page: 1, page_size: 100, status: status === 'ALL' ? undefined : status }),
  )
  const active = useRemote('my-active', () => taskService.activeSession())
  const stats = useRemote('my-report', () => taskService.reportMine())
  const [openId, setOpenId] = useState<string | null>(null)
  const [rowBusy, setRowBusy] = useState<string | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)

  const refresh = () => { list.reload(); active.reload() }

  const act = async (id: string, fn: () => Promise<unknown>) => {
    setRowBusy(id)
    setRowError(null)
    try {
      await fn()
      refresh()
    } catch (e) {
      setRowError(toUserMessage(e))
    } finally {
      setRowBusy(null)
    }
  }

  const items = list.data?.items ?? []
  const running = active.data

  return (
    <>
      <PageHeader title="My Tasks" description="Your assigned work — start the timer, submit, and track progress." />

      {stats.data && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {[
            { label: 'My tasks', value: String(stats.data.summary.total_tasks) },
            { label: 'Completed', value: String(stats.data.summary.completed) },
            { label: 'Completion', value: `${stats.data.summary.completion_rate}%` },
            { label: 'Hours', value: formatHours(stats.data.summary.total_hours) },
            { label: 'Avg rating', value: stats.data.summary.avg_rating != null ? `${stats.data.summary.avg_rating}/5` : '—' },
          ].map((k) => (
            <Card key={k.label} className="px-4 py-3">
              <p className="text-xs text-ink-faint">{k.label}</p>
              <p className="mt-1 text-xl font-semibold text-ink">{k.value}</p>
            </Card>
          ))}
        </div>
      )}

      {running?.active && running.task_id && (
        <Card className="flex items-center justify-between gap-3 border-brand-100 bg-brand-50 px-5 py-3">
          <div className="flex items-center gap-2 text-sm text-brand-700">
            <Timer size={16} aria-hidden />
            <span className="font-medium">Timer running</span> · {running.task_code} — {running.task_name}
          </div>
          <Button
            variant="secondary"
            disabled={rowBusy === running.task_id}
            onClick={() => void act(running.task_id!, () => taskService.pause(running.task_id!, {}))}
          >
            <Pause size={15} aria-hidden /> Pause
          </Button>
        </Card>
      )}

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

      {rowError && <p className="text-sm text-rose-600">{rowError}</p>}

      <Card>
        {list.loading && !list.data ? (
          <p className="px-6 py-10 text-center text-sm text-ink-muted">Loading…</p>
        ) : list.error ? (
          <p className="px-6 py-10 text-center text-sm text-rose-600">{list.error}</p>
        ) : items.length === 0 ? (
          <EmptyState icon={ClipboardList} title="No tasks" description="Tasks assigned to you will appear here." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-faint">
                  <th className="px-6 py-3 font-medium">Code</th>
                  <th className="px-6 py-3 font-medium">Task</th>
                  <th className="px-6 py-3 font-medium">Priority</th>
                  <th className="px-6 py-3 font-medium">Status</th>
                  <th className="px-6 py-3 font-medium">Time</th>
                  <th className="px-6 py-3" />
                </tr>
              </thead>
              <tbody>
                {items.map((t) => {
                  const b = rowBusy === t.id
                  return (
                    <tr key={t.id} className="border-b border-line/70 last:border-0">
                      <td className="px-6 py-3 font-mono text-xs text-ink-muted">{taskCodeLabel(t)}</td>
                      <td className="px-6 py-3">
                        <p className="text-ink">{t.task_name}</p>
                        {t.project_name && <p className="text-xs text-ink-faint">{t.project_name}</p>}
                      </td>
                      <td className="px-6 py-3">
                        <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', TASK_PRIORITY_BADGE[t.priority])}>
                          {TASK_PRIORITY_LABELS[t.priority]}
                        </span>
                      </td>
                      <td className="px-6 py-3"><TaskStatusBadge status={t.status} /></td>
                      <td className="px-6 py-3 text-ink-muted">
                        {formatHours(t.total_time_taken)}{t.allotted_time != null ? ` / ${formatHours(t.allotted_time)}` : ''}
                      </td>
                      <td className="px-6 py-3">
                        <div className="flex justify-end gap-2">
                          {(t.status === 'NOT_STARTED' || t.status === 'REWORK_NEEDED') && (
                            <Button variant="primary" disabled={b} onClick={() => void act(t.id, () => taskService.start(t.id))}>
                              <Play size={14} aria-hidden /> Start
                            </Button>
                          )}
                          {t.status === 'PAUSED' && (
                            <Button variant="primary" disabled={b} onClick={() => void act(t.id, () => taskService.resume(t.id))}>
                              <Play size={14} aria-hidden /> Resume
                            </Button>
                          )}
                          {t.status === 'IN_PROGRESS' && (
                            <Button variant="secondary" disabled={b} onClick={() => void act(t.id, () => taskService.pause(t.id, {}))}>
                              <Pause size={14} aria-hidden /> Pause
                            </Button>
                          )}
                          <Button variant="secondary" onClick={() => setOpenId(t.id)}>Open</Button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {openId && <EmployeeTaskModal taskId={openId} onClose={() => setOpenId(null)} onChanged={refresh} />}
    </>
  )
}
