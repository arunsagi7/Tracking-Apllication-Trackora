import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ClipboardList, Repeat2, Table2, Users } from 'lucide-react'
import { HrmsSpinner } from '@/components/taskManagement/HrmsSpinner'
import { HrmsBoardTable, type HrmsGroupBy, type ReporterOption } from '@/components/tasks/HrmsBoardTable'
import { BoardToolbar } from '@/components/tasks/TaskBoardPrimitives'
import { useRemote } from '@/hooks/useRemote'
import { employeeService } from '@/services/employeeService'
import { taskService } from '@/services/taskService'
import { useAuthStore } from '@/stores/authStore'
import type { TaskPriority, TaskStatus } from '@/types/task'
import { cn } from '@/utils/cn'
import { taskCodeLabel } from '@/utils/task'

type RequestMode = 'normal' | 'recurring' | 'interteam'

const MODE_LABEL: Record<RequestMode, string> = {
  normal: 'Normal Mode',
  recurring: 'Recurring Mode',
  interteam: 'Inter-Team Mode',
}

/**
 * HRMS "Requests From Other Department": tasks another department created for this department's people.
 * Admins see every pending request; a team lead sees the ones routed to them. Rows are read-only: the
 * reviewer may only reassign (to the task department's own employees), approve or reject. An approved
 * task then shows in the assignee's External tab.
 */
export function DepartmentRequestsBoard({
  departmentId,
  onChanged,
}: {
  /** Team leads: their own department. Admins: leave empty to see every department. */
  departmentId?: string
  onChanged?: () => void
}) {
  const currentUser = useAuthStore((s) => s.user)
  const isTeamLead = currentUser?.role === 'TEAM_LEAD'
  const [params, setParams] = useSearchParams()
  const mode: RequestMode =
    params.get('mode') === 'recurring' ? 'recurring' : params.get('mode') === 'interteam' ? 'interteam' : 'normal'
  const [query, setQuery] = useState('')
  const [assignee, setAssignee] = useState('ALL')
  const [filterReporter, setFilterReporter] = useState('ALL')
  const [filterPriority, setFilterPriority] = useState<TaskPriority | 'ALL'>('ALL')
  const [filterStartDate, setFilterStartDate] = useState('')
  const [filterStatus, setFilterStatus] = useState<TaskStatus | 'ALL'>('ALL')
  const [groupBy, setGroupBy] = useState<HrmsGroupBy>('none')

  const ready = !isTeamLead || Boolean(departmentId)
  const list = useRemote(
    `department-requests-${mode}-${departmentId ?? 'all'}`,
    () =>
      taskService.workspace({
        scope: 'department_requests',
        mode,
        request_status: 'pending',
        ...(isTeamLead ? { department_id: departmentId } : {}),
      }),
    ready,
  )
  const orgEmployees = useRemote('department-requests-employees', async () => {
    const first = await employeeService.list({ page: 1, page_size: 100 })
    const records = [...first.items]
    for (let page = 2; page <= first.pages; page += 1) {
      records.push(...(await employeeService.list({ page, page_size: 100 })).items)
    }
    return records
  })

  const items = useMemo(() => list.data ?? [], [list.data])
  const assignees = useMemo(() => {
    const byId = new Map<string, string>()
    for (const t of items) {
      if (t.assigned_to_employee_id) byId.set(t.assigned_to_employee_id, t.assignee_name || 'Member')
    }
    return Array.from(byId, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
  }, [items])
  const reporters = useMemo<ReporterOption[]>(() => {
    const byId = new Map<string, ReporterOption>()
    for (const t of items) {
      if (t.reporter_user_id && !byId.has(t.reporter_user_id)) {
        byId.set(t.reporter_user_id, {
          id: t.reporter_user_id,
          name: t.reporter_name || 'Reporter',
          isMe: t.reporter_user_id === currentUser?.id,
        })
      }
    }
    return Array.from(byId.values())
  }, [items, currentUser?.id])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items.filter(
      (t) =>
        (assignee === 'ALL' || t.assigned_to_employee_id === assignee) &&
        (filterReporter === 'ALL' ||
          (filterReporter === 'MINE' ? t.reporter_user_id === currentUser?.id : t.reporter_user_id === filterReporter)) &&
        (filterStatus === 'ALL' || t.status === filterStatus) &&
        (filterPriority === 'ALL' || t.priority === filterPriority) &&
        (!filterStartDate || t.start_date?.slice(0, 10) === filterStartDate) &&
        (q === '' ||
          t.task_name.toLowerCase().includes(q) ||
          taskCodeLabel(t).toLowerCase().includes(q) ||
          t.assignee_name.toLowerCase().includes(q) ||
          (t.reporter_name ?? '').toLowerCase().includes(q)),
    )
  }, [items, query, assignee, filterReporter, filterStatus, filterPriority, filterStartDate, currentUser?.id])

  const switchMode = (next: RequestMode) => {
    const nextParams = new URLSearchParams(params)
    nextParams.set('mode', next)
    setParams(nextParams, { replace: true })
  }
  const refresh = () => {
    list.reload()
    onChanged?.()
  }

  return (
    <div className="task-form-typography task-trello-scroll w-full min-w-0 overflow-x-auto">
      <div className="min-h-[calc(100vh-14rem)] w-full space-y-5 rounded-xl bg-white p-5 md:p-7">
        <div className="flex flex-wrap items-center gap-3 text-sm text-ink-muted">
          <span>Spaces</span>
          <span>&gt;</span>
          <span
            className={cn(
              'rounded-md px-2.5 py-1 text-xs font-semibold',
              mode === 'normal' ? 'bg-blue-50 text-blue-700' : mode === 'recurring' ? 'bg-green-50 text-green-700' : 'bg-violet-50 text-violet-700',
            )}
          >
            {MODE_LABEL[mode]}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span
            className={cn(
              'grid h-10 w-10 place-items-center rounded-xl text-white shadow-sm',
              mode === 'recurring' ? 'bg-emerald-500' : 'bg-[#D14E9A]',
            )}
          >
            {mode === 'recurring' ? <Repeat2 size={19} /> : <ClipboardList size={19} />}
          </span>
          <h1 className="text-xl font-bold text-[#172b4d]">
            {isTeamLead ? 'Pending Requests From Other Department' : 'Requests From Other Department'}
          </h1>
          <div className="inline-flex rounded-lg bg-slate-100 p-1" aria-label="Task mode">
            {(['normal', 'recurring', 'interteam'] as const).map((next) => (
              <button
                key={next}
                type="button"
                aria-pressed={mode === next}
                onClick={() => switchMode(next)}
                className={cn(
                  'rounded-md px-3 py-1.5 text-sm font-semibold transition-colors',
                  mode === next ? 'bg-[#D14E9A] text-white shadow-sm' : 'text-ink-muted hover:text-ink',
                )}
              >
                {next === 'normal' ? 'Normal Tasks' : next === 'recurring' ? 'Recurring Tasks' : 'Inter-Team Tasks'}
              </button>
            ))}
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">
            <Users size={14} />
            {assignees.length}
          </span>
        </div>

        <nav className="flex items-center gap-1 border-b border-line" aria-label="Board views">
          <span className="-mb-px flex items-center gap-2 border-b-2 border-[#D14E9A] px-4 py-2.5 text-sm font-medium text-[#D14E9A]">
            <Table2 size={16} aria-hidden /> List
          </span>
        </nav>

        <BoardToolbar
          query={query}
          onQueryChange={setQuery}
          assignees={assignees}
          assignee={assignee}
          onAssigneeChange={setAssignee}
          reporters={reporters}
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
          refreshing={list.loading}
          onRefresh={refresh}
          hasCurrentUser={Boolean(currentUser)}
        />

        {!ready || (list.loading && !list.data) ? (
          <div className="flex justify-center py-16">
            <HrmsSpinner tip="Loading requests..." />
          </div>
        ) : list.error ? (
          <p role="alert" className="py-10 text-center text-sm text-rose-600">
            {list.error}
          </p>
        ) : (
          <HrmsBoardTable
            view="department_requests"
            items={filtered}
            totalCount={items.length}
            employees={orgEmployees.data ?? []}
            reporters={reporters}
            groupBy={groupBy}
            currentEmployeeId={currentUser?.employee_id ?? null}
            onOpenTask={() => undefined}
            onChanged={refresh}
            onRefresh={refresh}
          />
        )}
      </div>
    </div>
  )
}
