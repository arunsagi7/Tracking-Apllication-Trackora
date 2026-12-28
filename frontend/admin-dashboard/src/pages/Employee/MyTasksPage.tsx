import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Calendar as CalIcon,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  ExternalLink,
  FileCheck2,
  FileSearch,
  GitBranch,
  Plus,
  Inbox,
  Layers,
  LayoutGrid,
  Repeat2,
  Table2,
  UsersRound,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { TaskDetailModal } from '@/components/tasks/TaskDetailModal'
import { HrmsBoardTable, type HrmsGroupBy, type QuickInlineTaskInput, type ReporterOption } from '@/components/tasks/HrmsBoardTable'
import {
  BoardCalendarView,
  BoardKanbanView,
  BoardSummarySection,
  BoardToolbar,
} from '@/components/tasks/TaskBoardPrimitives'
import { TaskFormModal } from '@/components/tasks/TaskFormModal'
import { TrelloView } from '@/components/tasks/TaskViews'
import { InterTeamCreateModal } from '@/components/tasks/InterTeamCreateModal'
import { TaskToast } from '@/components/tasks/TaskToast'
import { RecurringScheduleTab } from '@/components/tasks/RecurringScheduleTab'
import { attendanceService } from '@/services/attendanceService'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { useRemote } from '@/hooks/useRemote'
import { employeeService } from '@/services/employeeService'
import { taskService } from '@/services/taskService'
import { useAuthStore } from '@/stores/authStore'
import { cn } from '@/utils/cn'
import { FINISHED_STATUSES, taskCodeLabel } from '@/utils/task'
import { REVIEW_STATUSES } from '@/utils/taskWorkspace'
import { buildSummaryFromTasks } from '@/utils/taskSummary'
import type { EmployeeRecord } from '@/types/employee'
import type { Task, TaskMode, TaskPriority, TaskStatus } from '@/types/task'
import { trelloProjectDeletion } from '@/utils/taskProjects'
import { reporterLabel } from '@/utils/taskReporters'

type MyTab =
  | 'summary'
  | 'backlog'
  | 'board'
  | 'calendar'
  | 'list'
  | 'external'
  | 'review'
  | 'submitted'
  | 'completed'
  | 'schedule'
  | 'trello'

const ALL_TABS: { key: MyTab; label: string; icon: LucideIcon }[] = [
  { key: 'summary', label: 'Summary', icon: LayoutGrid },
  { key: 'backlog', label: 'Backlog', icon: Inbox },
  { key: 'board', label: 'Board', icon: ClipboardList },
  { key: 'calendar', label: 'Calendar', icon: CalIcon },
  { key: 'list', label: 'List', icon: Table2 },
  { key: 'external', label: 'External Task', icon: ExternalLink },
  { key: 'review', label: 'Review', icon: FileSearch },
  { key: 'submitted', label: 'Submitted', icon: FileCheck2 },
  { key: 'completed', label: 'Completed', icon: CheckCircle2 },
  { key: 'schedule', label: 'Schedule', icon: CalIcon },
  { key: 'trello', label: 'Trello', icon: Layers },
]

const MODE_LABEL: Record<TaskMode, string> = {
  normal: 'Normal Tasks',
  recurring: 'Recurring Tasks',
  interteam: 'Inter-Team Tasks',
}

const ADMIN_ROLES = ['ADMIN', 'MANAGER', 'SUPER_ADMIN']

/** HRMS tab visibility: which tabs a role sees in a workspace scope and task mode. */
function tabsFor(role: string | undefined, scope: 'mine' | 'team', mode: TaskMode): MyTab[] {
  const isAdmin = ADMIN_ROLES.includes(role ?? '')
  const isEmployeeUser = role === 'EMPLOYEE' || role === 'CONSULTANT' || role === 'ACCOUNTANT' || role === 'TEAM_LEAD'
  return ALL_TABS.map((t) => t.key).filter((key) => {
    if (key === 'external') return isEmployeeUser && mode !== 'interteam'
    if (key === 'review') return isAdmin || scope === 'team'
    if (key === 'submitted') return !(isAdmin || scope === 'team')
    if (key === 'schedule') return mode === 'recurring'
    if (key === 'trello') return mode !== 'recurring'
    return true
  })
}

function matchesMode(task: Task, mode: TaskMode): boolean {
  if (mode === 'interteam') return Boolean(task.inter_team_workflow_id)
  if (task.inter_team_workflow_id) return false
  return mode === 'recurring' ? Boolean(task.recurring_source_id) : !task.recurring_source_id
}

export default function MyTasksPage() {
  const [params, setParams] = useSearchParams()
  const modeParam = params.get('mode')
  const mode: TaskMode = modeParam === 'recurring' || modeParam === 'interteam' ? modeParam : 'normal'
  const user = useAuthStore((s) => s.user)
  // A team lead's "Team Tasks" workspace is the same screen over their direct reports (HRMS team scope).
  const scope: 'mine' | 'team' = params.get('scope') === 'team' && user?.role === 'TEAM_LEAD' ? 'team' : 'mine'
  const isAdmin = ADMIN_ROLES.includes(user?.role ?? '')
  const needsCheckIn = user?.role === 'EMPLOYEE' || user?.role === 'CONSULTANT' || user?.role === 'TEAM_LEAD'
  useDocumentTitle(`${scope === 'team' ? 'Team ' : ''}${MODE_LABEL[mode]}`)

  const visibleTabKeys = useMemo(() => tabsFor(user?.role, scope, mode), [user?.role, scope, mode])
  const initialTabParam = params.get('tab') ?? params.get('view') ?? 'summary'
  const [tab, setTab] = useState<MyTab>(() =>
    visibleTabKeys.includes(initialTabParam as MyTab) ? (initialTabParam as MyTab) : 'summary',
  )
  const activeTab: MyTab = visibleTabKeys.includes(tab) ? tab : 'summary'
  const [notice, setNotice] = useState<string | null>(null)
  const [creatingInterTeam, setCreatingInterTeam] = useState(false)
  const [query, setQuery] = useState('')
  const canBeReporter = Boolean(user)
  const [filterReporter, setFilterReporter] = useState('ALL') // everything assigned to me, whoever asked for it
  const [filterPriority, setFilterPriority] = useState<TaskPriority | 'ALL'>('ALL')
  const [filterStartDate, setFilterStartDate] = useState('')
  const [filterStatus, setFilterStatus] = useState<TaskStatus | 'ALL'>('ALL')
  const [groupBy, setGroupBy] = useState<HrmsGroupBy>('none')
  const [monthCursor, setMonthCursor] = useState(() => {
    const d = new Date()
    return new Date(d.getFullYear(), d.getMonth(), 1)
  })
  const [openId, setOpenId] = useState<string | null>(() => params.get('task'))
  const [creating, setCreating] = useState(false)
  const [creatingProject, setCreatingProject] = useState('')
  const [editingTask, setEditingTask] = useState<Task | null>(null)

  const list = useRemote(`task-workspace-${scope}-${mode}`, () => taskService.workspace({ scope, mode }))
  const interTeamOutcomeBucket = mode === 'interteam' && (activeTab === 'submitted' || activeTab === 'completed')
    ? activeTab
    : undefined
  const interTeamOutcomeList = useRemote(
    `task-workspace-${scope}-interteam-${interTeamOutcomeBucket ?? 'inactive'}`,
    () => taskService.workspace({ scope, mode: 'interteam', bucket: interTeamOutcomeBucket }),
    Boolean(interTeamOutcomeBucket),
  )
  const externalList = useRemote(
    `task-workspace-external-${scope}-${mode}`,
    () => taskService.workspace({ scope, mode, bucket: 'external' }),
    visibleTabKeys.includes('external'),
  )
  const reviewList = useRemote(`task-review-queue-${user?.id ?? 'none'}`, () => taskService.reviewQueue(), visibleTabKeys.includes('review'))
  const attendance = useRemote(`task-checkin-${user?.id ?? 'none'}`, () => attendanceService.myStatus(), needsCheckIn)
  const checkedIn = !needsCheckIn || Boolean(attendance.data?.active_session)
  const showCheckInWarning = needsCheckIn && Boolean(attendance.data) && !checkedIn
  const profile = useRemote(
    `my-task-profile-${user?.employee_id ?? 'none'}`,
    () => employeeService.get(user!.employee_id!),
    Boolean(user?.employee_id),
  )
  const canManageTeam = user?.role === 'TEAM_LEAD' || user?.role === 'MANAGER' || user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN'
  const canCreateTask = canManageTeam || user?.role === 'EMPLOYEE' || user?.role === 'CONSULTANT'
  const selfAssignOnly = scope === 'mine' && !isAdmin
  const canCreateQuickInline = canManageTeam || user?.role === 'EMPLOYEE' || user?.role === 'CONSULTANT'
  const directReports = useRemote(
    `my-task-reports-${user?.id ?? 'none'}-${profile.data?.department_id ?? 'none'}`,
    async () => {
      const page = await employeeService.list({
        page: 1,
        page_size: 100,
      })
      return page.items
    },
    canManageTeam && Boolean(user?.role !== 'TEAM_LEAD' || profile.data?.department_id),
  )
  const taskReporters = useRemote(
    `my-task-inline-reporters-${profile.data?.department_id ?? 'none'}`,
    () => taskService.reporterOptions({ department_id: profile.data?.department_id ?? undefined }),
    canCreateQuickInline && Boolean(profile.data?.department_id),
  )
  const projectCatalog = useRemote(
    `my-task-projects-${profile.data?.department_id ?? 'none'}-${mode}`,
    () =>
      taskService.listProjects({
        department_id: profile.data?.department_id ?? undefined,
        mode: mode === 'recurring' ? 'RECURRING' : 'NORMAL',
      }),
    mode !== 'interteam',
  )

  const visibleTabs = useMemo(() => ALL_TABS.filter((t) => visibleTabKeys.includes(t.key)), [visibleTabKeys])

  const selectTab = (next: MyTab) => {
    setTab(next)
    const nextParams = new URLSearchParams(params)
    nextParams.set('tab', next)
    nextParams.delete('view')
    setParams(nextParams, { replace: true })
  }

  const changeMode = (next: TaskMode) => {
    const nextTab: MyTab = 'summary'
    setTab(nextTab)
    const nextParams = new URLSearchParams(params)
    nextParams.set('mode', next)
    nextParams.set('tab', nextTab)
    nextParams.delete('view')
    nextParams.delete('task')
    setParams(nextParams, { replace: true })
  }

  const allTasks = useMemo(() => list.data ?? [], [list.data])
  const externalTasks = useMemo(() => externalList.data ?? [], [externalList.data])
  const reviewTasks = useMemo(
    () => (reviewList.data ?? []).filter((t) => matchesMode(t, mode)),
    [reviewList.data, mode],
  )

  const teamEmployees = useMemo<EmployeeRecord[]>(() => {
    const merged: EmployeeRecord[] = [...(directReports.data ?? [])]
    if (profile.data && !merged.some((e) => e.id === profile.data!.id)) {
      merged.unshift(profile.data)
    }
    return merged
  }, [directReports.data, profile.data])

  const reporterOptions = useMemo<ReporterOption[]>(() => {
    const map = new Map<string, ReporterOption>()
    if (taskReporters.data) {
      for (const reporter of taskReporters.data) {
        if (!reporter.user_id || map.has(reporter.user_id)) continue
        const isMe = canBeReporter && reporter.user_id === user?.id
        map.set(reporter.user_id, {
          id: reporter.user_id,
          name: reporterLabel(reporter),
          isMe,
        })
      }
      return Array.from(map.values())
    }
    if (canBeReporter && user?.id) {
      const meName = profile.data
        ? `${profile.data.first_name} ${profile.data.last_name ?? ''}`.trim()
        : user.email.split('@')[0]
      map.set(user.id, { id: user.id, name: meName, isMe: true })
    }
    return Array.from(map.values())
  }, [profile.data, user, canBeReporter, taskReporters.data])

  const tabBaseItems = useMemo(() => {
    if (activeTab === 'external') return externalTasks
    if (activeTab === 'review') return reviewTasks
    const nonExternal = interTeamOutcomeBucket ? (interTeamOutcomeList.data ?? []) : allTasks
    const tab = activeTab
    if (tab === 'submitted') {
      return nonExternal.filter((t) => t.status === 'SUBMITTED' || t.status === 'RESUBMITTED')
    }
    if (tab === 'completed') {
      return nonExternal.filter((t) => t.status === 'COMPLETED')
    }
    if (tab === 'backlog') {
      // Multi-assignee tasks are worked per person, so they never sit in the backlog.
      return nonExternal.filter(
        (t) =>
          !t.assignees?.length &&
          t.assigned_to_employee_id == null,
      )
    }
    if (tab === 'list') {
      if (filterStatus !== 'ALL') return nonExternal
      return nonExternal.filter(
        (t) => !REVIEW_STATUSES.includes(t.status) && !FINISHED_STATUSES.includes(t.status),
      )
    }
    return nonExternal
  }, [allTasks, externalTasks, reviewTasks, activeTab, filterStatus, interTeamOutcomeBucket, interTeamOutcomeList.data])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return tabBaseItems.filter(
      (t) =>
        (filterReporter === 'ALL' ||
          (filterReporter === 'MINE'
            ? t.reporter_user_id === user?.id
            : t.reporter_user_id === filterReporter)) &&
        (filterPriority === 'ALL' || t.priority === filterPriority) &&
        (filterStatus === 'ALL' || t.status === filterStatus) &&
        (!filterStartDate || t.start_date?.slice(0, 10) === filterStartDate) &&
        (q === '' ||
          t.task_name.toLowerCase().includes(q) ||
          taskCodeLabel(t).toLowerCase().includes(q) ||
          t.task_code.toLowerCase().includes(q) ||
          t.assignee_name.toLowerCase().includes(q) ||
          (t.reporter_name ?? '').toLowerCase().includes(q)),
    )
  }, [tabBaseItems, query, filterReporter, user?.id, filterPriority, filterStatus, filterStartDate])

  const summaryData = useMemo(() => buildSummaryFromTasks(filtered), [filtered])

  // HRMS: only a task's creator edits its details (an assignee changes status from the row's controls).
  const canEditRow = (t: Task) =>
    Boolean(user) &&
    (t.created_by_user_id === user!.id || user!.role === 'SUPER_ADMIN') &&
    !FINISHED_STATUSES.includes(t.status)

  const departmentName = profile.data?.department?.name ?? user?.organization.name ?? 'Tasks'
  const myDisplayName = profile.data
    ? `${profile.data.first_name} ${profile.data.last_name ?? ''}`.trim()
    : (user?.email.split('@')[0] ?? 'Me')

  const refresh = () => {
    list.reload()
    if (interTeamOutcomeBucket) interTeamOutcomeList.reload()
    if (visibleTabKeys.includes('external')) externalList.reload()
    if (visibleTabKeys.includes('review')) reviewList.reload()
    if (mode !== 'interteam') projectCatalog.reload()
  }
  const canCreateInterTeam = isAdmin || user?.role === 'TEAM_LEAD'
  const workspaceName = scope === 'team' ? 'Team Workspace' : 'My Workspace'

  return (
    <div className="task-form-typography w-full min-w-0 overflow-x-auto">
      <div className="space-y-5 bg-white p-5 md:p-6">
        {/* Header & Mode Switcher */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm text-[#626f86]">
            <span>{workspaceName}</span>
            <ChevronRight size={14} aria-hidden />
            <span>{departmentName}</span>
            <ChevronRight size={14} aria-hidden />
            <span
              className={cn(
                'rounded-md px-2.5 py-0.5 text-xs font-semibold',
                mode === 'normal'
                  ? 'bg-blue-50 text-blue-700'
                  : mode === 'recurring'
                    ? 'bg-green-50 text-green-700'
                    : 'bg-purple-50 text-purple-700',
              )}
            >
              {mode === 'normal' ? 'Normal Mode' : mode === 'recurring' ? 'Recurring Mode' : 'Inter-Team Workflow'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <span
              className={cn(
                'flex h-10 w-10 items-center justify-center rounded-xl text-white shadow-sm',
                mode === 'recurring'
                  ? 'bg-gradient-to-br from-[#6366f1] to-[#ec4899]'
                  : 'bg-[#D14E9A]',
              )}
            >
              {mode === 'recurring' ? (
                <Repeat2 size={20} aria-hidden />
              ) : mode === 'interteam' ? (
                <GitBranch size={20} aria-hidden />
              ) : (
                <ClipboardList size={20} aria-hidden />
              )}
            </span>
            <h1 className="text-xl font-bold tracking-tight text-[#172b4d]">
              {scope === 'team' ? 'Team ' : ''}
              {MODE_LABEL[mode]}
            </h1>
            <div role="group" aria-label="Task type" className="inline-flex rounded-lg bg-[#f1f5f9] p-1">
              {(['normal', 'recurring', 'interteam'] as const).map((next) => (
                <button
                  key={next}
                  type="button"
                  aria-pressed={mode === next}
                  onClick={() => changeMode(next)}
                  className={cn(
                    'rounded-md px-3 py-1.5 text-xs font-semibold transition-colors',
                    mode === next ? 'bg-[#D14E9A] text-white shadow-sm' : 'text-[#64748b] hover:text-[#172b4d]',
                  )}
                >
                  {MODE_LABEL[next]}
                </button>
              ))}
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-[#44546f]">
              <UsersRound size={14} aria-hidden /> {scope === 'team' ? new Set(allTasks.map((t) => t.assigned_to_employee_id).filter(Boolean)).size : 1}
            </span>
            {mode === 'interteam' && canCreateInterTeam && (
              <button
                type="button"
                disabled={!checkedIn}
                title={checkedIn ? undefined : 'Check in before creating a task.'}
                onClick={() => setCreatingInterTeam(true)}
                className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-[#D14E9A] px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-[#b93f86] disabled:opacity-50"
              >
                <Plus size={15} aria-hidden /> Create Workflow
              </button>
            )}
          </div>
        </div>

        {mode === 'interteam' && (
          <div className="rounded-xl border border-[#c7d2fe] bg-[#f5f3ff] px-4 py-3.5 text-[#4338ca]">
            <p className="font-bold">Sequential inter-team workflow</p>
            <p className="mt-1 text-sm text-[#5b5b83]">
              Each series is assigned in order. Submitting one series activates the next; after the final submission, the
              creator can review each series. Rework returns that series to its assignee.
            </p>
          </div>
        )}

        {showCheckInWarning && (
          <div role="status" className="rounded-lg border border-[#f5d58a] bg-[#fffbeb] px-3.5 py-2.5 text-sm font-semibold text-[#8a5a00]">
            Check in before creating tasks or starting task work.
          </div>
        )}

        <TaskToast message={notice} onClose={() => setNotice(null)} />

        {/* Workspace View Tabs */}
        <nav
          role="tablist"
          className="flex flex-wrap items-center gap-1 overflow-x-auto border-b border-line"
          aria-label="Task views"
        >
          {visibleTabs.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={activeTab === key}
              onClick={() => selectTab(key)}
              className={cn(
                '-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition-colors',
                activeTab === key
                  ? 'border-[#D14E9A] text-[#D14E9A]'
                  : 'border-transparent text-[#626f86] hover:border-line hover:text-[#172b4d]',
              )}
            >
              <Icon size={15} aria-hidden /> {label}
            </button>
          ))}
        </nav>

        {/* Search, Filter, Group & Create Task Toolbar */}
        <BoardToolbar
          query={query}
          onQueryChange={setQuery}
          assignees={[]}
          assignee="ALL"
          onAssigneeChange={() => undefined}
          showAssigneeChips={false}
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
          showCreateButton={activeTab === 'list' && canCreateTask && mode !== 'interteam' && checkedIn}
          onCreateClick={() => setCreating(true)}
          refreshing={list.loading || reviewList.loading || externalList.loading}
          onRefresh={refresh}
          myDisplayName={myDisplayName}
          hasCurrentUser={canBeReporter && Boolean(user)}
          showReporterFilter={canBeReporter}
        />

        {/* Content */}
        {(list.loading && !list.data) || (interTeamOutcomeBucket && interTeamOutcomeList.loading && !interTeamOutcomeList.data) ? (
          <p className="px-6 py-10 text-center text-sm text-ink-muted">Loading…</p>
        ) : interTeamOutcomeBucket && interTeamOutcomeList.error ? (
          <p role="alert" className="px-6 py-10 text-center text-sm text-rose-600">{interTeamOutcomeList.error}</p>
        ) : list.error ? (
          <p className="px-6 py-10 text-center text-sm text-rose-600">{list.error}</p>
        ) : (
          <>
            {activeTab === 'summary' && (
              <BoardSummarySection
                summary={summaryData}
                heading="Task overview"
                subtitle={`${departmentName} · ${MODE_LABEL[mode]}`}
              />
            )}

            {activeTab === 'board' && (
              <BoardKanbanView
                items={filtered}
                onOpen={setOpenId}
                emptyDescription="No tasks match your current filters."
              />
            )}

            {activeTab === 'calendar' && (
              <BoardCalendarView
                items={filtered}
                monthCursor={monthCursor}
                onChangeMonth={setMonthCursor}
                onOpen={setOpenId}
              />
            )}

            {activeTab === 'schedule' && (
              <RecurringScheduleTab scope={scope} onChanged={refresh} />
            )}

            {(activeTab === 'backlog' ||
              activeTab === 'list' ||
              activeTab === 'external' ||
              activeTab === 'review' ||
              activeTab === 'submitted' ||
              activeTab === 'completed') && (
              <HrmsBoardTable
                view={activeTab}
                items={filtered}
                totalCount={tabBaseItems.length}
                employees={selfAssignOnly ? teamEmployees.filter((employee) => employee.id === user?.employee_id) : teamEmployees}
                reporters={reporterOptions}
                groupBy={groupBy}
                currentEmployeeId={user?.employee_id}
                selfAssignOnly={selfAssignOnly}
                canEditTask={canEditRow}
                canDeleteTask={(task) => Boolean(user?.id && task.created_by_user_id === user.id)}
                busy={list.loading}
                recurring={mode === 'recurring'}
                canReviewRecurring={isAdmin || scope === 'team'}
                onOpenTask={setOpenId}
                onChanged={refresh}
                onRefresh={refresh}
                onCreateTask={activeTab === 'list' && canCreateTask && mode !== 'interteam' && checkedIn ? () => setCreating(true) : undefined}
                onQuickInlineCreate={
                  activeTab === 'list' && canCreateQuickInline && mode !== 'interteam' && checkedIn
                    ? async (draft: QuickInlineTaskInput) => {
                        const today = new Date().toISOString().slice(0, 10)
                        const assigned_to_employee_id = selfAssignOnly
                          ? user.employee_id ?? null
                          : draft.assigned_to_employee_id
                        if (mode === 'recurring') {
                          await taskService.createRecurring({
                            task_name: draft.task_name,
                            department_id: profile.data?.department_id ?? undefined,
                            reporter_user_id: draft.reporter_user_id,
                            priority: draft.priority,
                            due_date: draft.due_date,
                            due_time: draft.due_time,
                            allotted_time: draft.allotted_time,
                            assigned_to_employee_id,
                            workspace_scope: scope,
                            start_date: today,
                            weekdays: [0, 1, 2, 3, 4, 5, 6],
                          })
                        } else {
                          await taskService.create({
                            task_name: draft.task_name,
                            department_id: profile.data?.department_id ?? undefined,
                            assigned_to_employee_id,
                            reporter_user_id: draft.reporter_user_id,
                            priority: draft.priority,
                            due_date: draft.due_date,
                            due_time: draft.due_time,
                            allotted_time: draft.allotted_time,
                            workspace_scope: scope,
                          })
                        }
                        refresh()
                      }
                    : undefined
                }
              />
            )}

            {activeTab === 'trello' && (
              <TrelloView
                tasks={filtered}
                projects={projectCatalog.data?.map((project) => project.project_name) ?? []}
                {...trelloProjectDeletion(projectCatalog.data ?? undefined, user, refresh)}
                onOpen={setOpenId}
                showAssignee
                onAddCard={
                  canCreateQuickInline && mode !== 'interteam' && checkedIn
                    ? async (project, title) => {
                        const assigned_to_employee_id = ['EMPLOYEE', 'CONSULTANT', 'TEAM_LEAD'].includes(user?.role ?? '') ? user?.employee_id ?? null : null
                        if (mode === 'recurring') {
                          await taskService.createRecurring({
                            task_name: title,
                            department_id: profile.data?.department_id ?? undefined,
                            project_name: project,
                            assigned_to_employee_id,
                            reporter_user_id: null,
                            priority: 'MEDIUM',
                            allotted_time: 1,
                            start_date: new Date().toISOString().slice(0, 10),
                            weekdays: [0, 1, 2, 3, 4, 5, 6],
                          })
                        } else {
                          await taskService.create({
                            task_name: title,
                            department_id: profile.data?.department_id ?? undefined,
                            project_name: project,
                            assigned_to_employee_id,
                            reporter_user_id: null,
                            priority: 'MEDIUM',
                          })
                        }
                        refresh()
                      }
                    : undefined
                }
                onCreateProject={
                  canManageTeam && mode !== 'interteam'
                    ? async (name) => {
                        await taskService.createProject({
                          project_name: name,
                          department_id: profile.data?.department_id ?? undefined,
                          mode: mode === 'recurring' ? 'RECURRING' : 'NORMAL',
                        })
                        projectCatalog.reload()
                      }
                    : undefined
                }
              />
            )}
          </>
        )}

        {openId && (
          <TaskDetailModal taskId={openId} onClose={() => setOpenId(null)} onChanged={refresh} onEdit={(task) => { setOpenId(null); setEditingTask(task) }} />
        )}

        {editingTask && (
          <TaskFormModal
            task={editingTask}
            recurring={mode === 'recurring'}
            onClose={() => setEditingTask(null)}
            onSaved={() => { setEditingTask(null); refresh(); setNotice('Task updated successfully') }}
          />
        )}

        {creatingInterTeam && (
          <InterTeamCreateModal
            departmentId={profile.data?.department_id ?? null}
            scope={scope}
            peopleDepartmentId={user?.role === 'TEAM_LEAD' ? profile.data?.department_id ?? undefined : undefined}
            onClose={() => setCreatingInterTeam(false)}
            onCreated={(message) => {
              setCreatingInterTeam(false)
              setNotice(message)
              refresh()
            }}
          />
        )}

        {creating && (
          <TaskFormModal
            defaults={{
              department_id: profile.data?.department_id ?? undefined,
              project_name: creatingProject,
              assigned_to_employee_id: user?.employee_id ?? undefined,
            }}
            extraEmployees={profile.data ? [profile.data] : []}
            recurring={mode === 'recurring'}
            selfAssignOnly={selfAssignOnly}
            workspaceScope={scope}
            onClose={() => {
              setCreating(false)
              setCreatingProject('')
            }}
            onSaved={() => {
              setCreating(false)
              setCreatingProject('')
              refresh()
              setNotice(mode === 'recurring' ? 'Recurring task created successfully' : 'Task created successfully')
            }}
          />
        )}
      </div>
    </div>
  )
}
