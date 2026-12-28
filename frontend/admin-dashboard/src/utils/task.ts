import type { Task, TaskPriority, TaskStatus } from '@/types/task'

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  NOT_STARTED: 'Assigned',
  IN_PROGRESS: 'In Progress',
  PAUSED: 'Paused',
  SUBMITTED: 'Submitted',
  REWORK_NEEDED: 'Rework Needed',
  RESUBMITTED: 'Resubmitted',
  COMPLETED: 'Completed',
  ON_HOLD: 'On Hold',
  CANCELLED: 'Cancelled',
  MISSED: 'Missed',
  EXPIRED: 'Expired',
  REJECTED: 'Rejected',
}

export const TASK_STATUS_BADGE: Record<TaskStatus, string> = {
  NOT_STARTED: 'bg-slate-100 text-slate-600 border-slate-200',
  IN_PROGRESS: 'bg-blue-50 text-blue-700 border-blue-100',
  PAUSED: 'bg-amber-50 text-amber-700 border-amber-100',
  SUBMITTED: 'bg-indigo-50 text-indigo-700 border-indigo-100',
  REWORK_NEEDED: 'bg-rose-50 text-rose-700 border-rose-100',
  RESUBMITTED: 'bg-indigo-50 text-indigo-700 border-indigo-100',
  COMPLETED: 'bg-emerald-50 text-emerald-700 border-emerald-100',
  ON_HOLD: 'bg-amber-50 text-amber-700 border-amber-100',
  CANCELLED: 'bg-slate-100 text-slate-500 border-slate-200',
  MISSED: 'bg-[#fff1f2] text-[#be123c] border-[#fecdd3]',
  EXPIRED: 'bg-[#fff7ed] text-[#c2410c] border-[#fed7aa]',
  REJECTED: 'bg-[#fef2f2] text-[#b91c1c] border-[#fecaca]',
}

export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High' }
export const TASK_PRIORITY_BADGE: Record<TaskPriority, string> = {
  LOW: 'bg-slate-100 text-slate-600',
  MEDIUM: 'bg-amber-50 text-amber-700',
  HIGH: 'bg-rose-50 text-rose-700',
}

/** Every status, in a sensible display order (used for filter dropdowns). */
export const TASK_STATUS_ORDER: TaskStatus[] = [
  'NOT_STARTED', 'IN_PROGRESS', 'PAUSED', 'SUBMITTED', 'RESUBMITTED',
  'REWORK_NEEDED', 'COMPLETED', 'ON_HOLD', 'CANCELLED', 'MISSED', 'EXPIRED', 'REJECTED',
]

/** A recurring day that ended without being completed: not started, not finished, or turned down in review. */
export const RECURRING_OUTCOMES: TaskStatus[] = ['MISSED', 'EXPIRED', 'REJECTED']
/** Nothing more can be done on a task in one of these statuses. */
export const FINISHED_STATUSES: TaskStatus[] = ['COMPLETED', 'CANCELLED', ...RECURRING_OUTCOMES]

export function taskCodeLabel(t: Task): string {
  return t.sub_task_code || t.task_code
}

export function formatHours(h: number | null | undefined): string {
  if (h === null || h === undefined) return '—'
  return `${h.toFixed(2)} h`
}

export function formatTaskDue(t: Task): string {
  if (!t.due_date) return '—'
  return t.due_time ? `${t.due_date} ${t.due_time.slice(0, 5)}` : t.due_date
}

/** Reads a File into a base64 string (without the data: prefix) for the attachments API. */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result)
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.onerror = () => reject(reader.error ?? new Error('Could not read file'))
    reader.readAsDataURL(file)
  })
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

/** "1h 30m" / "45m" / "20s" from seconds. */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return '—'
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  if (h) return `${h}h ${m}m`
  if (m) return `${m}m`
  return `${s}s`
}

/** A value for <input type="datetime-local"> (local time, no seconds) from an ISO string. */
export function toLocalInput(iso: string): string {
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
