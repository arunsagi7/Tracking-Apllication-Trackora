import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react'
import { HrmsStatCard } from '@/components/taskManagement/HrmsStatCard'
import { HrmsSpinner } from '@/components/taskManagement/HrmsSpinner'
import { formatDisplayDate } from '@/components/taskManagement/AllocationControls'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import type { TaskPriority, TaskQuality, TaskStatus } from '@/types/task'
import { TASK_PRIORITY_LABELS, TASK_STATUS_LABELS } from '@/utils/task'

export function TaskCodePill({ code }: { code: string }) {
  return (
    <span className="inline-block whitespace-nowrap rounded-md border border-[#3B82F6] bg-[#EFF6FF] px-2.5 py-0.5 text-[11px] font-bold text-[#2563EB]">
      {code}
    </span>
  )
}

export function PriorityPill({ priority }: { priority: TaskPriority | null | undefined }) {
  if (!priority) return <span className="text-xs text-[#9CA3AF]">—</span>
  const cls =
    priority === 'LOW'
      ? 'bg-emerald-50 text-emerald-700'
      : priority === 'HIGH'
        ? 'bg-amber-50 text-amber-700'
        : 'bg-sky-50 text-sky-700'
  return (
    <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold ${cls}`}>
      {TASK_PRIORITY_LABELS[priority] ?? priority}
    </span>
  )
}

export function StatusPill({ status }: { status: TaskStatus }) {
  const cls =
    status === 'COMPLETED'
      ? 'bg-emerald-50 text-emerald-700'
      : status === 'IN_PROGRESS'
        ? 'bg-sky-50 text-sky-700'
        : status === 'PAUSED' || status === 'RESUBMITTED' || status === 'ON_HOLD'
          ? 'bg-amber-50 text-amber-700'
          : status === 'SUBMITTED'
            ? 'bg-purple-50 text-purple-700'
            : status === 'REWORK_NEEDED'
              ? 'bg-[#FDF2F8] text-[#D14E9A]'
              : status === 'CANCELLED'
                ? 'bg-rose-50 text-rose-700'
                : 'bg-slate-100 text-[#4B5563]'
  return (
    <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold ${cls}`}>
      {TASK_STATUS_LABELS[status] ?? status}
    </span>
  )
}

const QUALITY_LABELS: Record<TaskQuality, string> = {
  EXCELLENT: 'Excellent',
  GOOD: 'Good',
  NEEDS_IMPROVEMENT: 'Needs Improvement',
  REWORK_NEEDED: 'Rework Needed',
  REJECTED: 'Rejected',
}

export function QualityPill({ quality }: { quality: TaskQuality | null | undefined }) {
  if (!quality) return <span className="text-xs text-[#9CA3AF]">—</span>
  const cls =
    quality === 'EXCELLENT' || quality === 'GOOD'
      ? 'bg-emerald-50 text-emerald-700'
      : quality === 'NEEDS_IMPROVEMENT'
        ? 'bg-amber-50 text-amber-700'
        : 'bg-rose-50 text-rose-700'
  return (
    <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold ${cls}`}>
      {QUALITY_LABELS[quality] ?? quality.replaceAll('_', ' ')}
    </span>
  )
}

export function formatReportHours(used: number, allotted: number | null | undefined): string {
  const usedStr = Number(used || 0).toFixed(2)
  const allottedStr = allotted == null ? '—' : Number(allotted).toFixed(2)
  return `${usedStr} / ${allottedStr}`
}

export function formatReportDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  return formatDisplayDate(iso)
}

export function ReportPagination({
  total,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
}: {
  total: number
  page: number
  pageSize: number
  onPageChange: (nextPage: number) => void
  onPageSizeChange: (nextSize: number) => void
}) {
  if (total === 0) return null
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const safePage = Math.min(page, totalPages)
  const start = (safePage - 1) * pageSize + 1
  const end = Math.min(total, safePage * pageSize)

  const pageNumbers: number[] = []
  for (let i = 1; i <= totalPages; i += 1) {
    if (i === 1 || i === totalPages || Math.abs(i - safePage) <= 1) {
      pageNumbers.push(i)
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[#F1F5F9] bg-white px-5 py-3 text-xs text-[#6B7280]">
      <span>
        {start}–{end} of {total}
      </span>

      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label="Previous page"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          className="flex h-7 w-7 items-center justify-center rounded-lg text-[#4B5563] transition-colors hover:bg-[#FDF2F8] hover:text-[#D14E9A] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronLeft size={14} />
        </button>

        {pageNumbers.map((num, idx) => {
          const prev = pageNumbers[idx - 1]
          const showEllipsis = prev != null && num - prev > 1
          return (
            <span key={num} className="inline-flex items-center gap-1">
              {showEllipsis && <span className="px-1 text-[#9CA3AF]">…</span>}
              <button
                type="button"
                aria-current={num === safePage ? 'page' : undefined}
                onClick={() => onPageChange(num)}
                className={`flex h-7 min-w-[28px] items-center justify-center rounded-lg px-2 text-xs font-semibold transition-colors ${
                  num === safePage
                    ? 'bg-[#D14E9A] text-white shadow-sm'
                    : 'text-[#374151] hover:bg-[#FDF2F8] hover:text-[#D14E9A]'
                }`}
              >
                {num}
              </button>
            </span>
          )
        })}

        <button
          type="button"
          aria-label="Next page"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          className="flex h-7 w-7 items-center justify-center rounded-lg text-[#4B5563] transition-colors hover:bg-[#FDF2F8] hover:text-[#D14E9A] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronRight size={14} />
        </button>
      </div>

      <select
        aria-label="Rows per page"
        value={pageSize}
        onChange={(e) => {
          onPageSizeChange(Number(e.target.value))
          onPageChange(1)
        }}
        className="h-7 rounded-lg border border-[#EAECEF] bg-white px-2 text-xs font-medium text-[#374151] outline-none hover:border-[#D14E9A]"
      >
        {[10, 20, 50].map((opt) => (
          <option key={opt} value={opt}>
            {opt} / page
          </option>
        ))}
      </select>
    </div>
  )
}

export function MyReportsPanel({ showHeader = false }: { showHeader?: boolean }) {
  const report = useRemote('my-task-report', () => taskService.reportMine())
  const data = report.data
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)

  const tasks = data?.tasks ?? []
  useEffect(() => {
    setPage(1)
  }, [tasks.length])

  const maxQuality = Math.max(1, ...(data?.by_quality.map((r) => r.count) ?? [1]))
  const paginatedTasks = tasks.slice((page - 1) * pageSize, page * pageSize)

  return (
    <div className="space-y-5">
      {showHeader && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-[#D14E9A]">My Reports</h1>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#6B7280]">
              Your task performance summary and productivity metrics
            </p>
          </div>
          <button
            type="button"
            onClick={() => void report.reload()}
            className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#EAECEF] bg-white px-3.5 text-xs font-semibold text-[#D14E9A] shadow-sm transition-colors hover:border-[#D14E9A] hover:bg-[#FDF2F8]"
          >
            <RefreshCw size={13} className={report.loading ? 'animate-spin' : ''} />
            <span>Refresh</span>
          </button>
        </div>
      )}

      {report.loading ? (
        <div className="flex justify-center rounded-[14px] border border-[#EAECEF] bg-white p-12">
          <HrmsSpinner tip="Loading your report..." />
        </div>
      ) : report.error ? (
        <div role="alert" className="rounded-[14px] border border-rose-200 bg-rose-50 p-6 text-center text-sm text-rose-700">
          {report.error}
        </div>
      ) : (
        data && (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <HrmsStatCard label="Total Tasks" value={data.summary.total_tasks} changeLabel="Assigned to you" />
              <HrmsStatCard label="Completed" value={data.summary.completed} changeLabel="Finished so far" tone="up" />
              <HrmsStatCard
                label="Completion Rate"
                value={`${data.summary.completion_rate}%`}
                changeLabel="Of your total tasks"
                tone="up"
              />
              <HrmsStatCard label="Total Hours Logged" value={data.summary.total_hours} changeLabel="Across all your tasks" />
            </div>

            <div className="rounded-[14px] border border-[#EAECEF] bg-white p-5 shadow-[0_2px_10px_rgba(209,78,154,0.04)]">
              <h2 className="mb-3 text-xs font-bold uppercase tracking-wide text-[#1F2937]">Quality Breakdown</h2>
              <div className="space-y-3">
                {(data.by_quality ?? []).map((row) => (
                  <div key={row.quality}>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="font-medium text-[#4B5563]">
                        {QUALITY_LABELS[row.quality] ?? row.quality.replaceAll('_', ' ')}
                      </span>
                      <span className="font-bold text-[#1F2937]">{row.count}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-[#D14E9A]"
                        style={{ width: `${(row.count / maxQuality) * 100}%` }}
                      />
                    </div>
                  </div>
                ))}
                {data.by_quality.length === 0 && (
                  <p className="text-xs text-[#6B7280]">No reviewed tasks yet.</p>
                )}
              </div>
              {data.summary.avg_rating != null && (
                <p className="mt-3.5 text-xs text-[#4B5563]">
                  Your average rating: <strong className="text-[#1F2937]">{data.summary.avg_rating}/5</strong>
                </p>
              )}
            </div>

            <div className="overflow-hidden rounded-[14px] border border-[#EAECEF] bg-white shadow-[0_2px_10px_rgba(209,78,154,0.04)]">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-left text-xs">
                  <thead className="border-b border-[#F1F5F9] bg-[#F8FAFC] text-[10.5px] font-bold uppercase tracking-wide text-[#64748B]">
                    <tr>
                      <th className="px-4 py-3">Task ID</th>
                      <th className="px-4 py-3">Task</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Hours (Used/Allotted)</th>
                      <th className="px-4 py-3">Assigned Date</th>
                      <th className="px-4 py-3">Quality</th>
                      <th className="px-4 py-3">Rating</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {paginatedTasks.map((task) => (
                      <tr key={task.id} className="hover:bg-[#FDF2F8]/40">
                        <td className="px-4 py-3">
                          <TaskCodePill code={task.task_code || task.sub_task_code || '—'} />
                        </td>
                        <td className="max-w-xs px-4 py-3 font-semibold text-[#1F2937]">{task.task_name}</td>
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
                    ))}
                    {tasks.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-4 py-12 text-center text-sm text-[#9CA3AF]">
                          No tasks to report yet.
                        </td>
                      </tr>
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
          </>
        )
      )}
    </div>
  )
}
