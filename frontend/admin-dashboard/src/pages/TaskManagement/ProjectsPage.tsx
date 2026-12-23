import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Building2, Columns3, FolderKanban, LayoutGrid, Plus, Rows3, Trash2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Card } from '@/components/common/Card'
import { Button } from '@/components/common/Button'
import { EmptyState } from '@/components/common/EmptyState'
import { HrmsSpinner } from '@/components/taskManagement/HrmsSpinner'
import { PageHeader } from '@/components/common/PageHeader'
import { TaskDetailModal } from '@/components/tasks/TaskDetailModal'
import { TaskFormModal } from '@/components/tasks/TaskFormModal'
import { TaskToast } from '@/components/tasks/TaskToast'
import { Modal } from '@/components/common/Modal'
import { departmentService } from '@/services/employeeService'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { cn } from '@/utils/cn'
import { formatHours, taskCodeLabel, TASK_PRIORITY_BADGE, TASK_PRIORITY_LABELS } from '@/utils/task'
import type { DepartmentOverview, ProjectOverview, Task, TaskProject, TaskProjectMode } from '@/types/task'
import { useAuthStore } from '@/stores/authStore'
import { toUserMessage } from '@/utils/apiError'
import { canDeleteTaskProject } from '@/utils/taskProjects'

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

  if (tasks.loading) return <div className="flex justify-center py-12"><HrmsSpinner tip="Loading tasks..." /></div>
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
  const [taskToast, setTaskToast] = useState<string | null>(null)
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [createProjectOpen, setCreateProjectOpen] = useState(false)
  const [projectName, setProjectName] = useState('')
  const [projectDepartment, setProjectDepartment] = useState('')
  const [projectMode, setProjectMode] = useState<TaskProjectMode>('NORMAL')
  const [projectBusy, setProjectBusy] = useState(false)
  const [projectError, setProjectError] = useState<string | null>(null)
  const catalog = useRemote('task-project-catalog', () => taskService.listProjects())
  const departments = useRemote('task-project-departments', () => departmentService.listAll())
  const refresh = () => overview.reload()
  const currentUser = useAuthStore((state) => state.user)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const deleteProject = async (project: TaskProject) => {
    if (!window.confirm(`Delete this project?\n\nThis will delete “${project.project_name}” and all of its tasks. Projects with recorded work can't be deleted.`)) return
    setDeletingId(project.id)
    setCatalogError(null)
    try {
      await taskService.deleteProject(project.id)
      catalog.reload()
      refresh()
    } catch (err) {
      setCatalogError(toUserMessage(err))
    } finally {
      setDeletingId(null)
    }
  }
  const createProject = async () => {
    setProjectError(null)
    if (!projectName.trim()) { setProjectError('Enter a project name.'); return }
    setProjectBusy(true)
    try {
      await taskService.createProject({ project_name: projectName.trim(), department_id: projectDepartment || null, mode: projectMode })
      setProjectName(''); setProjectDepartment(''); setProjectMode('NORMAL')
      catalog.reload(); setCreateProjectOpen(false)
    } catch (err) { setProjectError(err instanceof Error ? err.message : 'Could not create project.') }
    finally { setProjectBusy(false) }
  }

  return (
    <>
      <PageHeader title="Projects" description="Work grouped by department and project across your organization."
        actions={<><Button variant="secondary" className="border-[#E9A8CF] text-[#B83681] hover:bg-[#FDF2F8]" onClick={() => { setCatalogOpen(true); catalog.reload() }}><FolderKanban size={15} /> Project catalog</Button><Button variant="primary" className="bg-[#D14E9A] hover:bg-[#B83681]" onClick={() => setCreateProjectOpen(true)}><Plus size={15} /> Create project</Button></>} />

      {catalogOpen && <Modal title="Task project catalog" description="Projects available to normal and recurring tasks." onClose={() => setCatalogOpen(false)}>
        <div className="max-h-[65vh] space-y-4 overflow-y-auto p-5">
          <div className="flex justify-end"><Button variant="primary" className="bg-[#D14E9A] hover:bg-[#B83681]" onClick={() => { setProjectName(''); setProjectDepartment(''); setProjectMode('NORMAL'); setCatalogOpen(false); setCreateProjectOpen(true) }}><Plus size={14} /> New project</Button></div>
          {catalogError && <p role="alert" className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">{catalogError}</p>}
          {catalog.loading ? <div className="flex justify-center py-10"><HrmsSpinner tip="Loading project catalog..." /></div> : catalog.error ? <p className="text-sm text-rose-600">{catalog.error}</p> : (catalog.data ?? []).length === 0 ? <EmptyState icon={FolderKanban} title="No catalog projects" description="Create a project to make it available in the task workspace." /> : <div className="overflow-x-auto rounded-xl border border-[#F3E8EE]"><table className="w-full min-w-[620px] text-sm"><thead className="bg-[#FFFBFE] text-left text-xs uppercase tracking-wide text-ink-faint"><tr>{['Project name', 'Department', 'Mode', 'Created', ''].map((h, i) => <th key={h || `col-${i}`} className="px-4 py-3 font-semibold">{h || <span className="sr-only">Actions</span>}</th>)}</tr></thead><tbody>{catalog.data?.map((project) => <tr key={project.id} className="border-t border-line/70"><td className="px-4 py-3 font-semibold text-ink">{project.project_name}</td><td className="px-4 py-3 text-ink-muted">{project.department_name || 'Organization wide'}</td><td className="px-4 py-3"><span className="rounded-full bg-[#FDF2F8] px-2 py-1 text-xs font-semibold text-[#B83681]">{project.mode === 'NORMAL' ? 'Normal' : 'Recurring'}</span></td><td className="px-4 py-3 text-ink-muted">{new Date(project.created_at).toLocaleDateString()}</td><td className="px-4 py-3 text-right">{canDeleteTaskProject(project, currentUser) && <button type="button" disabled={deletingId === project.id} onClick={() => void deleteProject(project)} aria-label={`Delete project ${project.project_name}`} className="inline-flex items-center gap-1 rounded-md border border-rose-200 px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50"><Trash2 size={13} aria-hidden /> Delete</button>}</td></tr>)}</tbody></table></div>}
        </div>
      </Modal>}

      {createProjectOpen && <Modal title="Create task project" description="Add a project to the catalog." busy={projectBusy} onClose={() => { setCreateProjectOpen(false); setProjectError(null) }}>
        <form className="space-y-4 px-6 py-5" onSubmit={(e) => { e.preventDefault(); void createProject() }}>
          <div><label htmlFor="catalog-project-name" className="mb-1 block text-xs font-medium text-ink-muted">Project name</label><input id="catalog-project-name" required maxLength={255} autoFocus className="w-full rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-[#D14E9A]" value={projectName} onChange={(e) => setProjectName(e.target.value)} placeholder="e.g. Website redesign" /></div>
          <div className="grid gap-4 sm:grid-cols-2"><div><label htmlFor="catalog-project-dept" className="mb-1 block text-xs font-medium text-ink-muted">Department</label><select id="catalog-project-dept" className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm" value={projectDepartment} onChange={(e) => setProjectDepartment(e.target.value)}><option value="">Organization wide</option>{(departments.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div><div><label htmlFor="catalog-project-mode" className="mb-1 block text-xs font-medium text-ink-muted">Task mode</label><select id="catalog-project-mode" className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm" value={projectMode} onChange={(e) => setProjectMode(e.target.value as TaskProjectMode)}><option value="NORMAL">Normal tasks</option><option value="RECURRING">Recurring tasks</option></select></div></div>
          {departments.error && <p className="text-xs text-rose-600">{departments.error}</p>}{projectError && <p role="alert" className="text-sm text-rose-600">{projectError}</p>}
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setCreateProjectOpen(false)}>Cancel</Button><Button type="submit" variant="primary" className="bg-[#D14E9A] hover:bg-[#B83681]" disabled={projectBusy}>{projectBusy ? 'Saving…' : 'Create project'}</Button></div>
        </form>
      </Modal>}

      {overview.loading ? (
        <div className="flex justify-center py-16">
          <HrmsSpinner tip="Loading projects..." />
        </div>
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
      {editing && <TaskFormModal task={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); setTaskToast('Task updated successfully') }} />}
      <TaskToast message={taskToast} onClose={() => setTaskToast(null)} />
    </>
  )
}
