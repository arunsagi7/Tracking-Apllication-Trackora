import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft, Calendar as CalIcon, CheckCircle2,
  ClipboardList, Inbox, LayoutGrid, Search, Table2, Layers, Users, Repeat2, CalendarClock, GitBranch,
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
import { InterTeamCreateModal } from '@/components/tasks/InterTeamCreateModal'
import { TaskToast } from '@/components/tasks/TaskToast'
import { RecurringScheduleTab } from '@/components/tasks/RecurringScheduleTab'
import { TaskStatusBadge } from '@/components/tasks/TaskStatusBadge'
import { TrelloView } from '@/components/tasks/TaskViews'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { employeeService } from '@/services/employeeService'
import { useAuthStore } from '@/stores/authStore'
import { cn } from '@/utils/cn'
import { FINISHED_STATUSES, taskCodeLabel, TASK_PRIORITY_LABELS } from '@/utils/task'
import { REVIEW_STATUSES } from '@/utils/taskWorkspace'
import type { Task, TaskBucket, TaskPriority, TaskStatus } from '@/types/task'
import { trelloProjectDeletion } from '@/utils/taskProjects'
import { buildSummaryFromTasks } from '@/utils/taskSummary'
import { reporterLabel } from '@/utils/taskReporters'

type Tab = 'summary' | 'backlog' | 'board' | 'calendar' | 'list' | 'review' | 'completed' | 'schedule' | 'trello'

const TABS: { key: Tab; label: string; icon: LucideIcon }[] = [
  { key: 'summary', label: 'Summary', icon: LayoutGrid },
  { key: 'backlog', label: 'Backlog', icon: Inbox },
  { key: 'board', label: 'Board', icon: ClipboardList },
  { key: 'calendar', label: 'Calendar', icon: CalIcon },
  { key: 'list', label: 'List', icon: Table2 },
  { key: 'review', label: 'Review', icon: Search },
  { key: 'completed', label: 'Completed', icon: CheckCircle2 },
  { key: 'schedule', label: 'Schedule', icon: CalendarClock },
  { key: 'trello', label: 'Trello', icon: Layers },
]

/** HRMS department workspace: Schedule exists only for recurring work, Trello only outside it. */
function boardTabs(departmentMode: boolean, mode: 'normal' | 'recurring' | 'interteam') {
  return TABS.filter(({ key }) => {
    if (key === 'schedule') return departmentMode && mode === 'recurring'
    if (key === 'trello') return !(departmentMode && mode === 'recurring')
    return true
  })
}

// Which server bucket each tab loads (Board/Calendar/List share "all").
const TAB_BUCKET: Record<Tab, TaskBucket> = {
  summary: 'all', backlog: 'backlog', board: 'all', trello: 'all',
  calendar: 'all', list: 'all', review: 'review', completed: 'completed', schedule: 'all',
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
  const mode = params.get('mode') === 'interteam' ? 'interteam' : params.get('mode') === 'recurring' ? 'recurring' : 'normal'
  const interTeamMode = departmentMode && mode === 'interteam'
  const projectLabel = projectName.trim() === '' ? 'General Tasks' : projectName
  const visibleTabs = boardTabs(departmentMode, mode)

  const currentUser = useAuthStore((state) => state.user)
  const [tabState, setTab] = useState<Tab>(() => TABS.some((candidate) => candidate.key === params.get('view')) ? params.get('view') as Tab : 'summary')
  // A tab that the current mode hides (e.g. Schedule after leaving Recurring) falls back to Summary.
  const tab: Tab = visibleTabs.some((candidate) => candidate.key === tabState) ? tabState : 'summary'
  const [query, setQuery] = useState('')
  const [assignee, setAssignee] = useState('ALL')
  const [filterReporter, setFilterReporter] = useState<string>('ALL')
  const [filterStatus, setFilterStatus] = useState<TaskStatus | 'ALL'>('ALL')
  const [filterPriority, setFilterPriority] = useState<TaskPriority | 'ALL'>('ALL')
  const [filterStartDate, setFilterStartDate] = useState('')
  const [groupBy, setGroupBy] = useState<HrmsGroupBy>('none')
  const [monthCursor, setMonthCursor] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1) })
  const [detailId, setDetailId] = useState<string | null>(null)
  const [editing, setEditing] = useState<Task | null>(null)
  const [creating, setCreating] = useState(false)
  const [creatingTaskProject, setCreatingTaskProject] = useState('')
  const [interTeamCreatedMessage, setInterTeamCreatedMessage] = useState<string | null>(null)
  const [taskToast, setTaskToast] = useState<string | null>(null)

  const setWorkspaceTab = (next: Tab) => {
    setTab(next)
    const nextParams = new URLSearchParams(params)
    if (next === 'summary') nextParams.delete('view')
    else nextParams.set('view', next)
    setParams(nextParams, { replace: true })
  }

  const bucket = TAB_BUCKET[tab]
  const summary = useRemote(`psum-${deptParam}-${projectName}-${assignee}-${filterReporter}-${filterPriority}-${filterStatus}-${departmentMode ? mode : 'project'}`, async () =>
    taskService.projectSummary({ department_id: departmentId, project_name: projectName, employee_id: assignee === 'ALL' ? undefined : assignee,
      reporter_user_id: filterReporter === 'ALL' ? undefined : filterReporter === 'MINE' ? currentUser?.id : filterReporter,
      priority: filterPriority === 'ALL' ? undefined : filterPriority,
      status: filterStatus === 'ALL' ? undefined : filterStatus,
      ...(departmentMode ? { all_projects: true, mode: mode === 'recurring' ? 'recurring' : 'normal' } : {}) }), !interTeamMode)
  // The recurring tables show one row per schedule, so the server sends only the newest day that matches.
  const recurringTable = departmentMode && mode === 'recurring' && (tab === 'list' || tab === 'review' || tab === 'completed')
  const tableStatus = recurringTable && filterStatus !== 'ALL' ? filterStatus : undefined
  const list = useRemote(`pboard-${deptParam}-${projectName}-${bucket}-${departmentMode ? mode : 'project'}-${recurringTable ? `latest-${tableStatus ?? ''}` : ''}`, async () =>
    interTeamMode
      ? taskService.workspace({ scope: currentUser?.role === 'TEAM_LEAD' ? 'team' : 'department', department_id: departmentId, mode: 'interteam', bucket: tab === 'backlog' ? 'backlog' : tab === 'review' ? 'review' : tab === 'completed' ? 'completed' : 'all' })
      : taskService.projectTasks({ department_id: departmentId, project_name: projectName, bucket, page: 1, page_size: 100, ...(departmentMode ? { all_projects: true, mode: mode === 'recurring' ? 'recurring' : 'normal' } : {}), ...(tab === 'backlog' ? { unassigned_only: true } : {}), ...(recurringTable ? { latest_per_series: true, status: tableStatus } : {}) }))
  // Inter-team workflows have no project catalog of their own: their Trello columns come from the steps.
  const projectCatalog = useRemote(`trello-projects-${deptParam}-${departmentMode ? mode : 'all'}`, () =>
    taskService.listProjects({ department_id: departmentId, ...(departmentMode ? { mode: mode === 'normal' ? 'NORMAL' : 'RECURRING' } : {}) }), !interTeamMode)
  const orgEmployees = useRemote('board-org-employees', async () => {
    const first = await employeeService.list({ page: 1, page_size: 100 })
    const records = [...first.items]
    for (let page = 2; page <= first.pages; page += 1) records.push(...(await employeeService.list({ page, page_size: 100 })).items)
    return records
  })
  const departmentsPath = currentUser?.role === 'TEAM_LEAD' ? '/me/departments' : '/tasks/departments'

  const departmentEmployees = useMemo(() => {
    const records = orgEmployees.data ?? []
    return records
      .filter((employee) => departmentId ? employee.department_id === departmentId : employee.department_id == null)
      .sort((a, b) => `${a.first_name} ${a.last_name ?? ''}`.localeCompare(`${b.first_name} ${b.last_name ?? ''}`))
  }, [orgEmployees.data, departmentId])

  const items = useMemo(() => Array.isArray(list.data) ? list.data : list.data?.items ?? [], [list.data])
  const tabBaseItems = useMemo(() => {
    if (tab !== 'list') return items
    if (filterStatus !== 'ALL') return items
    return items.filter((t) => !REVIEW_STATUSES.includes(t.status) && !FINISHED_STATUSES.includes(t.status))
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

  // HRMS reporter list: every admin, every team lead, and this department's Reporting To people.
  const taskReporters = useRemote(`board-reporters-${deptParam}`, () => taskService.reporterOptions({ department_id: departmentId }))
  const reporterOptions = useMemo<ReporterOption[]>(() => {
    const map = new Map<string, ReporterOption>()
    for (const reporter of taskReporters.data ?? []) {
      if (map.has(reporter.user_id)) continue
      map.set(reporter.user_id, { id: reporter.user_id, name: reporterLabel(reporter), isMe: reporter.user_id === currentUser?.id })
    }
    if (currentUser?.id && currentUser.role !== 'EMPLOYEE' && currentUser.role !== 'CONSULTANT' && currentUser.role !== 'ACCOUNTANT' && !map.has(currentUser.id)) {
      const meName = (currentUser as { full_name?: string | null }).full_name || currentUser.email.split('@')[0]
      map.set(currentUser.id, { id: currentUser.id, name: meName, isMe: true })
    }
    return Array.from(map.values())
  }, [taskReporters.data, currentUser])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return tabBaseItems.filter((t) =>
      (assignee === 'ALL' || t.assigned_to_employee_id === assignee) &&
      (filterReporter === 'ALL' || (filterReporter === 'MINE' ? t.reporter_user_id === currentUser?.id : t.reporter_user_id === filterReporter)) &&
      (filterStatus === 'ALL' || t.status === filterStatus) &&
      (filterPriority === 'ALL' || t.priority === filterPriority) &&
      (!filterStartDate || t.start_date?.slice(0, 10) === filterStartDate) &&
      (q === '' ||
        t.task_name.toLowerCase().includes(q) ||
        taskCodeLabel(t).toLowerCase().includes(q) ||
        t.task_code.toLowerCase().includes(q) ||
        t.assignee_name.toLowerCase().includes(q) ||
        (t.reporter_name ?? '').toLowerCase().includes(q)),
    )
  }, [tabBaseItems, query, assignee, filterReporter, currentUser?.id, filterStatus, filterPriority, filterStartDate])

  const refresh = () => { list.reload(); if (!interTeamMode) summary.reload() }
  const interTeamSummary = useMemo(() => buildSummaryFromTasks(filtered), [filtered])
  const s = interTeamMode ? interTeamSummary : summary.data
  const summaryLoading = !interTeamMode && summary.loading
  const summaryError = interTeamMode ? null : summary.error
  const myDisplayName = (currentUser as { full_name?: string | null } | null)?.full_name || 'Admin'

  return (
    <div className="task-form-typography task-trello-scroll w-full min-w-0 overflow-x-auto">
    <div className="min-h-[calc(112vh-11rem)] w-full space-y-5 rounded-xl bg-white p-5 md:p-7">
      {departmentMode ? <div className="flex flex-wrap items-center gap-3 text-sm text-ink-muted"><Link to={departmentsPath} className="inline-flex items-center gap-2 font-semibold text-ink-muted hover:text-[#D14E9A]"><ArrowLeft size={16} />Back</Link><span>/</span><Link to={departmentsPath} className="hover:text-ink">Departments</Link><span>&gt;</span><span>{deptName}</span><span className={cn('rounded-md px-2.5 py-1 text-xs font-semibold', mode === 'normal' ? 'bg-blue-50 text-blue-700' : mode === 'recurring' ? 'bg-green-50 text-green-700' : 'bg-violet-50 text-violet-700')}>{mode === 'normal' ? 'Normal Mode' : mode === 'recurring' ? 'Recurring Mode' : 'Inter-Team Mode'}</span></div> : <Link to="/tasks/projects" className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink"><ArrowLeft size={16} />Back</Link>}
      {/* header follows the HRMS workspace breadcrumb and task-mode pattern */}
      <div className="flex flex-wrap items-center gap-3">
        <span className={cn('grid h-10 w-10 place-items-center rounded-xl text-white shadow-sm', mode === 'recurring' && departmentMode ? 'bg-emerald-500' : 'bg-[#D14E9A]')}>{mode === 'recurring' && departmentMode ? <Repeat2 size={19} /> : <ClipboardList size={19} />}</span>
        <h1 className="text-xl font-bold text-[#172b4d]">{departmentMode ? `${deptName} Tasks` : projectLabel}</h1>
        {departmentMode && <div className="inline-flex rounded-lg bg-slate-100 p-1" aria-label="Task mode">
          {(['normal', 'recurring', 'interteam'] as const).map((next) => <button key={next} type="button" aria-pressed={mode === next}
            className={cn('rounded-md px-3 py-1.5 text-sm font-semibold transition-colors', mode === next ? 'bg-[#D14E9A] text-white shadow-sm' : 'text-ink-muted hover:text-ink')}
            onClick={() => { const nextParams = new URLSearchParams(params); nextParams.set('mode', next); nextParams.delete('view'); setParams(nextParams, { replace: true }); setTab('summary') }}>
            {next === 'normal' ? 'Normal Tasks' : next === 'recurring' ? 'Recurring Tasks' : 'Inter-Team Tasks'}
          </button>)}
        </div>}
        <span className="inline-flex items-center gap-1.5 rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600"><Users size={14} />{assignees.length}</span>
      </div>

      <nav className="flex flex-wrap items-center gap-1 overflow-x-auto border-b border-line" aria-label="Board views">
        {visibleTabs.map(({ key, label, icon: Icon }) => (
          <button key={key} type="button" onClick={() => setWorkspaceTab(key)}
            className={cn('-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition-colors',
              tab === key ? 'border-[#D14E9A] text-[#D14E9A]' : 'border-transparent text-ink-muted hover:border-line hover:text-ink')}>
            <Icon size={16} aria-hidden /> {label}
          </button>
        ))}
      </nav>

      {tab !== 'schedule' && <BoardToolbar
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
        startDateFilter={filterStartDate}
        onStartDateFilterChange={setFilterStartDate}
        groupBy={groupBy}
        onGroupByChange={setGroupBy}
        showCreateButton={tab === 'list' && (!interTeamMode || (currentUser?.role !== 'EMPLOYEE' && currentUser?.role !== 'CONSULTANT' && currentUser?.role !== 'ACCOUNTANT'))}
        onCreateClick={() => interTeamMode ? setInterTeamCreatedMessage('') : setCreating(true)}
        showSummaryScope={tab === 'summary'}
        refreshing={list.loading}
        onRefresh={refresh}
        myDisplayName={myDisplayName}
        hasCurrentUser={Boolean(currentUser)}
      />}

      {interTeamMode && (
        <div className="flex items-start gap-2.5 rounded-lg border border-violet-200 bg-violet-50 px-4 py-3 text-sm text-violet-800">
          <GitBranch size={16} className="mt-0.5 shrink-0" aria-hidden />
          <span>Inter-team workflows run their series one after another. Each series opens for its assignee once the previous one is approved.</span>
        </div>
      )}

      {tab === 'schedule' ? (
        <RecurringScheduleTab
          scope={currentUser?.role === 'TEAM_LEAD' ? 'team' : 'department'}
          departmentId={departmentId}
          projectName={projectName || undefined}
          onChanged={refresh}
        />
      ) : (tab === 'summary' ? summaryLoading : list.loading) ? (
        <div className="flex justify-center py-20">
          <HrmsSpinner tip="Loading workspace..." />
        </div>
      ) : (tab === 'summary' ? summaryError : list.error) ? (
        <p className="px-6 py-10 text-center text-sm text-rose-600">{tab === 'summary' ? summaryError : list.error}</p>
      ) : (
        <>
          {tab === 'summary' && s && <BoardSummarySection summary={s} />}

          {tab === 'board' && <BoardKanbanView items={filtered} onOpen={setDetailId} emptyDescription="Assign tasks to this department to populate the board." />}

          {tab === 'trello' && (
            <TrelloView
              tasks={filtered}
              projects={interTeamMode ? [] : projectCatalog.data?.map((project) => project.project_name) ?? (projectName ? [projectName] : [])}
              {...(interTeamMode ? {} : trelloProjectDeletion(projectCatalog.data ?? undefined, currentUser, () => { projectCatalog.reload(); refresh() }))}
              onOpen={setDetailId}
              showAssignee
              onAddCard={interTeamMode ? undefined : async (project, title) => {
                await taskService.create({
                  task_name: title,
                  department_id: departmentId,
                  project_name: project || projectName,
                  assigned_to_employee_id: ['EMPLOYEE', 'CONSULTANT', 'TEAM_LEAD'].includes(currentUser?.role ?? '') ? currentUser?.employee_id ?? null : null,
                  priority: 'MEDIUM',
                })
                refresh()
              }}
              onCreateProject={interTeamMode ? undefined : async (name) => {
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
              recurring={departmentMode && mode === 'recurring'}
              canReviewRecurring
              onOpenTask={setDetailId}
              onChanged={refresh}
              onRefresh={refresh}
              onCreateTask={tab === 'list' ? () => (interTeamMode ? setInterTeamCreatedMessage('') : setCreating(true)) : undefined}
              onQuickInlineCreate={
                tab === 'list' && !interTeamMode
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
      {editing && <TaskFormModal task={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); setTaskToast('Task updated successfully') }} />}
      {creating && <TaskFormModal defaults={{ project_name: creatingTaskProject || projectName, department_id: departmentId }} recurring={departmentMode && mode === 'recurring'} workspaceScope={departmentMode ? (currentUser?.role === 'TEAM_LEAD' ? 'department_mine' : 'department') : undefined} onClose={() => { setCreating(false); setCreatingTaskProject('') }} onSaved={() => { setCreating(false); setCreatingTaskProject(''); refresh(); setTaskToast(mode === 'recurring' ? 'Recurring task created successfully' : 'Task created successfully') }} />}
      {interTeamCreatedMessage !== null && <InterTeamCreateModal departmentId={departmentId} scope={currentUser?.role === 'TEAM_LEAD' ? 'department_mine' : 'department'} peopleDepartmentId={currentUser?.role === 'TEAM_LEAD' ? departmentId : undefined} onClose={() => setInterTeamCreatedMessage(null)} onCreated={(message) => { setInterTeamCreatedMessage(null); refresh(); setTaskToast(message) }} />}
      <TaskToast message={taskToast} onClose={() => setTaskToast(null)} />
    </div>
    </div>
  )
}
