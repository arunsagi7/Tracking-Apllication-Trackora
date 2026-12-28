import { type FormEvent, type ReactNode, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  ArrowDownUp, CalendarDays, CheckCircle2, ClipboardList, Columns3, FileCheck2, Layers, Link2,
  ListTodo, PieChart, Plus, RefreshCw, Search, Trash2, Upload, Inbox,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { ExpandableText } from '@/components/common/ExpandableText'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { HrmsSpinner } from '@/components/taskManagement/HrmsSpinner'
import { BulkUploadTasksModal } from '@/components/tasks/BulkUploadTasksModal'
import { TaskStatusBadge } from '@/components/tasks/TaskStatusBadge'
import {
  BoardView, CalendarView, PriorityPill, SummaryView, TrelloView,
} from '@/components/tasks/TaskViews'
import { taskService } from '@/services/taskService'
import { useAuthStore } from '@/stores/authStore'
import { toUserMessage } from '@/utils/apiError'
import { cn } from '@/utils/cn'
import { FINISHED_STATUSES, formatHours, taskCodeLabel, TASK_PRIORITY_LABELS, TASK_STATUS_LABELS, TASK_STATUS_ORDER } from '@/utils/task'
import {
  EMPTY_FILTERS, type GroupBy, daysLeft, groupTasks, matchesFilters, projectLabel, REVIEW_STATUSES, sortByDue,
  type TaskFilters,
} from '@/utils/taskWorkspace'
import type { EmployeeRecord } from '@/types/employee'
import type { Task, TaskPriority, TaskStatus } from '@/types/task'

export type WorkspaceRole = 'manager' | 'teamLead' | 'employee'

type Tab = 'summary' | 'backlog' | 'board' | 'calendar' | 'list' | 'review' | 'submitted' | 'completed' | 'trello'

const TAB_META: Record<Tab, { label: string; icon: LucideIcon }> = {
  list: { label: 'List', icon: ListTodo },
  board: { label: 'Board', icon: Columns3 },
  trello: { label: 'Trello', icon: Layers },
  calendar: { label: 'Calendar', icon: CalendarDays },
  backlog: { label: 'Backlog', icon: Inbox },
  review: { label: 'Review', icon: FileCheck2 },
  submitted: { label: 'Submitted', icon: FileCheck2 },
  completed: { label: 'Completed', icon: CheckCircle2 },
  summary: { label: 'Summary', icon: PieChart },
}

const MANAGER_TABS: Tab[] = ['summary', 'backlog', 'board', 'calendar', 'list', 'review', 'completed', 'trello']
const TEAM_LEAD_TABS: Tab[] = ['summary', 'backlog', 'board', 'calendar', 'list', 'completed', 'trello']
const EMPLOYEE_TABS: Tab[] = ['summary', 'backlog', 'board', 'calendar', 'list', 'completed', 'trello']

const SELECT = 'rounded-lg border border-line bg-white px-3 py-1.5 text-sm text-ink outline-none focus:border-brand-400'
const QUALITY_LABEL: Record<string, string> = {
  EXCELLENT: 'Excellent', GOOD: 'Good', NEEDS_IMPROVEMENT: 'Needs improvement', REWORK_NEEDED: 'Rework needed', REJECTED: 'Rejected',
}

interface Props {
  role: WorkspaceRole
  tasks: Task[]
  loading: boolean
  error: string | null
  onReload: () => void
  /** Opens the task's detail dialog (the page decides which dialog). */
  onOpen: (id: string) => void
  /** Manager only: active employees for quick add / bulk upload. */
  employees?: EmployeeRecord[]
  /** Manager only: open the full "New task" form, optionally pre-filled with a project. */
  onNewTask?: (defaults?: { project_name?: string; department_id?: string | null }) => void
  /** Extra per-row buttons (the employee's Start / Pause / Resume). */
  rowActions?: (task: Task) => ReactNode
  recurring?: boolean
}

function fullName(e: EmployeeRecord) {
  return `${e.first_name}${e.last_name ? ` ${e.last_name}` : ''}`
}

function daysToGo(task: Task): string {
  const days = daysLeft(task)
  if (days === null) return '—'
  if (days < 0) return `${Math.abs(days)} overdue`
  if (days === 0) return 'Today'
  return `${days} day${days === 1 ? '' : 's'}`
}

export function TaskWorkspace({ role, tasks, loading, error, onReload, onOpen, employees = [], onNewTask, rowActions }: Props) {
  const currentUser = useAuthStore((state) => state.user)
  const currentUserName = currentUser?.email.split('@')[0] || 'me'
  const isManager = role !== 'employee'
  const roleTabs = role === 'manager' ? MANAGER_TABS : role === 'teamLead' ? TEAM_LEAD_TABS : EMPLOYEE_TABS
  const tabs = roleTabs
  const [params, setParams] = useSearchParams()
  const requested = params.get('tab') as Tab | null
  const tab: Tab = requested && tabs.includes(requested) ? requested : role === 'manager' ? 'list' : 'summary'
  const setTab = (t: Tab) => {
    const next = new URLSearchParams(params)
    next.set('tab', t)
    next.delete('task')
    setParams(next, { replace: true })
  }

  const [filters, setFilters] = useState<TaskFilters>(() => ({ ...EMPTY_FILTERS }))
  const [groupBy, setGroupBy] = useState<GroupBy>('none')
  const [dueSort, setDueSort] = useState<'none' | 'asc' | 'desc'>('none')
  const [bulkOpen, setBulkOpen] = useState(false)
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<Task | null>(null)
  const [busy, setBusy] = useState(false)

  const setFilter = (patch: Partial<TaskFilters>) => setFilters((f) => ({ ...f, ...patch }))
  const filtersActive = Object.values(filters).some(Boolean)

  const assigneeOptions = useMemo(() => {
    const map = new Map<string, string>()
    tasks.forEach((t) => { if (t.assigned_to_employee_id) map.set(t.assigned_to_employee_id, t.assignee_name) })
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [tasks])
  const projectOptions = useMemo(
    () => [...new Set(tasks.map((t) => projectLabel(t.project_name)))].sort(),
    [tasks],
  )
  const currentUserId = currentUser?.id
  const reporterOptions = useMemo(() => {
    const map = new Map<string, string>()
    tasks.forEach((task) => {
      if (task.reporter_user_id) map.set(task.reporter_user_id, task.reporter_name || 'Reporter')
    })
    if (currentUserId) map.set(currentUserId, map.get(currentUserId) || currentUserName)
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [tasks, currentUserId, currentUserName])

  const filtered = useMemo(() => tasks.filter((t) => matchesFilters(t, filters, currentUser?.id)), [tasks, filters, currentUser?.id])
  const tabTasks = useMemo(() => {
    switch (tab) {
      case 'list': return filtered.filter((t) => !FINISHED_STATUSES.includes(t.status))
      case 'backlog': return filtered.filter((t) => t.status === 'NOT_STARTED' || t.status === 'ON_HOLD')
      case 'review':
      case 'submitted': return filtered.filter((t) => REVIEW_STATUSES.includes(t.status))
      case 'completed': return filtered.filter((t) => t.status === 'COMPLETED')
      default: return filtered
    }
  }, [tab, filtered])

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setActionError('Could not copy the link. Copy it from the address bar instead.')
    }
  }

  const confirmDelete = async () => {
    if (!deleting) return
    setBusy(true)
    setActionError(null)
    try {
      await taskService.remove(deleting.id)
      setDeleting(null)
      onReload()
    } catch (e) {
      setActionError(toUserMessage(e))
      setDeleting(null)
    } finally {
      setBusy(false)
    }
  }

  const isTable = tab === 'list' || tab === 'backlog' || tab === 'review' || tab === 'submitted' || tab === 'completed'

  return (
    <div className="space-y-4">
      {/* Tabs */}
      <div role="tablist" aria-label="Task views" className="flex gap-1 overflow-x-auto border-b border-line">
        {tabs.map((t) => {
          const { label, icon: Icon } = TAB_META[t]
          const active = t === tab
          return (
            <button
              key={t}
              role="tab"
              type="button"
              aria-selected={active}
              onClick={() => setTab(t)}
              className={cn(
                '-mb-px inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm transition-colors',
                active ? 'border-[#D14E9A] font-semibold text-[#D14E9A]' : 'border-transparent text-ink-muted hover:text-ink',
              )}
            >
              <Icon size={15} aria-hidden /> {label}
            </button>
          )
        })}
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative">
            <span className="sr-only">Search tasks</span>
            <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" aria-hidden />
            <input
              type="search"
              value={filters.search}
              onChange={(e) => setFilter({ search: e.target.value })}
              placeholder={isManager ? 'Search task, ID, assignee, reporter…' : 'Search task, ID, project…'}
              className="w-64 rounded-lg border border-line bg-white py-1.5 pl-8 pr-3 text-sm outline-none focus:border-brand-400"
            />
          </label>
          {isManager && (
            <select aria-label="Filter by assignee" className={SELECT} value={filters.assignee} onChange={(e) => setFilter({ assignee: e.target.value })}>
              <option value="">All assignees</option>
              {assigneeOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          )}
          <select aria-label="Filter by reporter" className={SELECT} value={filters.reporter} onChange={(e) => setFilter({ reporter: e.target.value })}>
            <option value="">All reporters</option>
            {currentUser?.id && <option value="MINE">Reported by me ({currentUserName})</option>}
            {reporterOptions.filter(([id]) => id !== currentUser?.id).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <select aria-label="Filter by project" className={SELECT} value={filters.project} onChange={(e) => setFilter({ project: e.target.value })}>
            <option value="">All projects</option>
            {projectOptions.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <select aria-label="Filter by priority" className={SELECT} value={filters.priority} onChange={(e) => setFilter({ priority: e.target.value as TaskPriority | '' })}>
            <option value="">All priorities</option>
            {(['HIGH', 'MEDIUM', 'LOW'] as TaskPriority[]).map((p) => <option key={p} value={p}>{TASK_PRIORITY_LABELS[p]}</option>)}
          </select>
          <select aria-label="Filter by status" className={SELECT} value={filters.status} onChange={(e) => setFilter({ status: e.target.value as TaskStatus | '' })}>
            <option value="">All statuses</option>
            {TASK_STATUS_ORDER.map((s) => <option key={s} value={s}>{TASK_STATUS_LABELS[s]}</option>)}
          </select>
          {isTable && (
            <select aria-label="Group by" className={SELECT} value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupBy)}>
              <option value="none">No grouping</option>
              <option value="status">Group by status</option>
              {isManager && <option value="assignee">Group by assignee</option>}
              <option value="priority">Group by priority</option>
              <option value="project">Group by project</option>
            </select>
          )}
          {isTable && (
            <label className={cn('inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-sm', filters.startDate ? 'border-[#D14E9A] bg-[#fff5fa] text-[#D14E9A]' : 'border-line bg-white text-ink-muted')}>
              <CalendarDays size={15} aria-hidden />
              <span className="whitespace-nowrap text-xs font-medium">Start date</span>
              <input type="date" aria-label="Filter tasks by start date" value={filters.startDate} onChange={(e) => setFilter({ startDate: e.target.value })} className="min-w-0 bg-transparent text-xs text-ink outline-none" />
              {filters.startDate && <button type="button" aria-label="Clear start date filter" onClick={() => setFilter({ startDate: '' })} className="rounded p-0.5 hover:bg-white"><span aria-hidden>×</span></button>}
            </label>
          )}
          {filtersActive && (
            <button type="button" className="text-sm text-brand-700 hover:underline" onClick={() => setFilters(EMPTY_FILTERS)}>Clear filters</button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => void copyLink()} title="Copy a link to this view">
            <Link2 size={15} aria-hidden /> {copied ? 'Copied!' : 'Share'}
          </Button>
          <Button variant="secondary" onClick={onReload} aria-label="Refresh tasks" title="Refresh tasks">
            <RefreshCw size={15} aria-hidden className={cn(loading && 'animate-spin')} />
          </Button>
          {isManager && (
            <Button variant="secondary" onClick={() => setBulkOpen(true)}>
              <Upload size={15} aria-hidden /> Bulk upload
            </Button>
          )}
        </div>
      </div>

      {actionError && <p role="alert" className="text-sm text-rose-600">{actionError}</p>}

      {loading ? (
        <Card><div className="flex justify-center py-12"><HrmsSpinner tip="Loading tasks..." /></div></Card>
      ) : error ? (
        <Card><p className="px-6 py-10 text-center text-sm text-rose-600">{error}</p></Card>
      ) : tab === 'board' ? (
        <BoardView tasks={tabTasks} onOpen={onOpen} showAssignee={isManager} />
      ) : tab === 'trello' ? (
        <TrelloView tasks={tabTasks} onOpen={onOpen} showAssignee={isManager} onAddCard={isManager ? async (project, title) => {
          await taskService.create({ task_name: title, project_name: project, priority: 'MEDIUM', assigned_to_employee_id: role === 'teamLead' ? currentUser?.employee_id ?? null : null })
          onReload()
        } : undefined} />
      ) : tab === 'calendar' ? (
        <CalendarView tasks={tabTasks} onOpen={onOpen} />
      ) : tab === 'summary' ? (
        <SummaryView tasks={tabTasks} showAssignee={isManager} />
      ) : (
        <TaskTable
          tab={tab}
          tasks={tabTasks}
          groupBy={groupBy}
          dueSort={dueSort}
          onToggleDueSort={() => setDueSort((s) => (s === 'none' ? 'asc' : s === 'asc' ? 'desc' : 'none'))}
          isManager={isManager}
          onOpen={onOpen}
          rowActions={rowActions}
          onDelete={isManager ? setDeleting : undefined}
          quickAdd={isManager && tab === 'list' && quickAddOpen ? <QuickAddRow employees={employees} defaultAssigneeId={role === 'teamLead' ? currentUser?.employee_id ?? undefined : undefined} onCreated={() => { setQuickAddOpen(false); onReload() }} /> : null}
          listFooter={isManager && tab === 'list' ? <div className="flex items-center gap-4 border-t border-line px-4 py-3">
            <Button variant="primary" className="!bg-[#D14E9A] hover:!bg-[#B83681]" onClick={() => onNewTask?.()}><Plus size={14} aria-hidden /> Create Task</Button>
            <button type="button" className="text-sm font-medium text-blue-700 hover:underline" onClick={() => setQuickAddOpen((open) => !open)}>{quickAddOpen ? 'Cancel Quick Inline' : '+ Quick Inline'}</button>
          </div> : null}
          emptyHint={filtersActive ? 'No tasks match these filters.' : undefined}
        />
      )}

      {bulkOpen && <BulkUploadTasksModal employees={employees} onClose={() => setBulkOpen(false)} onDone={onReload} />}

      {deleting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4">
          <div role="alertdialog" aria-modal="true" aria-label="Delete task" className="w-full max-w-md rounded-2xl bg-white p-6 shadow-pop">
            <h2 className="text-lg font-semibold text-ink">Delete task?</h2>
            <p className="mt-2 text-sm text-ink-muted">
              “{deleting.task_name}” ({taskCodeLabel(deleting)}) will be removed permanently with its comments and attachments. This cannot be undone.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setDeleting(null)} disabled={busy}>Keep task</Button>
              <Button variant="primary" className="bg-rose-600 hover:bg-rose-700" onClick={() => void confirmDelete()} disabled={busy}>
                {busy ? 'Deleting…' : 'Delete'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ---- table views ---------------------------------------------------------------------------------

function TaskTable({
  tab, tasks, groupBy, dueSort, onToggleDueSort, isManager, onOpen, rowActions, onDelete, quickAdd, listFooter, emptyHint,
}: {
  tab: Tab
  tasks: Task[]
  groupBy: GroupBy
  dueSort: 'none' | 'asc' | 'desc'
  onToggleDueSort: () => void
  isManager: boolean
  onOpen: (id: string) => void
  rowActions?: (task: Task) => ReactNode
  onDelete?: (task: Task) => void
  quickAdd: ReactNode
  listFooter: ReactNode
  emptyHint?: string
}) {
  const sorted = dueSort === 'none' ? tasks : sortByDue(tasks, dueSort)
  const groups = groupTasks(sorted, groupBy)
  const isReview = tab === 'review' || tab === 'submitted'
  const isDone = tab === 'completed'
  const cols = 38 + (isReview ? 2 : 0) + (isDone ? 3 : 0)
  const empty =
    emptyHint ?? (tab === 'review' ? 'Nothing waiting for review.'
      : tab === 'submitted' ? 'You have no tasks waiting for review.'
        : tab === 'completed' ? 'No completed tasks yet.'
          : tab === 'backlog' ? (isManager ? 'No unassigned tasks in the backlog.' : 'No tasks are waiting in your backlog.')
            : isManager ? 'Create a task to assign work to your team.' : 'Tasks assigned to you will appear here.')

  return (
    <Card>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[#F3E8EE] bg-[#FFFBFE] text-left text-[11px] uppercase tracking-wide text-ink-faint">
              <th className="px-4 py-3 font-medium">Task ID</th>
              <th className="px-4 py-3 font-medium">Sub Task ID</th>
              <th className="px-4 py-3 font-medium">Task</th>
              <th className="px-4 py-3 font-medium">Assignee</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Priority</th>
              <th className="px-4 py-3 font-medium">Reporter</th>
              <th className="px-4 py-3 font-medium">Created By</th>
              <th className="px-4 py-3 font-medium">
                <button type="button" onClick={onToggleDueSort} className="inline-flex items-center gap-1 uppercase hover:text-ink" title="Sort by days remaining">
                  Due Date &amp; Deadline <ArrowDownUp size={12} aria-hidden />{dueSort !== 'none' && <span className="normal-case">({dueSort === 'asc' ? 'soonest' : 'latest'})</span>}
                </button>
              </th>
              <th className="px-4 py-3 font-medium">Days To Go</th>
              <th className="px-4 py-3 font-medium">Allotted Time</th>
              <th className="px-4 py-3 font-medium">Department</th>
              <th className="px-4 py-3 font-medium">Task Details</th>
              <th className="px-4 py-3 font-medium">Assigned Date</th>
              <th className="px-4 py-3 font-medium">Start Date</th>
              <th className="px-4 py-3 font-medium">Due Time</th>
              <th className="px-4 py-3 font-medium">Status Before Hold</th>
              <th className="px-4 py-3 font-medium">Total Time</th>
              <th className="px-4 py-3 font-medium">Remaining / Over</th>
              <th className="px-4 py-3 font-medium">Request Status</th>
              <th className="px-4 py-3 font-medium">Request Recipient</th>
              <th className="px-4 py-3 font-medium">Request Decided By</th>
              <th className="px-4 py-3 font-medium">Request Decided At</th>
              <th className="px-4 py-3 font-medium">Task Sheet Link</th>
              <th className="px-4 py-3 font-medium">Employee Remarks</th>
              <th className="px-4 py-3 font-medium">Quality</th>
              <th className="px-4 py-3 font-medium">Rating</th>
              <th className="px-4 py-3 font-medium">Admin Remarks</th>
              <th className="px-4 py-3 font-medium">Reviewed At</th>
              <th className="px-4 py-3 font-medium">Reviewed By</th>
              <th className="px-4 py-3 font-medium">Rework Count</th>
              <th className="px-4 py-3 font-medium">Cancel Reason</th>
              <th className="px-4 py-3 font-medium">Creation Attachments</th>
              <th className="px-4 py-3 font-medium">Recurring Source</th>
              <th className="px-4 py-3 font-medium">Generated For</th>
              <th className="px-4 py-3 font-medium">Last Activity</th>
              <th className="px-4 py-3 font-medium">Created At</th>
              <th className="px-4 py-3 font-medium">Updated At</th>
              {isReview && <><th className="px-4 py-3 font-medium">Submitted</th><th className="px-4 py-3 font-medium">Work link / notes</th></>}
              {isDone && <><th className="px-4 py-3 font-medium">Quality</th><th className="px-4 py-3 font-medium">Rating</th><th className="px-4 py-3 font-medium">Reviewer notes</th></>}
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {quickAdd}
            {tasks.length === 0 ? (
              <tr>
                <td colSpan={cols + 1}>
                  <EmptyState icon={ClipboardList} title="No tasks" description={empty} />
                </td>
              </tr>
            ) : groups.map((g) => (
              <GroupRows key={g.key || 'all'} group={g} groupBy={groupBy} cols={cols + 1}>
                {g.tasks.map((t) => (
                  <tr key={t.id} className="border-b border-line/70 last:border-0 hover:bg-slate-50/60">
                    <td className="px-4 py-3 font-mono text-xs text-ink-muted">{taskCodeLabel(t)}</td>
                    <td className="px-4 py-3 font-mono text-xs text-ink-muted">{t.sub_task_code ?? '—'}</td>
                    <td className="px-4 py-3">
                      <button type="button" className="text-left text-ink hover:text-brand-700" onClick={() => onOpen(t.id)}>{t.task_name}</button>
                      <p className="text-xs text-ink-faint">{projectLabel(t.project_name)}</p>
                    </td>
                    <td className="px-4 py-3 text-ink-muted">{t.assignee_name || 'Unassigned'}</td>
                    <td className="px-4 py-3"><TaskStatusBadge status={t.status} /></td>
                    <td className="px-4 py-3"><PriorityPill priority={t.priority} /></td>
                    <td className="px-4 py-3 text-ink-muted">{t.reporter_name ?? '—'}</td>
                    <td className="px-4 py-3 text-ink-muted">{t.assigned_by_name ?? '—'}</td>
                    <td className="px-4 py-3 text-ink-muted">{t.due_date ? `${t.due_date}${t.due_time ? ` ${t.due_time.slice(0, 5)}` : ''}` : '—'}</td>
                    <td className="px-4 py-3 text-ink-muted">{daysToGo(t)}</td>
                    <td className="px-4 py-3 text-ink-muted">{t.allotted_time != null ? formatHours(t.allotted_time) : '—'}</td>
                    <td className="px-4 py-3 text-ink-muted">{t.department_name || t.department || '—'}</td>
                    <td className="max-w-xs px-4 py-3 text-xs text-ink-muted"><span className="line-clamp-3 whitespace-pre-wrap">{t.task_details || '—'}</span></td>
                    <td className="px-4 py-3 text-ink-muted">{t.assigned_date?.slice(0, 10) || '—'}</td>
                    <td className="px-4 py-3 text-ink-muted">{t.start_date?.slice(0, 10) || '—'}</td>
                    <td className="px-4 py-3 text-ink-muted">{t.due_time?.slice(0, 5) || '—'}</td>
                    <td className="px-4 py-3 text-ink-muted">{t.status_before_hold?.replace(/_/g, ' ') || '—'}</td>
                    <td className="px-4 py-3 text-ink-muted">{formatHours(t.total_time_taken)}</td>
                    <td className="px-4 py-3 text-ink-muted">{formatHours(t.remaining_or_over_time)}</td>
                    <td className="px-4 py-3 text-ink-muted">{t.department_request_status || '—'}</td>
                    <td className="px-4 py-3 text-ink-muted">{t.department_request_recipient_employee_id || '—'}</td>
                    <td className="px-4 py-3 text-ink-muted">{t.department_request_decided_by_user_id || '—'}</td>
                    <td className="px-4 py-3 text-ink-muted">{t.department_request_decided_at?.slice(0, 16).replace('T', ' ') || '—'}</td>
                    <td className="max-w-xs truncate px-4 py-3 text-xs text-ink-muted">{t.task_sheet_link ? <a href={t.task_sheet_link} target="_blank" rel="noreferrer" className="text-[#B83681] underline">Open submission</a> : '—'}</td>
                    <td className="max-w-xs px-4 py-3 text-xs text-ink-muted"><ExpandableText text={t.employee_remarks} /></td>
                    <td className="px-4 py-3 text-ink-muted">{t.quality_of_task || '—'}</td>
                    <td className="px-4 py-3 text-ink-muted">{t.rating ?? '—'}</td>
                    <td className="max-w-xs px-4 py-3 text-xs text-ink-muted"><ExpandableText text={t.admin_remarks} /></td>
                    <td className="px-4 py-3 text-ink-muted">{t.reviewed_date?.slice(0, 16).replace('T', ' ') || '—'}</td>
                    <td className="px-4 py-3 text-ink-muted">{t.reviewed_by_user_id || '—'}</td>
                    <td className="px-4 py-3 text-ink-muted">{t.rework_count}</td>
                    <td className="max-w-xs truncate px-4 py-3 text-xs text-ink-muted">{t.cancel_reason || '—'}</td>
                    <td className="px-4 py-3 text-ink-muted">{t.task_creation_attachments?.length ?? 0}</td>
                    <td className="px-4 py-3 text-ink-muted">{t.recurring_source_id || '—'}</td>
                    <td className="px-4 py-3 text-ink-muted">{t.generated_for_date?.slice(0, 10) || '—'}</td>
                    <td className="px-4 py-3 text-ink-muted">{t.last_activity?.slice(0, 16).replace('T', ' ') || '—'}</td>
                    <td className="px-4 py-3 text-ink-muted">{t.created_at?.slice(0, 10) || '—'}</td>
                    <td className="px-4 py-3 text-ink-muted">{t.updated_at?.slice(0, 10) || '—'}</td>
                    {isReview && (
                      <>
                        <td className="px-4 py-3 text-ink-muted">{t.submitted_date ? t.submitted_date.slice(0, 10) : '—'}</td>
                        <td className="max-w-xs px-4 py-3 text-xs text-ink-muted">
                          {t.task_sheet_link && /^https?:\/\//i.test(t.task_sheet_link)
                            ? <a href={t.task_sheet_link} target="_blank" rel="noopener noreferrer" className="block truncate text-brand-700 hover:underline">{t.task_sheet_link}</a>
                            : t.task_sheet_link && <span className="block truncate">{t.task_sheet_link}</span>}
                          {t.employee_remarks && <ExpandableText text={t.employee_remarks} />}
                          {!t.task_sheet_link && !t.employee_remarks && '—'}
                        </td>
                      </>
                    )}
                    {isDone && (
                      <>
                        <td className="px-4 py-3 text-ink-muted">{t.quality_of_task ? QUALITY_LABEL[t.quality_of_task] : '—'}</td>
                        <td className="px-4 py-3 text-ink-muted">{t.rating != null ? `${t.rating}/5` : '—'}</td>
                        <td className="max-w-xs truncate px-4 py-3 text-xs text-ink-muted">{t.admin_remarks || '—'}</td>
                      </>
                    )}
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-2">
                        {rowActions?.(t)}
                        <Button variant="secondary" onClick={() => onOpen(t.id)}>{tab === 'review' ? 'Review' : 'Open'}</Button>
                        {onDelete && (
                          <Button
                            variant="secondary"
                            className="px-2.5 text-rose-600"
                            aria-label={`Delete ${t.task_name}`}
                            title={t.total_time_taken > 0 ? 'Time is logged on this task — cancel it instead' : 'Delete task'}
                            disabled={t.total_time_taken > 0}
                            onClick={() => onDelete(t)}
                          >
                            <Trash2 size={14} aria-hidden />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </GroupRows>
            ))}
          </tbody>
        </table>
      </div>
      {listFooter}
    </Card>
  )
}

function GroupRows({ group, groupBy, cols, children }: { group: { key: string; tasks: Task[] }; groupBy: GroupBy; cols: number; children: ReactNode }) {
  if (groupBy === 'none') return <>{children}</>
  return (
    <>
      <tr className="bg-slate-50">
        <td colSpan={cols} className="px-4 py-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">
          {group.key} <span className="ml-1 font-normal normal-case text-ink-faint">({group.tasks.length})</span>
        </td>
      </tr>
      {children}
    </>
  )
}

function QuickAddRow({ employees, defaultAssigneeId, onCreated }: { employees: EmployeeRecord[]; defaultAssigneeId?: string; onCreated: () => void }) {
  const [name, setName] = useState('')
  const [assignee, setAssignee] = useState(defaultAssigneeId ?? '')
  const [priority, setPriority] = useState<TaskPriority>('MEDIUM')
  const [due, setDue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const active = employees.filter((e) => e.employment_status !== 'INACTIVE')

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!name.trim()) return
    if (!assignee) { setError('Choose who this task is for.'); return }
    setBusy(true)
    try {
      await taskService.create({ task_name: name.trim(), assigned_to_employee_id: assignee, priority, due_date: due || null })
      setName('')
      setAssignee(defaultAssigneeId ?? '')
      setDue('')
      onCreated()
    } catch (err) {
      setError(toUserMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <tr className="border-b border-line bg-brand-50/40">
      <td colSpan={39} className="px-4 py-2">
        <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => void submit(e)} aria-label="Quick add task">
          <input
            aria-label="New task name"
            value={name}
            maxLength={255}
            onChange={(e) => setName(e.target.value)}
            placeholder="What needs to be done? (press Enter to create)"
            className="min-w-64 flex-1 rounded-lg border border-line bg-white px-3 py-1.5 text-sm outline-none focus:border-[#D14E9A]"
          />
          <select aria-label="New task assignee" className={SELECT} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">Assignee…</option>
            {active.map((e) => <option key={e.id} value={e.id}>{fullName(e)} ({e.employee_code})</option>)}
          </select>
          <select aria-label="New task priority" className={SELECT} value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)}>
            {(['HIGH', 'MEDIUM', 'LOW'] as TaskPriority[]).map((p) => <option key={p} value={p}>{TASK_PRIORITY_LABELS[p]}</option>)}
          </select>
          <input aria-label="New task due date" type="date" className={SELECT} value={due} onChange={(e) => setDue(e.target.value)} />
          <Button type="submit" variant="primary" className="!bg-[#D14E9A] hover:!bg-[#B83681]" disabled={busy || !name.trim()}>
            <Plus size={14} aria-hidden /> {busy ? 'Adding…' : 'Add'}
          </Button>
          {error && <span className="text-xs text-rose-600">{error}</span>}
        </form>
      </td>
    </tr>
  )
}
