import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft, Calendar as CalIcon, CheckCircle2,
  ClipboardList, Inbox, LayoutGrid, Search, Table2, Layers, Users, Repeat2,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { HrmsSpinner } from '@/components/taskManagement/HrmsSpinner'
import { HrmsBoardTable, type HrmsGroupBy, type QuickInlineTaskInput, type ReporterOption } from '@/components/tasks/HrmsBoardTable'
import {
  BoardCalendarView,
  BoardKanbanView,
  BoardSummarySection,
  BoardToolbar,
} from '@/components/tasks/TaskBoardPrimitives'
import { TaskDetailModal } from '@/components/tasks/TaskDetailModal'
import { TaskFormModal } from '@/components/tasks/TaskFormModal'
import { TaskStatusBadge } from '@/components/tasks/TaskStatusBadge'
import { TrelloView } from '@/components/tasks/TaskViews'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { adminService, employeeService } from '@/services/employeeService'
import { useAuthStore } from '@/stores/authStore'
import { cn } from '@/utils/cn'
import { taskCodeLabel, TASK_PRIORITY_LABELS } from '@/utils/task'
import type { Task, TaskBucket, TaskPriority, TaskStatus } from '@/types/task'

type Tab = 'summary' | 'backlog' | 'board' | 'calendar' | 'list' | 'review' | 'completed' | 'trello'

const TABS: { key: Tab; label: string; icon: LucideIcon }[] = [
  { key: 'summary', label: 'Summary', icon: LayoutGrid },
  { key: 'backlog', label: 'Backlog', icon: Inbox },
  { key: 'board', label: 'Board', icon: ClipboardList },
  { key: 'calendar', label: 'Calendar', icon: CalIcon },
  { key: 'list', label: 'List', icon: Table2 },
  { key: 'review', label: 'Review', icon: Search },
  { key: 'completed', label: 'Completed', icon: CheckCircle2 },
  { key: 'trello', label: 'Trello', icon: Layers },
]

// Which server bucket each tab loads (Board/Calendar/List share "all").
const TAB_BUCKET: Record<Tab, TaskBucket> = {
  summary: 'all', backlog: 'backlog', board: 'all', trello: 'all',
  calendar: 'all', list: 'all', review: 'review', completed: 'completed',
}

const DASH = '—'

function BacklogTaskList({ items, onOpen, onAssign }: { items: Task[]; onOpen: (id: string) => void; onAssign: (task: Task) => void }) {
  if (!items.length) return <Card className="task-form-typography"><EmptyState icon={Inbox} title="Backlog is clear" description="There are no unassigned tasks in this department." /></Card>
  return <Card className="task-form-typography overflow-hidden shadow-sm">
    <div className="task-trello-scroll overflow-x-auto">
      <table className="w-full min-w-[900px] text-left text-sm">
        <thead className="bg-[#f8f9fb] text-xs font-semibold text-[#64748b]"><tr>
          {['Task ID', 'Sub Task ID', 'Task', 'Assignee', 'Status', 'Priority', 'Reporter', 'Created By', ''].map((label) => <th key={label || 'action'} className="px-4 py-3">{label}</th>)}
        </tr></thead>
        <tbody>{items.map((task) => <tr key={task.id} className="border-t border-line hover:bg-[#fffafd]">
          <td className="whitespace-nowrap px-4 py-4"><button type="button" onClick={() => onOpen(task.id)} className="font-mono font-semibold text-blue-600">{taskCodeLabel(task)}</button></td>
          <td className="whitespace-nowrap px-4 py-4"><span className="font-medium text-blue-600">{task.sub_task_code || DASH}</span></td>
          <td className="min-w-[18rem] px-4 py-4"><button type="button" onClick={() => onOpen(task.id)} className="block max-w-md truncate text-left font-medium text-[#172b4d] hover:text-[#D14E9A]">{task.task_name}</button></td>
          <td className="whitespace-nowrap px-4 py-4"><button type="button" onClick={() => onAssign(task)} className="text-left text-sm text-ink-muted hover:text-[#D14E9A]">＋ Assign</button></td>
          <td className="whitespace-nowrap px-4 py-4"><TaskStatusBadge status={task.status} /></td>
          <td className="whitespace-nowrap px-4 py-4"><span className={cn('font-medium', task.priority === 'HIGH' ? 'text-red-600' : task.priority === 'MEDIUM' ? 'text-amber-600' : 'text-blue-600')}>{task.priority === 'HIGH' ? '↑' : task.priority === 'LOW' ? '↓' : '='} {TASK_PRIORITY_LABELS[task.priority]}</span></td>
          <td className="whitespace-nowrap px-4 py-4 text-ink-muted">{task.reporter_name || '—'}</td>
          <td className="whitespace-nowrap px-4 py-4 text-ink-muted">{task.assigned_by_name || task.created_by_user_id || '—'}</td>
          <td className="whitespace-nowrap px-4 py-4"><Button variant="secondary" onClick={() => onOpen(task.id)}>Open</Button></td>
        </tr>)}</tbody>
      </table>
    </div>
    <div className="border-t border-line px-4 py-3 text-right text-xs text-ink-muted">{items.length} unassigned {items.length === 1 ? 'task' : 'tasks'}</div>
  </Card>
}

export default function ProjectBoardPage() {
  const [params, setParams] = useSearchParams()
  const deptParam = params.get('dept') ?? 'none'
  const departmentId = deptParam === 'none' ? undefined : deptParam
  const projectName = params.get('project') ?? ''
  const deptName = params.get('deptName') ?? 'No department'
  const departmentMode = params.get('scope') === 'department'
  const mode = params.get('mode') === 'recurring' ? 'recurring' : 'normal'
  const projectLabel = departmentMode ? `${deptName} · ${mode === 'normal' ? 'Normal Tasks' : 'Recurring Tasks'}` : projectName.trim() === '' ? 'General Tasks' : projectName

  const currentUser = useAuthStore((state) => state.user)
  const [tab, setTab] = useState<Tab>(() => TABS.some((candidate) => candidate.key === params.get('view')) ? params.get('view') as Tab : 'summary')
  const [query, setQuery] = useState('')
  const [assignee, setAssignee] = useState('ALL')
  const [filterReporter, setFilterReporter] = useState<string>(() => currentUser?.id ? 'MINE' : 'ALL')
  const [filterStatus, setFilterStatus] = useState<TaskStatus | 'ALL'>('ALL')
  const [filterPriority, setFilterPriority] = useState<TaskPriority | 'ALL'>('ALL')
  const [groupBy, setGroupBy] = useState<HrmsGroupBy>('none')
  const [monthCursor, setMonthCursor] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1) })
  const [detailId, setDetailId] = useState<string | null>(null)
  const [editing, setEditing] = useState<Task | null>(null)
  const [creating, setCreating] = useState(false)
  const [creatingTaskProject, setCreatingTaskProject] = useState('')

  const setWorkspaceTab = (next: Tab) => {
    setTab(next)
    const nextParams = new URLSearchParams(params)
    if (next === 'summary') nextParams.delete('view')
    else nextParams.set('view', next)
    setParams(nextParams, { replace: true })
  }

  const bucket = TAB_BUCKET[tab]
  const summary = useRemote(`psum-${deptParam}-${projectName}-${assignee}-${filterReporter}-${filterPriority}-${filterStatus}-${departmentMode ? mode : 'project'}`, () =>
    taskService.projectSummary({ department_id: departmentId, project_name: projectName, employee_id: assignee === 'ALL' ? undefined : assignee,
      reporter_user_id: filterReporter === 'ALL' ? undefined : filterReporter === 'MINE' ? currentUser?.id : filterReporter,
      priority: filterPriority === 'ALL' ? undefined : filterPriority,
      status: filterStatus === 'ALL' ? undefined : filterStatus,
      ...(departmentMode ? { all_projects: true, mode } : {}) }))
  const list = useRemote(`pboard-${deptParam}-${projectName}-${bucket}-${departmentMode ? mode : 'project'}`, () =>
    taskService.projectTasks({ department_id: departmentId, project_name: projectName, bucket, page: 1, page_size: 100, ...(departmentMode ? { all_projects: true, mode } : {}), ...(tab === 'backlog' ? { unassigned_only: true } : {}) }))
  const projectCatalog = useRemote(`trello-projects-${deptParam}-${departmentMode ? mode : 'all'}`, () =>
    taskService.listProjects({ department_id: departmentId, ...(departmentMode ? { mode: mode === 'normal' ? 'NORMAL' : 'RECURRING' } : {}) }))
  const orgEmployees = useRemote('board-org-employees', async () => {
    const first = await employeeService.list({ page: 1, page_size: 100 })
    const records = [...first.items]
    for (let page = 2; page <= first.pages; page += 1) records.push(...(await employeeService.list({ page, page_size: 100 })).items)
    return records
  })
  const departmentsPath = currentUser?.role === 'TEAM_LEAD' ? '/me/departments' : '/tasks/departments'
  const canListAdmins = currentUser?.role === 'ADMIN' || currentUser?.role === 'SUPER_ADMIN'
  const orgAdmins = useRemote('board-org-admins', () => adminService.list(), canListAdmins)

  const departmentEmployees = useMemo(() => {
    const records = orgEmployees.data ?? []
    return records
      .filter((employee) => departmentId ? employee.department_id === departmentId : employee.department_id == null)
      .sort((a, b) => `${a.first_name} ${a.last_name ?? ''}`.localeCompare(`${b.first_name} ${b.last_name ?? ''}`))
  }, [orgEmployees.data, departmentId])

  const items = useMemo(() => list.data?.items ?? [], [list.data])
  const tabBaseItems = useMemo(() => {
    if (tab !== 'list') return items
    if (filterStatus !== 'ALL') return items
    return items.filter((t) => !['COMPLETED', 'CANCELLED', 'SUBMITTED', 'RESUBMITTED'].includes(t.status))
  }, [items, tab, filterStatus])

  const taskAssignees = useMemo(() => {
    const byId = new Map<string, string>()
    for (const t of items) {
      if (t.assigned_to_employee_id) byId.set(t.assigned_to_employee_id, t.assignee_name || 'Member')
    }
    return Array.from(byId, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
  }, [items])
  const assignees = useMemo(() => (
    departmentMode
      ? departmentEmployees.map((employee) => ({ id: employee.id, name: `${employee.first_name} ${employee.last_name ?? ''}`.trim() }))
      : taskAssignees
  ), [departmentMode, departmentEmployees, taskAssignees])

  const reporterOptions = useMemo<ReporterOption[]>(() => {
    const map = new Map<string, ReporterOption>()
    if (currentUser?.id && currentUser.role !== 'EMPLOYEE') {
      const meName = (currentUser as { full_name?: string | null }).full_name || currentUser.email.split('@')[0]
      map.set(currentUser.id, { id: currentUser.id, name: meName, isMe: true })
    }
    for (const admin of orgAdmins.data ?? []) {
      const existing = map.get(admin.id)
      map.set(admin.id, {
        id: admin.id,
        name: existing?.name || admin.full_name || admin.email.split('@')[0],
        isMe: admin.id === currentUser?.id,
      })
    }
    for (const emp of orgEmployees.data ?? []) {
      const inDepartment = departmentId ? emp.department_id === departmentId : emp.department_id == null
      if (emp.user.role === 'TEAM_LEAD' && inDepartment && emp.user_id && !map.has(emp.user_id)) {
        const name = `${emp.first_name} ${emp.last_name ?? ''}`.trim() || emp.user.email.split('@')[0]
        map.set(emp.user_id, {
          id: emp.user_id,
          name,
          isMe: emp.user_id === currentUser?.id,
        })
      }
    }
    return Array.from(map.values())
  }, [orgAdmins.data, orgEmployees.data, departmentId, currentUser])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return tabBaseItems.filter((t) =>
      (assignee === 'ALL' || t.assigned_to_employee_id === assignee) &&
      (filterReporter === 'ALL' || (filterReporter === 'MINE' ? t.reporter_user_id === currentUser?.id : t.reporter_user_id === filterReporter)) &&
      (filterStatus === 'ALL' || t.status === filterStatus) &&
      (filterPriority === 'ALL' || t.priority === filterPriority) &&
      (q === '' ||
        t.task_name.toLowerCase().includes(q) ||
        taskCodeLabel(t).toLowerCase().includes(q) ||
        t.task_code.toLowerCase().includes(q) ||
        t.assignee_name.toLowerCase().includes(q) ||
        (t.reporter_name ?? '').toLowerCase().includes(q)),
    )
  }, [tabBaseItems, query, assignee, filterReporter, currentUser?.id, filterStatus, filterPriority])

  const refresh = () => { list.reload(); summary.reload() }
  const s = summary.data
  const myDisplayName = (currentUser as { full_name?: string | null } | null)?.full_name || 'Admin'

  return (
    <div className="task-form-typography task-trello-scroll w-full min-w-0 overflow-x-auto">
    <div className="min-h-[calc(112vh-11rem)] w-full space-y-5 rounded-xl bg-white p-5 md:p-7">
      {departmentMode ? <div className="flex flex-wrap items-center gap-3 text-sm text-ink-muted"><Link to={departmentsPath} className="inline-flex items-center gap-2 font-semibold text-ink-muted hover:text-[#D14E9A]"><ArrowLeft size={16} />Back</Link><span>/</span><Link to={departmentsPath} className="hover:text-ink">Departments</Link><span>&gt;</span><span>{deptName}</span><span className={cn('rounded-md px-2.5 py-1 text-xs font-semibold', mode === 'normal' ? 'bg-blue-50 text-blue-700' : 'bg-green-50 text-green-700')}>{mode === 'normal' ? 'Normal Mode' : 'Recurring Mode'}</span></div> : <Link to="/tasks/projects" className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink"><ArrowLeft size={16} />Back</Link>}
      {/* header follows the HRMS workspace breadcrumb and task-mode pattern */}
      <div className="flex flex-wrap items-center gap-3">
        <span className={cn('grid h-10 w-10 place-items-center rounded-xl text-white shadow-sm', mode === 'recurring' && departmentMode ? 'bg-emerald-500' : 'bg-[#D14E9A]')}>{mode === 'recurring' && departmentMode ? <Repeat2 size={19} /> : <ClipboardList size={19} />}</span>
        <h1 className="text-xl font-bold text-[#172b4d]">{departmentMode ? (mode === 'normal' ? `${deptName} Tasks` : 'Recurring Tasks') : projectLabel}</h1>
        <span className="inline-flex items-center gap-1.5 rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600"><Users size={14} />{assignees.length}</span>
      </div>

      <nav className="flex flex-wrap items-center gap-1 overflow-x-auto border-b border-line" aria-label="Board views">
        {TABS.map(({ key, label, icon: Icon }) => (
          <button key={key} type="button" onClick={() => setWorkspaceTab(key)}
            className={cn('-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition-colors',
              tab === key ? 'border-[#D14E9A] text-[#D14E9A]' : 'border-transparent text-ink-muted hover:border-line hover:text-ink')}>
            <Icon size={16} aria-hidden /> {label}
          </button>
        ))}
      </nav>

      <BoardToolbar
        query={query}
        onQueryChange={setQuery}
        assignees={assignees}
        assignee={assignee}
        onAssigneeChange={setAssignee}
        reporters={reporterOptions}
        filterReporter={filterReporter}
        onFilterReporterChange={setFilterReporter}
        filterPriority={filterPriority}
        onFilterPriorityChange={setFilterPriority}
        filterStatus={filterStatus}
        onFilterStatusChange={setFilterStatus}
        groupBy={groupBy}
        onGroupByChange={setGroupBy}
        showCreateButton={tab === 'list'}
        onCreateClick={() => setCreating(true)}
        showSummaryScope={tab === 'summary'}
        refreshing={list.loading}
        onRefresh={refresh}
        myDisplayName={myDisplayName}
        hasCurrentUser={Boolean(currentUser)}
      />

      {(tab === 'summary' ? summary.loading : list.loading) ? (
        <div className="flex justify-center py-20">
          <HrmsSpinner tip="Loading workspace..." />
        </div>
      ) : (tab === 'summary' ? summary.error : list.error) ? (
        <p className="px-6 py-10 text-center text-sm text-rose-600">{tab === 'summary' ? summary.error : list.error}</p>
      ) : (
        <>
          {tab === 'summary' && s && <BoardSummarySection summary={s} />}

          {tab === 'board' && <BoardKanbanView items={filtered} onOpen={setDetailId} emptyDescription="Assign tasks to this department to populate the board." />}

          {tab === 'trello' && (
            <TrelloView
              tasks={filtered}
              projects={projectCatalog.data?.map((project) => project.project_name) ?? (projectName ? [projectName] : [])}
              onOpen={setDetailId}
              showAssignee
              onAddCard={async (project, title) => {
                await taskService.create({
                  task_name: title,
                  department_id: departmentId,
                  project_name: project || projectName,
                  assigned_to_employee_id: ['EMPLOYEE', 'TEAM_LEAD'].includes(currentUser?.role ?? '') ? currentUser?.employee_id ?? null : null,
                  priority: 'MEDIUM',
                })
                refresh()
              }}
              onCreateProject={async (name) => {
                await taskService.createProject({ project_name: name, department_id: departmentId, ...(departmentMode ? { mode: mode === 'normal' ? 'NORMAL' : 'RECURRING' } : {}) })
                projectCatalog.reload()
              }}
            />
          )}

          {tab === 'backlog' && <BacklogTaskList items={filtered} onOpen={setDetailId} onAssign={setEditing} />}

          {(tab === 'list' || tab === 'review' || tab === 'completed') && (
            <HrmsBoardTable
              view={tab}
              items={filtered}
              totalCount={tabBaseItems.length}
              employees={departmentMode ? departmentEmployees : (orgEmployees.data ?? [])}
              reporters={reporterOptions}
              groupBy={groupBy}
              currentEmployeeId={currentUser?.employee_id}
              canDeleteTask={(task) => Boolean(currentUser?.id && task.created_by_user_id === currentUser.id)}
              busy={list.loading}
              onOpenTask={setDetailId}
              onChanged={refresh}
              onRefresh={refresh}
              onCreateTask={tab === 'list' ? () => setCreating(true) : undefined}
              onQuickInlineCreate={
                tab === 'list'
                  ? async (draft: QuickInlineTaskInput) => {
                      const today = new Date().toISOString().slice(0, 10)
                      if (mode === 'recurring') {
                        await taskService.createRecurring({
                          task_name: draft.task_name,
                          department_id: departmentId,
                          project_name: projectName,
                          assigned_to_employee_id: draft.assigned_to_employee_id,
                          reporter_user_id: draft.reporter_user_id,
                          priority: draft.priority,
                          due_date: draft.due_date,
                          due_time: draft.due_time,
                          allotted_time: draft.allotted_time,
                          start_date: today,
                          weekdays: [0, 1, 2, 3, 4, 5, 6],
                        })
                      } else {
                        await taskService.create({
                          task_name: draft.task_name,
                          department_id: departmentId,
                          project_name: projectName,
                          assigned_to_employee_id: draft.assigned_to_employee_id,
                          reporter_user_id: draft.reporter_user_id,
                          priority: draft.priority,
                          due_date: draft.due_date,
                          due_time: draft.due_time,
                          allotted_time: draft.allotted_time,
                        })
                      }
                      refresh()
                    }
                  : undefined
              }
            />
          )}

          {tab === 'calendar' && (
            <BoardCalendarView items={filtered} monthCursor={monthCursor} onChangeMonth={setMonthCursor} onOpen={setDetailId} />
          )}
        </>
      )}

      {detailId && (
        <TaskDetailModal taskId={detailId} onClose={() => setDetailId(null)} onChanged={refresh}
          onEdit={(t) => { setDetailId(null); setEditing(t) }} />
      )}
      {editing && <TaskFormModal task={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh() }} />}
      {creating && <TaskFormModal defaults={{ project_name: creatingTaskProject || projectName, department_id: departmentId }} recurring={departmentMode && mode === 'recurring'} onClose={() => { setCreating(false); setCreatingTaskProject('') }} onSaved={() => { setCreating(false); setCreatingTaskProject(''); refresh() }} />}
    </div>
    </div>
  )
}
