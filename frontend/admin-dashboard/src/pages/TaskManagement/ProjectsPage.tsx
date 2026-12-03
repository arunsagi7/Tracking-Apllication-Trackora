import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Building2, Columns3, FolderKanban, LayoutGrid, Rows3 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { PageHeader } from '@/components/common/PageHeader'
import { TaskDetailModal } from '@/components/tasks/TaskDetailModal'
import { TaskFormModal } from '@/components/tasks/TaskFormModal'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { cn } from '@/utils/cn'
import { formatHours, taskCodeLabel, TASK_PRIORITY_BADGE, TASK_PRIORITY_LABELS } from '@/utils/task'
import type { DepartmentOverview, ProjectOverview, Task } from '@/types/task'

type BucketKey = 'not_started' | 'in_progress' | 'in_review' | 'on_hold' | 'completed'

const BUCKETS: { key: BucketKey; label: string; cls: string }[] = [
  { key: 'not_started', label: 'Assigned', cls: 'bg-slate-100 text-slate-600' },
  { key: 'in_progress', label: 'In progress', cls: 'bg-blue-50 text-blue-700' },
  { key: 'in_review', label: 'In review', cls: 'bg-indigo-50 text-indigo-700' },
  { key: 'on_hold', label: 'On hold', cls: 'bg-amber-50 text-amber-700' },
  { key: 'completed', label: 'Completed', cls: 'bg-emerald-50 text-emerald-700' },
]

const projectLabel = (name: string) => (name.trim() === '' ? 'General Tasks' : name)
const boardHref = (dept: DepartmentOverview, projectName: string) =>
  `/tasks/projects/board?${new URLSearchParams({ dept: dept.department_id ?? 'none', deptName: dept.department_name, project: projectName }).toString()}`

function Stat({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: number }) {
  return (
    <Card className="flex items-center gap-3 p-4">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-700"><Icon size={18} aria-hidden /></div>
      <div>
        <p className="text-2xl font-semibold text-ink">{value}</p>
        <p className="text-xs text-ink-muted">{label}</p>
      </div>
    </Card>
  )
}

function Buckets({ item }: { item: DepartmentOverview | ProjectOverview }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {BUCKETS.filter((b) => item[b.key] > 0).map((b) => (
        <span key={b.key} className={`rounded-full px-2 py-0.5 text-xs font-medium ${b.cls}`}>{item[b.key]} {b.label}</span>
      ))}
    </div>
  )
}

function TrelloBoard({ dept, onOpenTask }: { dept: DepartmentOverview; onOpenTask: (id: string) => void }) {
  const tasks = useRemote(`deptboard-${dept.department_id ?? 'none'}`, () =>
    taskService.departmentTasks({ department_id: dept.department_id ?? undefined, page: 1, page_size: 100 }))
  const items = tasks.data?.items ?? []

  if (tasks.loading && !tasks.data) return <p className="px-5 py-8 text-center text-sm text-ink-muted">Loading…</p>
  if (tasks.error) return <p className="px-5 py-8 text-center text-sm text-rose-600">{tasks.error}</p>

  return (
    <div className="flex gap-3 overflow-x-auto px-4 py-4">
      {dept.projects.map((p) => {
        const cards = items.filter((t) => (t.project_name || '') === p.project_name)
        return (
          <div key={p.project_name} className="flex w-64 shrink-0 flex-col rounded-2xl border border-line bg-slate-50/60 p-3">
            <div className="mb-3 flex items-center justify-between px-1">
              <Link to={boardHref(dept, p.project_name)} className="truncate text-sm font-semibold text-ink hover:text-brand-700">{projectLabel(p.project_name)}</Link>
              <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-ink-muted">{p.task_count}</span>
            </div>
            <div className="space-y-2">
              {cards.map((t) => (
                <button key={t.id} type="button" onClick={() => onOpenTask(t.id)}
                  className="w-full rounded-xl border border-line bg-white p-3 text-left shadow-sm transition-shadow hover:shadow-card">
                  <p className="font-mono text-[11px] text-ink-faint">{taskCodeLabel(t)}</p>
                  <p className="mt-0.5 line-clamp-2 text-sm text-ink">{t.task_name}</p>
                  <div className="mt-2 flex items-center justify-between">
                    <span className="truncate text-xs text-ink-muted">{t.assignee_name}</span>
                    <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium', TASK_PRIORITY_BADGE[t.priority])}>{TASK_PRIORITY_LABELS[t.priority]}</span>
                  </div>
                </button>
              ))}
              {cards.length === 0 && <p className="px-1 py-2 text-xs text-ink-faint">No cards</p>}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function DepartmentCard({ dept, onOpenTask }: { dept: DepartmentOverview; onOpenTask: (id: string) => void }) {
  const [view, setView] = useState<'rows' | 'trello'>('rows')
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4">
        <div className="flex items-center gap-2">
          <Building2 size={18} className="text-ink-muted" aria-hidden />
          <h2 className="text-base font-semibold text-ink">{dept.department_name}</h2>
          <span className="text-xs text-ink-faint">{dept.project_count} project{dept.project_count === 1 ? '' : 's'} · {dept.task_count} task{dept.task_count === 1 ? '' : 's'}</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden text-xs text-ink-muted sm:inline">{formatHours(dept.total_hours)}{dept.allotted_hours > 0 ? ` / ${formatHours(dept.allotted_hours)} allotted` : ''}</span>
          <div className="flex items-center rounded-lg border border-line p-0.5">
            <button type="button" onClick={() => setView('rows')} title="Rows"
              className={cn('rounded-md p-1.5', view === 'rows' ? 'bg-brand-50 text-brand-700' : 'text-ink-muted hover:bg-slate-100')}><Rows3 size={15} /></button>
            <button type="button" onClick={() => setView('trello')} title="Trello (projects as columns)"
              className={cn('rounded-md p-1.5', view === 'trello' ? 'bg-brand-50 text-brand-700' : 'text-ink-muted hover:bg-slate-100')}><Columns3 size={15} /></button>
          </div>
        </div>
      </div>

      {view === 'rows' ? (
        <ul className="divide-y divide-line/70">
          {dept.projects.map((p) => (
            <li key={p.project_name}>
              <Link to={boardHref(dept, p.project_name)} className="flex flex-col gap-2 px-5 py-3 transition-colors hover:bg-slate-50 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-2">
                  <FolderKanban size={16} className="text-ink-faint" aria-hidden />
                  <span className="text-sm font-medium text-ink">{projectLabel(p.project_name)}</span>
                  <span className="text-xs text-ink-faint">({p.task_count})</span>
                </div>
                <Buckets item={p} />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <TrelloBoard dept={dept} onOpenTask={onOpenTask} />
      )}
    </Card>
  )
}

export default function ProjectsPage() {
  const overview = useRemote('task-overview', () => taskService.overview())
  const data = overview.data
  const [detailId, setDetailId] = useState<string | null>(null)
  const [editing, setEditing] = useState<Task | null>(null)
  const refresh = () => overview.reload()

  return (
    <>
      <PageHeader title="Projects" description="Work grouped by department and project across your organization." />

      {overview.loading && !data ? (
        <p className="px-6 py-10 text-center text-sm text-ink-muted">Loading…</p>
      ) : overview.error ? (
        <p className="px-6 py-10 text-center text-sm text-rose-600">{overview.error}</p>
      ) : !data || data.task_count === 0 ? (
        <Card><EmptyState icon={LayoutGrid} title="No projects yet" description="Assign tasks with a project name to see them grouped here by department." /></Card>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Stat icon={Building2} label="Departments" value={data.department_count} />
            <Stat icon={FolderKanban} label="Projects" value={data.project_count} />
            <Stat icon={LayoutGrid} label="Tasks" value={data.task_count} />
          </div>
          <div className="space-y-4">
            {data.departments.map((d) => (
              <DepartmentCard key={d.department_id ?? 'none'} dept={d} onOpenTask={setDetailId} />
            ))}
          </div>
        </>
      )}

      {detailId && (
        <TaskDetailModal taskId={detailId} onClose={() => setDetailId(null)} onChanged={refresh}
          onEdit={(t) => { setDetailId(null); setEditing(t) }} />
      )}
      {editing && <TaskFormModal task={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh() }} />}
    </>
  )
}
