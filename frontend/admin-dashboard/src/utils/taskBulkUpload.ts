import { parseCsv } from '@/utils/taskWorkspace'
import type { EmployeeRecord } from '@/types/employee'
import type { TaskCreateInput, TaskPriority } from '@/types/task'

export const HEADERS = [
  'Project Name', 'Task Name', 'Task Details', 'Assign To', 'Priority',
  'Allotted Hours', 'Start Date', 'Due Date', 'Due Time',
] as const

export const SAMPLE = [
  ['Website Revamp', 'Hero section design', 'Responsive hero in Figma', 'EMP-001', 'High', '4', '2026-12-09', '2026-12-10', '17:00'],
  ['HRMS Portal', 'Fix attendance edge cases', 'Timer paused across midnight', 'jane@company.com', 'Medium', '2.5', '', '2026-12-12', ''],
]

export interface ParsedRow {
  line: number
  input: TaskCreateInput | null
  label: string
  assignee: string
  error: string | null
}

const norm = (v: string) => v.trim().toLowerCase()

/** Accepts YYYY-MM-DD, DD-MM-YYYY and DD/MM/YYYY. Returns '' for blank, null for invalid. */
function parseDate(raw: string): string | null {
  const v = raw.trim()
  if (!v) return ''
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(v)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  return null
}

function parseTime(raw: string): string | null {
  const v = raw.trim()
  if (!v) return ''
  const m = /^(\d{1,2}):(\d{2})(?:\s*([ap]m))?$/i.exec(v)
  if (!m) return null
  let h = Number(m[1])
  const suffix = m[3]?.toLowerCase()
  if (suffix === 'pm' && h < 12) h += 12
  if (suffix === 'am' && h === 12) h = 0
  if (h > 23 || Number(m[2]) > 59) return null
  return `${String(h).padStart(2, '0')}:${m[2]}`
}

function fullName(e: EmployeeRecord): string {
  return `${e.first_name}${e.last_name ? ` ${e.last_name}` : ''}`
}

export function parseTaskRows(text: string, employees: EmployeeRecord[]): ParsedRow[] {
  const rows = parseCsv(text)
  if (rows.length === 0) return []
  const header = rows[0].map(norm)
  const hasHeader = header.includes('task name') || header.includes('task')
  const col = (names: string[], fallback: number) => {
    if (!hasHeader) return fallback
    const idx = header.findIndex((h) => names.includes(h))
    return idx
  }
  const ix = {
    project: col(['project name', 'project'], 0),
    task: col(['task name', 'task'], 1),
    details: col(['task details', 'details', 'description'], 2),
    assignee: col(['assign to', 'assigned to', 'assignee', 'employee'], 3),
    priority: col(['priority'], 4),
    hours: col(['allotted hours', 'hours', 'allotted time'], 5),
    start: col(['start date', 'start'], 6),
    due: col(['due date', 'due', 'deadline'], 7),
    dueTime: col(['due time', 'deadline time'], 8),
  }
  const active = employees.filter((e) => e.employment_status !== 'INACTIVE')
  const findEmployee = (raw: string) => {
    const v = norm(raw)
    if (!v) return undefined
    return (
      active.find((e) => norm(e.employee_code) === v) ??
      active.find((e) => norm(e.user?.email ?? '') === v) ??
      active.find((e) => norm(fullName(e)) === v)
    )
  }

  return rows.slice(hasHeader ? 1 : 0).map((cells, i) => {
    const get = (idx: number) => (idx >= 0 ? (cells[idx] ?? '').trim() : '')
    const line = i + (hasHeader ? 2 : 1)
    const taskName = get(ix.task)
    const assigneeRaw = get(ix.assignee)
    const base = { line, label: taskName || '(no name)', assignee: assigneeRaw }
    if (!taskName) return { ...base, input: null, error: 'Task name is missing' }
    if (taskName.length > 255) return { ...base, input: null, error: 'Task name is longer than 255 characters' }
    if (!assigneeRaw) return { ...base, input: null, error: 'Assign To is missing' }
    const employee = findEmployee(assigneeRaw)
    if (!employee) return { ...base, input: null, error: `No active employee matches "${assigneeRaw}"` }
    const pr = norm(get(ix.priority) || 'medium')
    if (!['low', 'medium', 'high'].includes(pr)) return { ...base, input: null, error: 'Priority must be Low, Medium or High' }
    const hoursRaw = get(ix.hours)
    const hours = hoursRaw ? Number(hoursRaw) : null
    if (hours !== null && (!Number.isFinite(hours) || hours < 0)) return { ...base, input: null, error: 'Allotted hours must be a number' }
    const start = parseDate(get(ix.start))
    const due = parseDate(get(ix.due))
    if (start === null || due === null) return { ...base, input: null, error: 'Dates must be YYYY-MM-DD or DD-MM-YYYY' }
    if (start && due && due < start) return { ...base, input: null, error: 'Due date is before the start date' }
    const dueTime = parseTime(get(ix.dueTime))
    if (dueTime === null) return { ...base, input: null, error: 'Due time must look like 17:00 or 05:00 PM' }
    return {
      ...base,
      assignee: `${fullName(employee)} (${employee.employee_code})`,
      error: null,
      input: {
        task_name: taskName,
        assigned_to_employee_id: employee.id,
        project_name: get(ix.project),
        task_details: get(ix.details),
        priority: pr.toUpperCase() as TaskPriority,
        allotted_time: hours,
        start_date: start || null,
        due_date: due || null,
        due_time: dueTime || null,
      },
    }
  })
}

