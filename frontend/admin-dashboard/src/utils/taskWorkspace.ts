import type { Task, TaskPage, TaskPriority, TaskStatus } from '@/types/task'
import { TASK_PRIORITY_LABELS, TASK_STATUS_LABELS, taskCodeLabel } from '@/utils/task'

/** Loads every page of a paged task list (the API caps a page at 100). Stops after `maxPages`. */
export async function loadAllTasks(
  fetchPage: (page: number) => Promise<TaskPage>,
  maxPages = 20,
): Promise<Task[]> {
  const first = await fetchPage(1)
  const items = [...first.items]
  const last = Math.min(first.pages, maxPages)
  for (let page = 2; page <= last; page += 1) {
    const next = await fetchPage(page)
    items.push(...next.items)
  }
  return items
}

const pad = (n: number) => String(n).padStart(2, '0')

/** A Date as YYYY-MM-DD in local time. */
export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function todayIso(): string {
  return isoDate(new Date())
}

/** Parses YYYY-MM-DD as a local date (no timezone shift). */
export function parseIsoDate(value: string): Date {
  const [y, m, d] = value.slice(0, 10).split('-').map(Number)
  return new Date(y, (m ?? 1) - 1, d ?? 1)
}

export function addDays(value: string, days: number): string {
  const d = parseIsoDate(value)
  d.setDate(d.getDate() + days)
  return isoDate(d)
}

/** Whole days from `from` to `to` (both YYYY-MM-DD). */
export function daysBetween(from: string, to: string): number {
  return Math.round((parseIsoDate(to).getTime() - parseIsoDate(from).getTime()) / 86_400_000)
}

const DONE: TaskStatus[] = ['COMPLETED', 'CANCELLED']
export const REVIEW_STATUSES: TaskStatus[] = ['SUBMITTED', 'RESUBMITTED']

export function isOpen(t: Task): boolean {
  return !DONE.includes(t.status)
}

/** Days left until the due date (negative = overdue); null when there is no due date or the task is closed. */
export function daysLeft(t: Task, today = todayIso()): number | null {
  if (!t.due_date || !isOpen(t)) return null
  return daysBetween(today, t.due_date)
}

export function isOverdue(t: Task, today = todayIso()): boolean {
  const left = daysLeft(t, today)
  return left !== null && left < 0 && !REVIEW_STATUSES.includes(t.status)
}

/** The day a task starts on the timeline/calendar: start date, else assigned date, else created date. */
export function taskStartDay(t: Task): string {
  return (t.start_date ?? t.assigned_date ?? t.created_at).slice(0, 10)
}

export const projectLabel = (name: string) => (name.trim() === '' ? 'General' : name.trim())

export interface TaskFilters {
  search: string
  assignee: string
  project: string
  reporter: string
  priority: TaskPriority | ''
  status: TaskStatus | ''
  startDate: string
}

export const EMPTY_FILTERS: TaskFilters = { search: '', assignee: '', project: '', reporter: '', priority: '', status: '', startDate: '' }

export function matchesFilters(t: Task, f: TaskFilters, currentUserId?: string): boolean {
  if (f.assignee && t.assigned_to_employee_id !== f.assignee) return false
  if (f.project && projectLabel(t.project_name) !== f.project) return false
  if (f.reporter === 'MINE' && t.reporter_user_id !== currentUserId) return false
  if (f.reporter && f.reporter !== 'MINE' && t.reporter_user_id !== f.reporter) return false
  if (f.priority && t.priority !== f.priority) return false
  if (f.status && t.status !== f.status) return false
  if (f.startDate && t.start_date?.slice(0, 10) !== f.startDate) return false
  const q = f.search.trim().toLowerCase()
  if (!q) return true
  return [
    t.task_name, taskCodeLabel(t), t.task_code, t.task_details, t.assignee_name, t.assignee_code,
    t.assigned_by_name ?? '', t.reporter_name ?? '', t.project_name, t.department_name ?? '',
    TASK_STATUS_LABELS[t.status], TASK_PRIORITY_LABELS[t.priority], t.due_date ?? '',
  ].some((v) => v.toLowerCase().includes(q))
}

export type GroupBy = 'none' | 'status' | 'assignee' | 'priority' | 'project'

export function groupKey(t: Task, by: GroupBy): string {
  switch (by) {
    case 'status': return TASK_STATUS_LABELS[t.status]
    case 'assignee': return t.assignee_name || 'Unassigned'
    case 'priority': return TASK_PRIORITY_LABELS[t.priority]
    case 'project': return projectLabel(t.project_name)
    default: return ''
  }
}

export function groupTasks(tasks: Task[], by: GroupBy): { key: string; tasks: Task[] }[] {
  if (by === 'none') return [{ key: '', tasks }]
  const map = new Map<string, Task[]>()
  for (const t of tasks) {
    const k = groupKey(t, by)
    map.set(k, [...(map.get(k) ?? []), t])
  }
  return [...map.entries()].map(([key, list]) => ({ key, tasks: list }))
}

/** Sort by days left (no due date last). */
export function sortByDue(tasks: Task[], dir: 'asc' | 'desc'): Task[] {
  const today = todayIso()
  return [...tasks].sort((a, b) => {
    const da = a.due_date ? daysBetween(today, a.due_date) : Number.POSITIVE_INFINITY
    const db = b.due_date ? daysBetween(today, b.due_date) : Number.POSITIVE_INFINITY
    if (da === db) return 0
    if (da === Number.POSITIVE_INFINITY) return 1
    if (db === Number.POSITIVE_INFINITY) return -1
    return dir === 'asc' ? da - db : db - da
  })
}

/** Minimal RFC 4180 CSV parser (quoted fields, escaped quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  const src = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i]
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i += 1 }
      else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i += 1
      row.push(field); field = ''
      if (row.some((v) => v.trim() !== '')) rows.push(row)
      row = []
    } else field += c
  }
  row.push(field)
  if (row.some((v) => v.trim() !== '')) rows.push(row)
  return rows
}

export function toCsvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}
