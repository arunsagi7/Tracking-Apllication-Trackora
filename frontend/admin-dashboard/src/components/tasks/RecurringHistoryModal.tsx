import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Download, Eye, X } from 'lucide-react'
import { ExpandableText } from '@/components/common/ExpandableText'
import { HrmsSpinner } from '@/components/taskManagement/HrmsSpinner'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import type { Task, TaskAttachment, TaskStatus } from '@/types/task'
import { formatDisplayDate } from '@/utils/allocationDates'
import { cn } from '@/utils/cn'
import { FINISHED_STATUSES, TASK_PRIORITY_LABELS, TASK_STATUS_BADGE, TASK_STATUS_LABELS } from '@/utils/task'
import { QUALITY_LEVELS } from '@/utils/taskQuality'
import { daysBetween, REVIEW_STATUSES, todayIso } from '@/utils/taskWorkspace'

const DASH = '—'

const HISTORY_LABELS: Partial<Record<TaskStatus, string>> = {
  SUBMITTED: 'Awaiting review',
  RESUBMITTED: 'Awaiting review',
  COMPLETED: 'Approved',
}

function dateTime(iso: string | null | undefined): string {
  if (!iso) return DASH
  return new Date(iso).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function duration(hours: number | null | undefined): string {
  const minutes = Math.round(Number(hours ?? 0) * 60)
  if (!minutes) return DASH
  return [Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)}h` : '', minutes % 60 ? `${minutes % 60}m` : ''].filter(Boolean).join(' ')
}

function daysToGo(task: Task): ReactNode {
  if (!task.due_date || FINISHED_STATUSES.includes(task.status) || REVIEW_STATUSES.includes(task.status)) return DASH
  const days = daysBetween(todayIso(), task.due_date)
  if (days < 0) return <span className="font-semibold text-[#dc2626]">Overdue {-days}d</span>
  return days === 0 ? <span className="font-semibold text-[#d97706]">Due today</span> : `${days}d to go`
}

interface RecurringHistoryModalProps {
  /** Any day of the schedule. */
  task: Task
  view: string
  canReview: boolean
  /** Changes after an approval or rejection, so the list reloads. */
  version: number
  onApprove: (task: Task) => void
  onReject: (task: Task) => void
  onPreview: (taskId: string, attachment: TaskAttachment) => void
  onClose: () => void
}

/** HRMS "Recurring History": every day of one recurring task, with the review actions for submitted days. */
export function RecurringHistoryModal({ task, view, canReview, version, onApprove, onReject, onPreview, onClose }: RecurringHistoryModalProps) {
  const sourceId = task.recurring_source_id ?? ''
  const history = useRemote(`recurring-history-${sourceId}-${version}`, () => taskService.recurringHistory(sourceId))

  const files = (row: Task) => {
    const submitted = (row.attachments ?? []).filter((file) => !file.is_creation_attachment)
    if (submitted.length === 0) return DASH
    return submitted.map((file) => (
      <span key={file.id} className="flex items-center gap-1.5 text-[#0c66e4]">
        <button type="button" aria-label={`Preview ${file.filename}`} onClick={() => onPreview(row.id, file)}><Eye size={13} aria-hidden /></button>
        <button type="button" aria-label={`Download ${file.filename}`} onClick={() => void taskService.downloadAttachment(row.id, file.id, file.filename)}><Download size={13} aria-hidden /></button>
        <span className="max-w-[110px] truncate" title={file.filename}>{file.filename}</span>
      </span>
    ))
  }
  const link = (row: Task) => row.task_sheet_link
    ? <a href={row.task_sheet_link} target="_blank" rel="noreferrer" className="text-[#0c66e4] hover:underline">Open</a>
    : DASH
  const remarks = (text: string) => text ? <div className="max-w-[180px]"><ExpandableText text={text} className="break-words" /></div> : DASH

  const completed = view === 'completed'
  const columns: { title: string; render: (row: Task) => ReactNode }[] = [
    { title: 'Scheduled Date', render: (row) => <strong>{row.generated_for_date ? formatDisplayDate(row.generated_for_date) : DASH}</strong> },
    { title: 'Task ID', render: (row) => row.task_code },
    { title: 'Sub Task ID', render: (row) => row.sub_task_code || DASH },
    { title: 'Task', render: (row) => <span className="block max-w-[220px] truncate" title={row.task_name}>{row.task_name}</span> },
    { title: 'Assignee', render: (row) => row.assignee_name || 'Unassigned' },
    {
      title: 'Status',
      render: (row) => (
        <span className={cn('inline-block rounded border px-2 py-0.5 text-[11px] font-semibold', TASK_STATUS_BADGE[row.status])}>
          {HISTORY_LABELS[row.status] ?? TASK_STATUS_LABELS[row.status]}
        </span>
      ),
    },
    { title: 'Priority', render: (row) => TASK_PRIORITY_LABELS[row.priority] },
    { title: 'Reporter', render: (row) => row.reporter_name || DASH },
    ...(completed ? [] : [{ title: 'Created By', render: (row: Task) => row.created_by_name || DASH }]),
    {
      title: 'Due Date & Deadline',
      render: (row) => <>{row.due_date ? formatDisplayDate(row.due_date) : DASH}{row.due_time && <span className="block text-[11px] text-[#64748b]">{row.due_time.slice(0, 5)}</span>}</>,
    },
    { title: 'Days To Go', render: daysToGo },
    { title: 'Allotted Time', render: (row) => duration(row.allotted_time) },
    { title: 'Time Taken', render: (row) => duration(row.total_time_taken) },
    ...(view === 'review' ? [
      { title: 'Submitted On', render: (row: Task) => dateTime(row.submitted_date) },
      { title: 'Task Sheet Link', render: link },
      { title: 'Employee Remarks', render: (row: Task) => remarks(row.employee_remarks) },
      { title: 'Submitted Proofs', render: files },
    ] : []),
    ...(completed ? [
      { title: 'Quality', render: (row: Task) => QUALITY_LEVELS.find((level) => level.value === row.quality_of_task)?.label ?? DASH },
      { title: 'Rating', render: (row: Task) => row.rating ? <span aria-label={`${row.rating} out of 5 stars`} className="text-[#f5c400]">{'★'.repeat(Math.min(5, row.rating))}</span> : DASH },
      { title: 'Task Sheet Link', render: link },
      { title: 'Attachments', render: files },
      { title: 'Employee Remarks', render: (row: Task) => remarks(row.employee_remarks) },
      { title: 'Admin Remarks', render: (row: Task) => remarks(row.admin_remarks) },
      { title: 'Rework Count', render: (row: Task) => row.rework_count ?? 0 },
      { title: 'Approved By', render: (row: Task) => row.approved_by_name || DASH },
      { title: 'Created By', render: (row: Task) => row.created_by_name || DASH },
      { title: 'Finished On', render: (row: Task) => row.reviewed_date ? dateTime(row.reviewed_date) : row.due_date ? formatDisplayDate(row.due_date) : DASH },
    ] : []),
    {
      title: 'Timer Actions',
      render: (row) => canReview && REVIEW_STATUSES.includes(row.status) ? (
        <div className="flex gap-1.5">
          <button type="button" onClick={() => onApprove(row)} className="rounded-md bg-[#16a34a] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#15803d]">Approve</button>
          <button type="button" onClick={() => onReject(row)} className="rounded-md border border-[#fda4af] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#e11d48] hover:bg-[#fff1f2]">Reject</button>
        </div>
      ) : DASH,
    },
  ]

  return createPortal(
    <div className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-900/45 p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-modal="true" aria-label={`Recurring History ${task.task_code}`} className="task-form-typography w-[92vw] rounded-[14px] bg-white p-5 shadow-[0_20px_60px_rgba(15,23,42,0.22)]">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="text-[16px] font-bold text-[#172b4d]">Recurring History · {task.task_code}</h3>
          <button type="button" onClick={onClose} aria-label="Close recurring history" className="rounded-lg p-1 text-[#64748b] hover:bg-slate-100 hover:text-[#172b4d]"><X size={17} /></button>
        </div>
        <p className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-[#172b4d]">
          {task.task_name}
          {task.sub_task_code && <span className="rounded bg-[#eef4ff] px-2 py-0.5 text-[11px] font-bold text-[#2563eb]">{task.sub_task_code}</span>}
        </p>
        {history.error && !history.data ? (
          <p role="alert" className="py-10 text-center text-sm text-rose-600">{history.error}</p>
        ) : !history.data ? (
          <div className="flex justify-center py-12"><HrmsSpinner tip="Loading history..." /></div>
        ) : history.data.length === 0 ? (
          <p className="py-10 text-center text-sm text-[#626f86]">No occurrence history found.</p>
        ) : (
          <div className="max-h-[58vh] overflow-auto rounded-lg border border-[#dfe1e6]">
            <table className="w-full border-collapse text-left text-[12px] text-[#475569]">
              <thead className="sticky top-0 bg-[#f7f8f9] font-bold text-[#626f86]">
                <tr>{columns.map(({ title }) => <th key={title} scope="col" className="whitespace-nowrap px-2.5 py-2.5">{title}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-[#f1f2f4]">
                {history.data.map((row) => (
                  <tr key={row.id} className="hover:bg-[#f8fafc]">
                    {columns.map(({ title, render }) => <td key={title} className="whitespace-nowrap px-2.5 py-2">{render(row)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <EscapeKey onEscape={onClose} />
    </div>,
    document.body,
  )
}

/** Closes only when no dialog was opened on top (approve, reject or a file preview). */
function EscapeKey({ onEscape }: { onEscape: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && document.querySelectorAll('[role="dialog"]').length === 1) onEscape()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onEscape])
  return null
}
