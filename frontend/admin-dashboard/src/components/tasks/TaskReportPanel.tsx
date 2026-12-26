import { useState } from 'react'
import { Download, RefreshCw } from 'lucide-react'
import {
  DateRangeCalendarInput,
  FilterSelectDropdown,
} from '@/components/taskManagement/AllocationControls'
import { HrmsStatCard } from '@/components/taskManagement/HrmsStatCard'
import { HrmsSpinner } from '@/components/taskManagement/HrmsSpinner'
import {
  MyReportsPanel,
  PriorityPill,
  QualityPill,
  ReportPagination,
  StatusPill,
  TaskCodePill,
} from '@/components/tasks/TaskReportShared'
import { localIso } from '@/utils/allocationDates'
import { formatReportDate, formatReportHours } from '@/utils/taskReport'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { useAuthStore } from '@/stores/authStore'
import type { AdminReportTask, TaskPriority, TaskStatus } from '@/types/task'
import { TASK_PRIORITY_LABELS, TASK_STATUS_LABELS } from '@/utils/task'

const STATUS_OPTIONS = (Object.keys(TASK_STATUS_LABELS) as TaskStatus[]).map((value) => ({
  value,
  label: TASK_STATUS_LABELS[value],
}))

const PRIORITY_OPTIONS = (['LOW', 'MEDIUM', 'HIGH'] as TaskPriority[]).map((value) => ({
  value,
  label: TASK_PRIORITY_LABELS[value],
}))

function csvEscape(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? '' : String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function TaskReportPanel() {
  const role = useAuthStore((s) => s.user?.role)
  if (role === 'EMPLOYEE' || role === 'CONSULTANT' || role === 'ACCOUNTANT' || role === 'TEAM_LEAD') {
    return <MyReportsPanel />
  }
  return <AdminReportsPanel />
}

function AdminReportsPanel() {
  const [employeeId, setEmployeeId] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [priorityFilter, setPriorityFilter] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)

  const report = useRemote(
    `task-report-admin-${employeeId}-${statusFilter}-${priorityFilter}-${dateFrom}-${dateTo}`,
    () =>
      taskService.reportAdmin({
        employee_id: employeeId || undefined,
        status: statusFilter || undefined,
        priority: priorityFilter || undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
      }),
  )

  const data = report.data
  const tasks: AdminReportTask[] = data?.tasks ?? []
  const employeeOptions = (data?.employees ?? []).map((emp) => ({
    value: emp.id,
    label: emp.name,
  }))

  // A different filter or result size starts again from page 1.
  const scope = [employeeId, statusFilter, priorityFilter, dateFrom, dateTo, tasks.length].join('|')
  const [pagedScope, setPagedScope] = useState(scope)
  if (pagedScope !== scope) {
    setPagedScope(scope)
    setPage(1)
  }

  const paginatedTasks = tasks.slice((page - 1) * pageSize, page * pageSize)

  const handleExportCsv = () => {
    if (!data) return
    const headers = [
      'Task ID',
      'Task',
      'Assigned To',
      'Assigned By',
      'Priority',
      'Status',
      'Total Hours',
      'Allotted Hours',
      'Assigned Date',
      'Quality',
      'Rating',
    ]
    const lines = tasks.map((t) =>
      [
        t.task_code || t.sub_task_code || '',
        t.task_name,
        t.assigned_to_name ?? '',
        t.assigned_by_name ?? '',
        t.priority ?? '',
        t.status,
        t.total_time_taken,
        t.allotted_time ?? '',
        t.assigned_date ?? '',
        t.quality_of_task ?? '',
        t.rating ?? '',
      ]
        .map(csvEscape)
        .join(','),
    )
    const csv = [headers.join(','), ...lines].join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `task-report-${localIso(new Date())}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-[#D14E9A]">Reports &amp; Analytics</h1>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#6B7280]">
            Org-wide task performance and time tracking insights
          </p>
        </div>

        <button
          type="button"
          onClick={handleExportCsv}
          disabled={!data}
          className="inline-flex h-9 items-center gap-2 rounded-[10px] bg-[#D14E9A] px-4 text-xs font-bold text-white shadow-[0_4px_14px_rgba(209,78,154,0.28)] transition-colors hover:bg-[#B83681] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Download size={14} aria-hidden />
          <span>Export CSV</span>
        </button>
      </div>

      {report.error && (
        <div role="alert" className="rounded-[14px] border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {report.error}
        </div>
      )}

      {/* 3 KPI Stat Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <HrmsStatCard
          label="Total Tasks"
          value={report.loading && !data ? '—' : (data?.summary.total_tasks ?? 0)}
          changeLabel="Matching current filters"
        />
        <HrmsStatCard
          label="Completion Rate"
          value={report.loading && !data ? '—' : `${data?.summary.completion_rate ?? 0}%`}
          changeLabel="Of tasks in this report"
          tone="up"
        />
        <HrmsStatCard
          label="Overdue"
          value={report.loading && !data ? '—' : (data?.summary.overdue ?? 0)}
          changeLabel="Past due date, not completed"
          tone={(data?.summary.overdue ?? 0) > 0 ? 'down' : 'neutral'}
        />
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2.5">
        <FilterSelectDropdown
          value={employeeId}
          placeholder="Employee"
          options={employeeOptions}
          onChange={setEmployeeId}
          ariaLabel="Filter by employee"
          widthClassName="w-[170px]"
        />
        <FilterSelectDropdown
          value={statusFilter}
          placeholder="Status"
          options={STATUS_OPTIONS}
          onChange={setStatusFilter}
          ariaLabel="Filter by status"
          widthClassName="w-[160px]"
        />
        <FilterSelectDropdown
          value={priorityFilter}
          placeholder="Priority"
          options={PRIORITY_OPTIONS}
          onChange={setPriorityFilter}
          ariaLabel="Filter by priority"
          widthClassName="w-[140px]"
        />
        <DateRangeCalendarInput
          startDate={dateFrom}
          endDate={dateTo}
          onChange={(nextStart, nextEnd) => {
            setDateFrom(nextStart)
            setDateTo(nextEnd)
          }}
        />
        <button
          type="button"
          onClick={() => void report.reload()}
          className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#EAECEF] bg-white px-3.5 text-xs font-semibold text-[#D14E9A] shadow-sm transition-colors hover:border-[#D14E9A] hover:bg-[#FDF2F8]"
        >
          <RefreshCw size={13} className={report.loading ? 'animate-spin' : ''} />
          <span>Refresh</span>
        </button>

        <span className="ml-auto text-xs font-medium text-[#6B7280]">
          {tasks.length} tasks in this report
        </span>
      </div>

      {/* Task Table */}
      <div className="overflow-hidden rounded-[14px] border border-[#EAECEF] bg-white shadow-[0_2px_10px_rgba(209,78,154,0.04)]">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1040px] text-left text-xs" style={{ zoom: 0.9 }}>
            <thead className="border-b border-[#F1F5F9] bg-[#F8FAFC] text-[10.5px] font-bold uppercase tracking-wide text-[#64748B]">
              <tr>
                <th className="px-4 py-3">Task ID</th>
                <th className="px-4 py-3">Task</th>
                <th className="px-4 py-3">Assigned To</th>
                <th className="px-4 py-3">Assigned By</th>
                <th className="px-4 py-3">Priority</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Hours (Used/Allotted)</th>
                <th className="px-4 py-3">Assigned Date</th>
                <th className="px-4 py-3">Quality</th>
                <th className="px-4 py-3">Rating</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {report.loading ? (
                <tr>
                  <td colSpan={10} className="px-4 py-12 text-center">
                    <HrmsSpinner tip="Loading report..." />
                  </td>
                </tr>
              ) : paginatedTasks.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-12 text-center text-sm text-[#9CA3AF]">
                    No tasks match the current filters.
                  </td>
                </tr>
              ) : (
                paginatedTasks.map((task) => (
                  <tr key={task.id} className="hover:bg-[#FDF2F8]/40">
                    <td className="px-4 py-3">
                      <TaskCodePill code={task.task_code || task.sub_task_code || '—'} />
                    </td>
                    <td className="max-w-[240px] px-4 py-3 font-semibold text-[#1F2937]">
                      {task.task_name}
                    </td>
                    <td className="px-4 py-3 font-semibold text-[#1F2937]">
                      {task.assigned_to_name ?? <span className="font-normal text-[#9CA3AF]">Unassigned</span>}
                    </td>
                    <td className="px-4 py-3 text-[#6B7280]">{task.assigned_by_name ?? '—'}</td>
                    <td className="px-4 py-3"><PriorityPill priority={task.priority} /></td>
                    <td className="px-4 py-3"><StatusPill status={task.status} /></td>
                    <td className="px-4 py-3 tabular-nums text-[#374151]">
                      {formatReportHours(task.total_time_taken, task.allotted_time)}
                    </td>
                    <td className="px-4 py-3 text-[#6B7280]">{formatReportDate(task.assigned_date)}</td>
                    <td className="px-4 py-3"><QualityPill quality={task.quality_of_task} /></td>
                    <td className="px-4 py-3 tabular-nums text-[#374151]">
                      {task.rating == null ? '—' : `${task.rating}/5`}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <ReportPagination
          total={tasks.length}
          page={page}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      </div>
    </div>
  )
}
