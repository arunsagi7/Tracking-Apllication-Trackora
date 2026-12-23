import { useState } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { ChevronRight, ClipboardList, Plus, Square, UsersRound } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { PageHeader } from '@/components/common/PageHeader'
import { TaskDetailModal } from '@/components/tasks/TaskDetailModal'
import { TaskFormModal } from '@/components/tasks/TaskFormModal'
import { TaskToast } from '@/components/tasks/TaskToast'
import { TaskReportPanel } from '@/components/tasks/TaskReportPanel'
import { TaskWorkspace } from '@/components/tasks/TaskWorkspace'
import { useRemote } from '@/hooks/useRemote'
import { employeeService } from '@/services/employeeService'
import { taskService } from '@/services/taskService'
import { useAuthStore } from '@/stores/authStore'
import { loadAllTasks } from '@/utils/taskWorkspace'
import type { Task } from '@/types/task'

async function loadAllEmployees() {
  const firstPage = await employeeService.list({ page: 1, page_size: 100 })
  const employees = [...firstPage.items]
  for (let page = 2; page <= firstPage.pages; page += 1) {
    employees.push(...(await employeeService.list({ page, page_size: 100 })).items)
  }
  return employees
}

export default function TasksPage({ teamMode = false }: { teamMode?: boolean }) {
  const [params, setParams] = useSearchParams()
  const mode = params.get('mode') === 'recurring' ? 'recurring' : 'normal'
  const taskTab = params.get('tab') ?? 'list'
  const backlogOnly = taskTab === 'backlog' && mode === 'normal'
  const user = useAuthStore((s) => s.user)
  const list = useRemote(`${teamMode ? 'team-tasks-workspace' : 'tasks-workspace'}-${mode}-${backlogOnly ? 'backlog' : 'all'}`, () =>
    loadAllTasks((page) => teamMode
      ? taskService.listTeamTasks({ page, page_size: 100, mode, unassigned: backlogOnly || undefined })
      : taskService.listForReview({ page, page_size: 100, mode, unassigned: backlogOnly || undefined })),
  )
  const employees = useRemote('task-assignees', loadAllEmployees)
  const recurringRules = useRemote('recurring-task-definitions', () => taskService.listRecurring(), mode === 'recurring')
  const [creating, setCreating] = useState<{ project_name?: string; department_id?: string | null } | null>(null)
  const [view, setView] = useState<'list' | 'reports'>('list')
  const [editing, setEditing] = useState<Task | null>(null)
  // A shared link (?task=<id>) opens that task straight away.
  const [detailId, setDetailId] = useState<string | null>(() => params.get('task'))
  const [taskToast, setTaskToast] = useState<string | null>(null)

  const refresh = () => list.reload()
  const stopSchedule = async (id: string) => { await taskService.stopRecurring(id); recurringRules.reload(); list.reload() }

  if (teamMode && user?.role !== 'TEAM_LEAD') return <Navigate to="/tasks" replace />

  return (
    <>
      {teamMode ? (
        <div className="space-y-3 border-b border-line pb-4">
          <div className="flex items-center gap-2 text-sm text-ink-muted">
            <span>My Workspace</span><ChevronRight size={14} aria-hidden />
            <span>Team Tasks</span><ChevronRight size={14} aria-hidden />
            <span className={`rounded-md px-2 py-1 text-xs font-semibold ${mode === 'normal' ? 'bg-blue-50 text-blue-700' : 'bg-green-50 text-green-700'}`}>
              {mode === 'normal' ? 'Normal Mode' : 'Recurring Mode'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#D14E9A] text-white shadow-sm"><ClipboardList size={20} aria-hidden /></span>
            <h1 className="text-2xl font-bold tracking-tight text-ink">{mode === 'normal' ? 'Normal Tasks' : 'Recurring Tasks'}</h1>
            <div className="inline-flex rounded-lg bg-slate-100 p-1">
              {(['normal', 'recurring'] as const).map((next) => <button key={next} type="button" aria-pressed={mode === next}
                className={`rounded-md px-3 py-1.5 text-sm font-semibold transition-colors ${mode === next ? 'bg-[#D14E9A] text-white shadow-sm' : 'text-ink-muted hover:text-ink'}`}
                onClick={() => { const nextParams = new URLSearchParams(params); nextParams.set('mode', next); nextParams.set('tab', teamMode ? 'summary' : 'list'); nextParams.delete('task'); setParams(nextParams, { replace: true }); }}>
                {next === 'normal' ? 'Normal Tasks' : 'Recurring Tasks'}
              </button>)}
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-3 py-2 text-sm font-semibold text-violet-900"><UsersRound size={15} aria-hidden /> {new Set(list.data?.flatMap((task) => task.assigned_to_employee_id ? [task.assigned_to_employee_id] : []) ?? []).size}</span>
            <div className="ml-auto flex items-center gap-2">
              <Button variant="secondary" onClick={() => setView((v) => (v === 'list' ? 'reports' : 'list'))}>{view === 'list' ? 'Reports' : 'Task workspace'}</Button>
              <Button variant="primary" onClick={() => setCreating({})}><Plus size={16} aria-hidden /> {mode === 'recurring' ? 'New recurring task' : 'New task'}</Button>
            </div>
          </div>
        </div>
      ) : (
        <PageHeader
          title="Tasks"
          description="Assign work, track progress and review submissions."
          actions={
            <>
              <Button variant="secondary" onClick={() => setView((v) => (v === 'list' ? 'reports' : 'list'))}>
                {view === 'list' ? 'Reports' : 'Task workspace'}
              </Button>
              <div className="inline-flex rounded-lg border border-line p-1">
                {(['normal', 'recurring'] as const).map((next) => <button key={next} type="button" aria-pressed={mode === next}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium ${mode === next ? 'bg-[#D14E9A] text-white' : 'text-ink-muted hover:text-ink'}`}
                  onClick={() => { const nextParams = new URLSearchParams(params); nextParams.set('mode', next); nextParams.set('tab', next === 'recurring' ? 'list' : 'trello'); nextParams.delete('task'); setParams(nextParams, { replace: true }); }}>
                  {next === 'normal' ? 'Normal Tasks' : 'Recurring Tasks'}
                </button>)}
              </div>
              <Button variant="primary" onClick={() => setCreating({})}>
                <Plus size={16} aria-hidden /> {mode === 'recurring' ? 'New recurring task' : 'New task'}
              </Button>
            </>
          }
        />
      )}

      {view === 'reports' ? (
        <TaskReportPanel />
      ) : (
        <>
        {mode === 'recurring' && <section className="mb-4 rounded-xl border border-line bg-white p-4">
          <h2 className="mb-3 text-base font-semibold text-ink">Recurring schedules</h2>
          {recurringRules.loading ? <p className="text-sm text-ink-muted">Loading schedules…</p> : recurringRules.error ? <p role="alert" className="text-sm text-rose-600">{recurringRules.error}</p> : !recurringRules.data?.length ? <p className="text-sm text-ink-muted">No recurring schedules yet.</p> : <div className="divide-y divide-line">
            {recurringRules.data.map((rule) => <div key={rule.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
              <div><p className="font-medium text-ink">{rule.task_name}</p><p className="text-xs text-ink-muted">{rule.project_name || 'No project'} · {rule.assigned_to_employee_id ? employees.data?.find((e) => e.id === rule.assigned_to_employee_id)?.first_name ?? 'Employee' : 'Unassigned (Backlog)'} · {rule.weekdays.map((d) => ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][d]).join(', ')} · from {rule.start_date}{rule.end_date ? ` to ${rule.end_date}` : ' · no end date'}</p></div>
              {rule.is_active ? <Button variant="secondary" onClick={() => void stopSchedule(rule.id)}><Square size={14} aria-hidden /> Stop</Button> : <span className="text-xs text-ink-muted">Stopped</span>}
            </div>)}
          </div>}
        </section>}
        <TaskWorkspace
          role={teamMode ? 'teamLead' : 'manager'}
          recurring={mode === 'recurring'}
          tasks={list.data ?? []}
          loading={list.loading}
          error={list.error}
          onReload={refresh}
          onOpen={setDetailId}
          employees={employees.data ?? []}
          onNewTask={(defaults) => setCreating(defaults ?? {})}
        />
        </>
      )}

      {creating && (
        <TaskFormModal defaults={creating} recurring={mode === 'recurring'} onClose={() => setCreating(null)} onSaved={() => { setCreating(null); refresh(); setTaskToast(mode === 'recurring' ? 'Recurring task created successfully' : 'Task created successfully') }} />
      )}
      {editing && <TaskFormModal task={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); setTaskToast('Task updated successfully') }} />}
      {detailId && (
        <TaskDetailModal
          taskId={detailId}
          onClose={() => setDetailId(null)}
          onChanged={refresh}
          onEdit={(t) => { setDetailId(null); setEditing(t) }}
        />
      )}
      <TaskToast message={taskToast} onClose={() => setTaskToast(null)} />
    </>
  )
}
