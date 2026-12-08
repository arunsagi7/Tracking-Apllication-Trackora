import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { PageHeader } from '@/components/common/PageHeader'
import { TaskDetailModal } from '@/components/tasks/TaskDetailModal'
import { TaskFormModal } from '@/components/tasks/TaskFormModal'
import { TaskReportPanel } from '@/components/tasks/TaskReportPanel'
import { TaskWorkspace } from '@/components/tasks/TaskWorkspace'
import { useRemote } from '@/hooks/useRemote'
import { employeeService } from '@/services/employeeService'
import { taskService } from '@/services/taskService'
import { loadAllTasks } from '@/utils/taskWorkspace'
import type { Task } from '@/types/task'

export default function TasksPage() {
  const [params] = useSearchParams()
  const list = useRemote('tasks-workspace', () =>
    loadAllTasks((page) => taskService.listForReview({ page, page_size: 100 })),
  )
  const employees = useRemote('task-assignees', () => employeeService.list({ page: 1, page_size: 100 }))
  const [creating, setCreating] = useState<{ project_name?: string } | null>(null)
  const [view, setView] = useState<'list' | 'reports'>('list')
  const [editing, setEditing] = useState<Task | null>(null)
  // A shared link (?task=<id>) opens that task straight away.
  const [detailId, setDetailId] = useState<string | null>(() => params.get('task'))

  const refresh = () => list.reload()

  return (
    <>
      <PageHeader
        title="Tasks"
        description="Assign work, track progress and review submissions."
        actions={
          <>
            <Button variant="secondary" onClick={() => setView((v) => (v === 'list' ? 'reports' : 'list'))}>
              {view === 'list' ? 'Reports' : 'Task workspace'}
            </Button>
            <Button variant="primary" onClick={() => setCreating({})}>
              <Plus size={16} aria-hidden /> New task
            </Button>
          </>
        }
      />

      {view === 'reports' ? (
        <TaskReportPanel />
      ) : (
        <TaskWorkspace
          role="manager"
          tasks={list.data ?? []}
          loading={list.loading}
          error={list.error}
          onReload={refresh}
          onOpen={setDetailId}
          employees={employees.data?.items ?? []}
          onNewTask={(defaults) => setCreating(defaults ?? {})}
        />
      )}

      {creating && (
        <TaskFormModal defaults={creating} onClose={() => setCreating(null)} onSaved={() => { setCreating(null); refresh() }} />
      )}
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
