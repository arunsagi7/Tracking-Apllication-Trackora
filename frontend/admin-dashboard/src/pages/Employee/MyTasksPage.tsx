import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Pause, Play, Timer } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { PageHeader } from '@/components/common/PageHeader'
import { EmployeeTaskModal } from '@/components/tasks/EmployeeTaskModal'
import { TaskWorkspace } from '@/components/tasks/TaskWorkspace'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { toUserMessage } from '@/utils/apiError'
import { formatHours } from '@/utils/task'
import { loadAllTasks } from '@/utils/taskWorkspace'
import type { Task } from '@/types/task'

export default function MyTasksPage() {
  const [params] = useSearchParams()
  const list = useRemote('my-tasks-workspace', () =>
    loadAllTasks((page) => taskService.listMine({ page, page_size: 100 })),
  )
  const active = useRemote('my-active', () => taskService.activeSession())
  const stats = useRemote('my-report', () => taskService.reportMine())
  // A shared link or notification (?task=<id>) opens that task straight away.
  const [openId, setOpenId] = useState<string | null>(() => params.get('task'))
  const [rowBusy, setRowBusy] = useState<string | null>(null)
  const [rowError, setRowError] = useState<string | null>(null)

  const refresh = () => { list.reload(); active.reload(); stats.reload() }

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

  const running = active.data

  const rowActions = (t: Task) => {
    const b = rowBusy === t.id
    if (t.status === 'NOT_STARTED' || t.status === 'REWORK_NEEDED') {
      return (
        <Button variant="primary" disabled={b} onClick={() => void act(t.id, () => taskService.start(t.id))}>
          <Play size={14} aria-hidden /> Start
        </Button>
      )
    }
    if (t.status === 'PAUSED') {
      return (
        <Button variant="primary" disabled={b} onClick={() => void act(t.id, () => taskService.resume(t.id))}>
          <Play size={14} aria-hidden /> Resume
        </Button>
      )
    }
    if (t.status === 'IN_PROGRESS') {
      return (
        <Button variant="secondary" disabled={b} onClick={() => void act(t.id, () => taskService.pause(t.id, {}))}>
          <Pause size={14} aria-hidden /> Pause
        </Button>
      )
    }
    return null
  }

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

      {rowError && <p role="alert" className="text-sm text-rose-600">{rowError}</p>}

      <TaskWorkspace
        role="employee"
        tasks={list.data ?? []}
        loading={list.loading}
        error={list.error}
        onReload={refresh}
        onOpen={setOpenId}
        rowActions={rowActions}
      />

      {openId && <EmployeeTaskModal taskId={openId} onClose={() => setOpenId(null)} onChanged={refresh} />}
    </>
  )
}
