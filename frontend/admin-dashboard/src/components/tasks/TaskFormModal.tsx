import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Clock3, Sparkles } from 'lucide-react'
import { createPortal } from 'react-dom'
import { Button } from '@/components/common/Button'
import { Modal } from '@/components/common/Modal'
import { useRemote } from '@/hooks/useRemote'
import { departmentService, employeeService } from '@/services/employeeService'
import { taskService } from '@/services/taskService'
import { useAuthStore } from '@/stores/authStore'
import { toUserMessage } from '@/utils/apiError'
import type { EmployeeRecord } from '@/types/employee'
import type { Task, TaskCreateInput, TaskPriority, WorkspaceScope } from '@/types/task'
import { reporterLabel } from '@/utils/taskReporters'

const INPUT = 'h-11 w-full rounded-lg border border-[#e5e7eb] bg-[#f3f4f6] px-3 text-sm text-ink outline-none transition focus:border-[#D14E9A] focus:ring-2 focus:ring-pink-100'
const LABEL = 'mb-1.5 block text-[11.5px] font-bold uppercase tracking-[0.05em] text-[#1e293b]'
const PRIORITIES: TaskPriority[] = ['HIGH', 'MEDIUM', 'LOW']
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

interface SelectOption { value: string; label: string }

function TaskSelect({ id, value, options, placeholder, onChange }: {
  id: string
  value: string
  options: SelectOption[]
  placeholder: string
  onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const [position, setPosition] = useState<{ top: number; left: number; width: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popupRef = useRef<HTMLDivElement>(null)
  const selected = options.find((option) => option.value === value)

  useEffect(() => {
    if (!open) return
    const place = () => {
      const rect = triggerRef.current?.getBoundingClientRect()
      if (!rect) return
      const height = Math.min(280, options.length * 44 + 12)
      const below = window.innerHeight - rect.bottom
      const top = below >= height + 8 ? rect.bottom + 6 : Math.max(8, rect.top - height - 6)
      setPosition({ top, left: Math.max(8, Math.min(rect.left, window.innerWidth - rect.width - 8)), width: rect.width })
    }
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node
      if (!triggerRef.current?.contains(target) && !popupRef.current?.contains(target)) setOpen(false)
    }
    const closeEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    place()
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeEscape)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeEscape)
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, options.length])

  const choose = (option: SelectOption) => { onChange(option.value); setOpen(false); triggerRef.current?.focus() }
  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-options`}
        className={`${INPUT} flex items-center justify-between border-[#f3c5e0] bg-white text-left ${open ? 'border-[#D14E9A] ring-2 ring-pink-100' : ''}`}
        onClick={() => { setActiveIndex(Math.max(0, options.findIndex((option) => option.value === value))); setOpen((wasOpen) => !wasOpen) }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); setActiveIndex((index) => Math.min(options.length - 1, index + 1)) }
          if (event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); setActiveIndex((index) => Math.max(0, index - 1)) }
          if (event.key === 'Enter' && open && options[activeIndex]) { event.preventDefault(); choose(options[activeIndex]!) }
        }}
      >
        <span className={selected ? 'truncate text-[#172b4d]' : 'truncate text-[#9ca3af]'}>{selected?.label ?? placeholder}</span>
        <ChevronDown size={16} className="ml-3 shrink-0 text-[#98a2b3]" aria-hidden />
      </button>
      {open && position && createPortal(
        <div ref={popupRef} id={`${id}-options`} role="listbox" className="task-form-select-popup fixed z-[1000] max-h-[280px] overflow-y-auto rounded-xl bg-white p-1.5 shadow-[0_12px_30px_rgba(15,23,42,0.16)]" style={position}>
          {options.length ? options.map((option, index) => (
            <div
              key={option.value}
              role="option"
              aria-selected={option.value === value}
              className={`flex min-h-11 cursor-pointer items-center rounded-lg px-3 text-[14px] text-[#344054] transition-colors ${index === activeIndex || option.value === value ? 'bg-[#fbf1f7]' : 'hover:bg-[#fbf1f7]'}`}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => choose(option)}
            >{option.label}</div>
          )) : <div className="px-3 py-3 text-sm text-[#98a2b3]">No options available</div>}
        </div>,
        document.body,
      )}
    </>
  )
}

function localIsoDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function parseLocalDate(value: string) {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number)
  return new Date(year || new Date().getFullYear(), (month || 1) - 1, day || 1)
}

function TaskDatePicker({ id, value, placeholder, minDate, onChange }: {
  id: string
  value: string
  placeholder: string
  minDate?: string
  onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<{ top: number; left: number; width: number } | null>(null)
  const [month, setMonth] = useState(() => value ? parseLocalDate(value) : new Date())
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popupRef = useRef<HTMLDivElement>(null)
  const today = localIsoDate(new Date())
  const selectedDate = value ? parseLocalDate(value) : null
  const monthStart = new Date(month.getFullYear(), month.getMonth(), 1)
  const gridStart = new Date(monthStart.getFullYear(), monthStart.getMonth(), 1 - monthStart.getDay())
  const days = Array.from({ length: 42 }, (_, index) => {
    const day = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + index)
    return { date: day, iso: localIsoDate(day), inMonth: day.getMonth() === month.getMonth() }
  })

  useEffect(() => {
    if (!open) return
    const place = () => {
      const rect = triggerRef.current?.getBoundingClientRect()
      if (!rect) return
      const height = 448
      const below = window.innerHeight - rect.bottom
      const top = below >= height + 8 ? rect.bottom + 6 : Math.max(8, rect.top - height - 6)
      const width = Math.min(400, window.innerWidth - 16)
      setPosition({ top, left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)), width })
    }
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node
      if (!triggerRef.current?.contains(target) && !popupRef.current?.contains(target)) setOpen(false)
    }
    const closeEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    place()
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeEscape)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeEscape)
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open])

  const show = () => {
    setMonth(value ? parseLocalDate(value) : new Date())
    setOpen((current) => !current)
  }
  const selectDate = (iso: string) => { onChange(iso); setOpen(false); triggerRef.current?.focus() }
  const moveMonth = (count: number) => setMonth((current) => new Date(current.getFullYear(), current.getMonth() + count, 1))

  return (
    <>
      <button ref={triggerRef} id={id} type="button" aria-haspopup="dialog" aria-expanded={open} className={`${INPUT} flex items-center justify-between text-left`} onClick={show}>
        <span className={value ? 'text-[#344054]' : 'text-[#9ca3af]'}>{value ? parseLocalDate(value).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : placeholder}</span>
        <CalendarDays size={15} className="ml-3 shrink-0 text-[#a3aab7]" aria-hidden />
      </button>
      {open && position && createPortal(
        <div ref={popupRef} role="dialog" aria-label="Choose date" className="task-form-calendar fixed z-[1000] rounded-xl bg-white shadow-[0_12px_32px_rgba(15,23,42,0.16)]" style={position}>
          <div className="flex h-12 items-center justify-between border-b border-[#f1f2f5] px-4">
            <div className="flex items-center gap-1">
              <button type="button" aria-label="Previous year" className="rounded p-1 text-[#667085] hover:bg-slate-100" onClick={() => setMonth((current) => new Date(current.getFullYear() - 1, current.getMonth(), 1))}><ChevronsLeft size={15} /></button>
              <button type="button" aria-label="Previous month" className="rounded p-1 text-[#667085] hover:bg-slate-100" onClick={() => moveMonth(-1)}><ChevronLeft size={15} /></button>
            </div>
            <p className="text-sm font-semibold text-[#344054]">{month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }).replace(' ', ', ')}</p>
            <div className="flex items-center gap-1">
              <button type="button" aria-label="Next month" className="rounded p-1 text-[#667085] hover:bg-slate-100" onClick={() => moveMonth(1)}><ChevronRight size={15} /></button>
              <button type="button" aria-label="Next year" className="rounded p-1 text-[#667085] hover:bg-slate-100" onClick={() => setMonth((current) => new Date(current.getFullYear() + 1, current.getMonth(), 1))}><ChevronsRight size={15} /></button>
            </div>
          </div>
          <div className="grid grid-cols-7 px-4 pt-3 text-center text-[13px] font-medium text-[#344054]">
            {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((day) => <span key={day} className="py-1.5">{day}</span>)}
          </div>
          <div className="grid grid-cols-7 gap-y-2 px-4 pb-3 text-center">
            {days.map(({ date, iso, inMonth }) => {
              const disabled = Boolean(minDate && iso < minDate)
              const selected = selectedDate && iso === value
              return <button key={iso} type="button" disabled={disabled} aria-pressed={Boolean(selected)} className={`mx-auto grid h-10 w-10 place-items-center rounded-md text-sm transition-colors ${selected ? 'border border-[#D14E9A] text-[#172b4d]' : inMonth ? 'text-[#344054] hover:bg-[#fbf1f7]' : 'text-[#98a2b3] hover:bg-[#fbf1f7]'} ${disabled ? 'cursor-not-allowed opacity-35' : ''}`} onClick={() => selectDate(iso)}>{date.getDate()}</button>
            })}
          </div>
          <div className="border-t border-[#f1f2f5] py-2.5 text-center">
            <button type="button" disabled={Boolean(minDate && today < minDate)} className="text-sm font-medium text-[#1677ff] hover:underline disabled:cursor-not-allowed disabled:opacity-40" onClick={() => selectDate(today)}>Today</button>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}

function toTwelveHour(hour24: number) {
  return { hour: hour24 % 12 || 12, period: hour24 >= 12 ? 'PM' as const : 'AM' as const }
}

function toTwentyFourHour(hour12: number, period: 'AM' | 'PM') {
  return (hour12 % 12) + (period === 'PM' ? 12 : 0)
}

function TaskTimePicker({ id, value, placeholder, onChange }: {
  id: string
  value: string
  placeholder: string
  onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<{ top: number; left: number; width: number } | null>(null)
  const [draft, setDraft] = useState({ hour: 9, minute: 0, period: 'AM' as 'AM' | 'PM' })
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popupRef = useRef<HTMLDivElement>(null)
  const parsed = value ? value.split(':').map(Number) : null
  const currentHour = parsed ? toTwelveHour(parsed[0] ?? 0) : null
  const selectedHour = currentHour?.hour ?? draft.hour
  const selectedMinute = parsed?.[1] ?? draft.minute
  const selectedPeriod = currentHour?.period ?? draft.period
  const hours = Array.from({ length: 12 }, (_, index) => index + 1)
  const minutes = Array.from({ length: 60 }, (_, index) => index)

  useEffect(() => {
    if (!open) return
    const place = () => {
      const rect = triggerRef.current?.getBoundingClientRect()
      if (!rect) return
      const height = 236
      const width = 258
      const below = window.innerHeight - rect.bottom
      const top = below >= height + 8 ? rect.bottom + 6 : Math.max(8, rect.top - height - 6)
      setPosition({ top, left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)), width })
    }
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node
      if (!triggerRef.current?.contains(target) && !popupRef.current?.contains(target)) setOpen(false)
    }
    const closeEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    place()
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', closeEscape)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', closeEscape)
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open])

  const show = () => {
    if (value) {
      const [hour24, minute] = value.split(':').map(Number)
      const hour = toTwelveHour(hour24 ?? 9)
      setDraft({ hour: hour.hour, minute: minute ?? 0, period: hour.period })
    }
    setOpen((wasOpen) => !wasOpen)
  }
  const updateDraft = (patch: Partial<typeof draft>) => {
    const next = { ...draft, ...patch }
    setDraft(next)
    const hour24 = toTwentyFourHour(next.hour, next.period)
    onChange(`${String(hour24).padStart(2, '0')}:${String(next.minute).padStart(2, '0')}`)
  }
  const setNow = () => {
    const now = new Date()
    const hour = toTwelveHour(now.getHours())
    const next = { hour: hour.hour, minute: now.getMinutes(), period: hour.period }
    setDraft(next)
    onChange(`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`)
    setOpen(false)
  }

  return (
    <>
      <button ref={triggerRef} id={id} type="button" aria-haspopup="dialog" aria-expanded={open} className={`${INPUT} flex items-center justify-between text-left`} onClick={show}>
        <span className={value ? 'text-[#344054]' : 'text-[#9ca3af]'}>{value ? `${String(selectedHour).padStart(2, '0')}:${String(selectedMinute).padStart(2, '0')} ${selectedPeriod}` : placeholder}</span>
        <Clock3 size={15} className="ml-3 shrink-0 text-[#a3aab7]" aria-hidden />
      </button>
      {open && position && createPortal(
        <div ref={popupRef} role="dialog" aria-label="Choose deadline time" className="task-form-calendar fixed z-[1000] rounded-xl bg-white p-2 shadow-[0_12px_32px_rgba(15,23,42,0.16)]" style={position}>
          <div className="grid h-[186px] grid-cols-3 gap-1">
            <div className="overflow-y-auto rounded-lg border-r border-[#f1f2f5] p-1" aria-label="Hours">
              {hours.map((hour) => <button key={hour} type="button" className={`block h-8 w-full rounded-md text-sm ${selectedHour === hour ? 'bg-[#fbf1f7] font-semibold text-[#D14E9A]' : 'text-[#344054] hover:bg-slate-50'}`} onClick={() => updateDraft({ hour })}>{String(hour).padStart(2, '0')}</button>)}
            </div>
            <div className="overflow-y-auto rounded-lg border-r border-[#f1f2f5] p-1" aria-label="Minutes">
              {minutes.map((minute) => <button key={minute} type="button" className={`block h-8 w-full rounded-md text-sm ${selectedMinute === minute ? 'bg-[#fbf1f7] font-semibold text-[#D14E9A]' : 'text-[#344054] hover:bg-slate-50'}`} onClick={() => updateDraft({ minute })}>{String(minute).padStart(2, '0')}</button>)}
            </div>
            <div className="space-y-1 p-1" aria-label="AM or PM">
              {(['AM', 'PM'] as const).map((period) => <button key={period} type="button" className={`h-8 w-full rounded-md text-sm ${selectedPeriod === period ? 'bg-[#fbf1f7] font-semibold text-[#D14E9A]' : 'text-[#344054] hover:bg-slate-50'}`} onClick={() => updateDraft({ period })}>{period}</button>)}
            </div>
          </div>
          <div className="mt-2 flex items-center justify-between border-t border-[#f1f2f5] pt-2">
            <button type="button" className="text-xs font-medium text-[#1677ff] hover:underline" onClick={() => { onChange(''); setOpen(false) }}>Clear</button>
            <button type="button" className="text-xs font-medium text-[#1677ff] hover:underline" onClick={setNow}>Now</button>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}

interface Props {
  task?: Task
  /** Pre-filled values for a new task (for example, the current project board). */
  defaults?: { project_name?: string; assigned_to_employee_id?: string; department_id?: string | null }
  extraEmployees?: EmployeeRecord[]
  recurring?: boolean
  /** Personal employee dashboard: only offer the signed-in employee as an assignee. */
  selfAssignOnly?: boolean
  /** Which workspace the task is created from (HRMS rules differ for team and department boards). */
  workspaceScope?: WorkspaceScope
  onClose: () => void
  onSaved: (task?: Task) => void
}

function localToday() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function deadlineFromDuration(startDate: string, hours: string, minutes: string) {
  if (!startDate) return null
  const duration = Number(hours || 0) * 60 + Number(minutes || 0)
  if (duration <= 0) return null
  const [year, month, day] = startDate.split('-').map(Number)
  const date = new Date(year!, month! - 1, day!)
  date.setMinutes(date.getMinutes() + duration)
  return {
    due_date: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`,
    due_time: `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`,
  }
}

export function TaskFormModal({ task, defaults, extraEmployees = [], recurring = false, selfAssignOnly = false, workspaceScope, onClose, onSaved }: Props) {
  const editing = Boolean(task)
  const currentUser = useAuthStore((s) => s.user)
  const defaultSelfAssignee = ['EMPLOYEE', 'CONSULTANT', 'TEAM_LEAD'].includes(currentUser?.role ?? '')
    ? currentUser?.employee_id ?? ''
    : ''
  const employees = useRemote('task-assignees', async () => {
    const firstPage = await employeeService.list({ page: 1, page_size: 100 })
    const allEmployees = [...firstPage.items]
    for (let page = 2; page <= firstPage.pages; page += 1) {
      allEmployees.push(...(await employeeService.list({ page, page_size: 100 })).items)
    }
    return { ...firstPage, items: allEmployees }
  }, true, { live: false })
  const departments = useRemote('task-departments', () => departmentService.listAll().catch(() => taskService.departmentOptions()), true, { live: false })
  const projects = useRemote(`task-project-options-${defaults?.department_id ?? task?.department_id ?? 'all'}-${recurring ? 'RECURRING' : 'NORMAL'}`, () =>
    taskService.listProjects({ department_id: defaults?.department_id ?? task?.department_id ?? undefined, mode: recurring ? 'RECURRING' : 'NORMAL' }),
    true,
    { live: false },
  )
  const [form, setForm] = useState(() => ({
    task_name: task?.task_name ?? '',
    assigned_to_employee_id: task?.assigned_to_employee_id ?? (selfAssignOnly ? '' : defaults?.assigned_to_employee_id ?? defaultSelfAssignee),
    reporter_user_id: task?.reporter_user_id ?? '',
    department_id: task?.department_id ?? defaults?.department_id ?? currentUser?.department_id ?? '',
    project_name: task?.project_name ?? defaults?.project_name ?? '',
    task_details: task?.task_details ?? '',
    priority: task?.priority ?? ('MEDIUM' as TaskPriority),
    start_date: task?.start_date ?? (recurring ? localToday() : ''),
    due_date: task?.due_date ?? '',
    due_time: task?.due_time ? task.due_time.slice(0, 5) : '',
    allotted_hours: task?.allotted_time != null ? String(Math.floor(task.allotted_time)) : '0',
    allotted_minutes: task?.allotted_time != null ? String(Math.round((task.allotted_time % 1) * 60)) : '0',
    end_date: '',
    weekdays: [0, 1, 2, 3, 4, 5],
  }))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // HRMS "Assign to multiple people": admins, managers and team leads, new normal tasks only.
  const canMultiAssign = !selfAssignOnly && !editing && !recurring && ['ADMIN', 'SUPER_ADMIN', 'MANAGER', 'TEAM_LEAD'].includes(currentUser?.role ?? '')
  const [multiAssign, setMultiAssign] = useState(false)
  const [multiIds, setMultiIds] = useState<string[]>([])
  const [multiHours, setMultiHours] = useState<Record<string, string>>({})
  const multiTotalHours = multiIds.reduce((sum, id) => sum + (Number(multiHours[id]) || 0), 0)
  const canLoadReporterOptions = ['ADMIN', 'SUPER_ADMIN', 'MANAGER', 'TEAM_LEAD', 'EMPLOYEE', 'CONSULTANT'].includes(currentUser?.role ?? '')
  const reporters = useRemote(
    `task-reporter-options-${form.department_id || 'none'}`,
    () => taskService.reporterOptions({ department_id: form.department_id || undefined }),
    canLoadReporterOptions,
  )
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }))

  const mergedEmployees = useMemo(() => [
    ...(employees.data?.items ?? []),
    ...extraEmployees.filter((extra) => !(employees.data?.items ?? []).some((e) => e.id === extra.id)),
  ], [employees.data?.items, extraEmployees])
  const options = mergedEmployees.filter((e) =>
    e.employment_status !== 'INACTIVE' &&
    (!form.department_id || e.department_id === form.department_id) &&
    ((!selfAssignOnly && currentUser?.role !== 'EMPLOYEE' && currentUser?.role !== 'CONSULTANT') || e.id === currentUser?.employee_id),
  )
  const selectedAssignee = options.find((e) => e.id === form.assigned_to_employee_id)
  const currentEmployee = options.find((e) => e.user_id === currentUser?.id)
  const selectedDepartment = departments.data?.find((department) => department.id === form.department_id)
  const departmentName = selectedAssignee?.department?.name
    ?? selectedDepartment?.name
    ?? task?.department_name
    ?? currentEmployee?.department?.name
    ?? 'Assigned employee department'

  // Keep an unselected reporter blank; never silently assign the task creator as reporter.
  if (!editing && reporters.data && !reporters.data.some((r) => r.user_id === form.reporter_user_id)) {
    const fallback = ''
    if (form.reporter_user_id !== fallback) set({ reporter_user_id: fallback })
  }

  const assigneeOptions = options.map((employee) => {
    const name = `${employee.first_name} ${employee.last_name ?? ''}`.trim()
    if (employee.user.role === 'TEAM_LEAD') {
      const department = employee.department?.name ? `(${employee.department.name})` : ''
      return {
        value: employee.id,
        label: employee.team_lead_order != null ? `TL - ${employee.team_lead_order}: ${name}${department}` : `TL: ${name}${department}`,
      }
    }
    return { value: employee.id, label: `${name} (${employee.employee_code})` }
  })
  const reporterOptions = (reporters.data ?? []).map((reporter) => ({ value: reporter.user_id, label: reporterLabel(reporter) }))

  const updateDuration = (hours: string, minutes: string, startDate = form.start_date) => {
    const due = deadlineFromDuration(startDate, hours, minutes)
    set({ allotted_hours: hours, allotted_minutes: minutes, ...(due ? due : {}) })
  }

  const toggleMultiAssign = (enabled: boolean) => {
    setMultiAssign(enabled)
    if (enabled) {
      const first = form.assigned_to_employee_id
      const existing = Number(form.allotted_hours || 0) + Number(form.allotted_minutes || 0) / 60
      setMultiIds(first ? [first] : [])
      setMultiHours(first && existing > 0 ? { [first]: String(Math.round(existing * 100) / 100) } : {})
    } else {
      const first = multiIds[0] ?? ''
      const hours = Number(multiHours[first] || 0)
      set({
        assigned_to_employee_id: first,
        allotted_hours: String(Math.floor(hours)),
        allotted_minutes: String(Math.round((hours % 1) * 60)),
      })
      setMultiIds([])
      setMultiHours({})
    }
  }
  const toggleMultiPerson = (employeeId: string, on: boolean) => {
    setMultiIds((ids) => (on ? [...ids, employeeId] : ids.filter((id) => id !== employeeId)))
    if (!on) setMultiHours((hours) => Object.fromEntries(Object.entries(hours).filter(([id]) => id !== employeeId)))
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    const taskName = form.task_name.trim()
    if (!taskName) return setError('Task name is required.')
    if (multiAssign) {
      if (multiIds.length < 2) return setError('Select at least two assignees for a multi-assignee task.')
      const hoursEach = multiIds.map((id) => Number(multiHours[id] || 0))
      if (hoursEach.some((h) => !Number.isFinite(h) || h <= 0)) return setError("Enter each person's allotted hours.")
      setBusy(true)
      try {
        onSaved(await taskService.create({
          task_name: taskName,
          assignees: multiIds.map((employee_id, index) => ({ employee_id, allotted_time: Math.round(hoursEach[index]! * 100) / 100 })),
          workspace_scope: workspaceScope,
          reporter_user_id: form.reporter_user_id || null,
          department_id: form.department_id || null,
          project_name: form.project_name.trim(),
          task_details: form.task_details.trim(),
          priority: form.priority,
          start_date: form.start_date || null,
          due_date: form.due_date || null,
          due_time: form.due_time || null,
        }))
      } catch (submitError) {
        setError(toUserMessage(submitError))
        setBusy(false)
      }
      return
    }
    const hours = Number(form.allotted_hours || 0)
    const minutes = Number(form.allotted_minutes || 0)
    if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || minutes < 0 || minutes > 59) {
      return setError('Enter a valid allotted time. Minutes must be between 0 and 59.')
    }
    if (hours * 60 + minutes <= 0) return setError('Please enter allotted time in hours or minutes.')
    if (hours + minutes / 60 > 100000) return setError('Allotted time cannot exceed 100,000 hours.')
    if (recurring && !form.start_date) return setError('Please select a recurring start date.')
    if (recurring && form.weekdays.length === 0) return setError('Select at least one repeat day.')
    if (recurring && form.end_date && form.end_date < form.start_date) return setError('The end date cannot be before the start date.')

    const payload: TaskCreateInput = {
      task_name: taskName,
      assigned_to_employee_id: (selfAssignOnly ? currentUser?.employee_id : form.assigned_to_employee_id) || null,
      reporter_user_id: form.reporter_user_id || null,
      department_id: form.department_id || null,
      project_name: form.project_name.trim(),
      task_details: form.task_details.trim(),
      priority: form.priority,
      start_date: form.start_date,
      due_date: recurring && !editing ? null : form.due_date || null,
      due_time: recurring && !editing ? null : form.due_time || null,
      allotted_time: Math.round((hours + minutes / 60) * 100) / 100,
      ...(editing ? {} : { workspace_scope: workspaceScope }),
    }
    setBusy(true)
    try {
      if (editing) onSaved(await taskService.update(task!.id, payload))
      else if (recurring) {
        await taskService.createRecurring({
          ...payload,
          assigned_to_employee_id: form.assigned_to_employee_id || null,
          start_date: form.start_date,
          end_date: form.end_date || null,
          weekdays: form.weekdays,
        })
        onSaved()
      } else onSaved(await taskService.create(payload))
    } catch (submitError) {
      setError(toUserMessage(submitError))
      setBusy(false)
    }
  }

  const title = editing ? 'Edit Task' : recurring ? 'Create Recurring Task' : 'Create Task'

  return (
    <Modal title={<span className="flex items-center gap-2"><Sparkles size={17} className="text-[#D14E9A]" aria-hidden />{title}</span>} ariaLabel={title} titleClassName="font-sans text-base font-bold text-[#1f2937]" onClose={onClose} busy={busy} panelClassName="max-w-3xl max-h-[calc(100vh-2rem)] overflow-y-auto rounded-xl">
      <form className="task-form-typography space-y-4 px-6 py-5 text-sm sm:px-8" onSubmit={(event) => void submit(event)}>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className={LABEL} htmlFor="t-department">Department</label>
            <input id="t-department" className={INPUT} value={departmentName} readOnly />
          </div>
          <div>
            <label className={LABEL} htmlFor="t-project">Project name</label>
            <input id="t-project" list="task-project-options" className={INPUT} value={form.project_name} maxLength={255} placeholder="e.g. Website Redesign" onChange={(event) => set({ project_name: event.target.value })} />
            <datalist id="task-project-options">{(projects.data ?? []).map((project) => <option key={project.id} value={project.project_name}>{project.department_name || 'Organization wide'}</option>)}</datalist>
          </div>
        </div>

        <div>
          <label className={LABEL} htmlFor="t-name"><span className="mr-1 text-rose-500">*</span>Task name</label>
          <input id="t-name" className={INPUT} value={form.task_name} maxLength={255} placeholder="What needs to be done?" onChange={(event) => set({ task_name: event.target.value })} />
        </div>

        <div>
          <label className={LABEL} htmlFor="t-details">Task details / description</label>
          <textarea id="t-details" rows={3} className={`${INPUT} h-auto min-h-24 resize-y py-3`} value={form.task_details} maxLength={5000} placeholder="Add detailed instructions, specs, or context..." onChange={(event) => set({ task_details: event.target.value })} />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className={LABEL} htmlFor="t-assignee">{multiAssign ? 'Assignees' : 'Assignee'}</label>
            {multiAssign ? (
              <div id="t-assignee" role="group" aria-label="Assignees" className="max-h-44 overflow-y-auto rounded-lg border border-[#f3c5e0] bg-white p-1.5">
                {assigneeOptions.map((option) => (
                  <label key={option.value} className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 text-[13.5px] text-[#344054] hover:bg-[#fbf1f7]">
                    <input type="checkbox" className="h-4 w-4 accent-[#D14E9A]" checked={multiIds.includes(option.value)} onChange={(event) => toggleMultiPerson(option.value, event.target.checked)} />
                    {option.label}
                  </label>
                ))}
                {!assigneeOptions.length && <p className="px-2 py-2 text-xs text-[#98a2b3]">No options available</p>}
              </div>
            ) : (
              <TaskSelect id="t-assignee" value={form.assigned_to_employee_id} placeholder={recurring ? 'Assign now or later' : 'Unassigned (Backlog)'} options={assigneeOptions} onChange={(assigneeId) => {
                const assignee = options.find((employee) => employee.id === assigneeId)
                set({ assigned_to_employee_id: assigneeId, ...(assignee ? { department_id: assignee.department_id ?? '' } : {}) })
              }} />
            )}
            {canMultiAssign && (
              <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-[13px] text-[#334155]">
                <input type="checkbox" className="h-4 w-4 accent-[#D14E9A]" checked={multiAssign} onChange={(event) => toggleMultiAssign(event.target.checked)} />
                Assign to multiple people
              </label>
            )}
            {employees.error && <p className="mt-1 text-xs text-rose-600">{employees.error}</p>}
          </div>
          <div>
            <label className={LABEL} htmlFor="t-priority"><span className="mr-1 text-rose-500">*</span>Priority</label>
            <TaskSelect id="t-priority" value={form.priority} placeholder="Select priority" options={PRIORITIES.map((priority) => ({ value: priority, label: priority[0] + priority.slice(1).toLowerCase() }))} onChange={(priority) => set({ priority: priority as TaskPriority })} />
          </div>
          {multiAssign && (
            <div className="rounded-lg border border-[#f0d2e3] bg-[#fffafd] p-3 sm:col-span-2">
              <p className="mb-2.5 text-xs text-[#475569]">Set each person's allotted hours. The task total is calculated automatically.</p>
              {multiIds.map((id) => {
                const label = assigneeOptions.find((option) => option.value === id)?.label ?? id
                return (
                  <div key={id} className="mt-2 grid grid-cols-[1fr_150px] items-center gap-3">
                    <span className="truncate text-[13px] text-[#1e293b]">{label}</span>
                    <label className="flex items-center">
                      <input aria-label={`Allotted hours for ${label}`} type="number" min="0" max="999999" step="0.25" className={`${INPUT} h-9 rounded-r-none bg-white`} value={multiHours[id] ?? ''} placeholder="0" onChange={(event) => setMultiHours((hours) => ({ ...hours, [id]: event.target.value }))} />
                      <span className="flex h-9 items-center rounded-r-lg border border-l-0 border-[#f3c5e0] bg-white px-2.5 text-xs">hrs</span>
                    </label>
                  </div>
                )
              })}
              {!multiIds.length && <p className="text-xs text-[#94a3b8]">Select one or more people above to set their hours.</p>}
            </div>
          )}
        </div>

        <div>
          <label className={LABEL} htmlFor="t-reporter">Reporter</label>
          <TaskSelect id="t-reporter" value={form.reporter_user_id} placeholder="Select reporter" options={reporterOptions} onChange={(reporterId) => set({ reporter_user_id: reporterId })} />
        </div>

        <div>
          <label className={LABEL}><span className="mr-1 text-rose-500">*</span>Allotted time</label>
          <div className="grid max-w-md grid-cols-2 gap-4">
            <label className="flex min-w-0 items-center">
              <input aria-label="Allotted hours" type="number" min="0" max="100000" step="1" placeholder="0" disabled={multiAssign} className={`${INPUT} rounded-r-none disabled:opacity-70`} value={multiAssign ? String(Math.floor(multiTotalHours)) : form.allotted_hours} onChange={(event) => updateDuration(event.target.value, form.allotted_minutes)} />
              <span className="flex h-11 items-center rounded-r-lg border border-l-0 border-[#f3c5e0] bg-white px-3 text-sm">hrs</span>
            </label>
            <label className="flex min-w-0 items-center">
              <input aria-label="Allotted minutes" type="number" min="0" max="59" step="5" placeholder="0" disabled={multiAssign} className={`${INPUT} rounded-r-none disabled:opacity-70`} value={multiAssign ? String(Math.round((multiTotalHours % 1) * 60)) : form.allotted_minutes} onChange={(event) => updateDuration(form.allotted_hours, event.target.value)} />
              <span className="flex h-11 items-center rounded-r-lg border border-l-0 border-[#f3c5e0] bg-white px-3 text-sm">mins</span>
            </label>
          </div>
        </div>

        {recurring && !editing ? (
          <>
            <fieldset>
              <legend className={LABEL}><span className="mr-1 text-rose-500">*</span>Repeat on</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {WEEKDAYS.map((day, weekday) => (
                  <label key={day} className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-700">
                    <input type="checkbox" className="h-4 w-4 accent-[#D14E9A]" checked={form.weekdays.includes(weekday)} onChange={(event) => set({ weekdays: event.target.checked ? [...form.weekdays, weekday].sort() : form.weekdays.filter((value) => value !== weekday) })} />
                    {day}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className={LABEL} htmlFor="t-recurring-start"><span className="mr-1 text-rose-500">*</span>Start date</label>
                <TaskDatePicker id="t-recurring-start" value={form.start_date} placeholder="Select date" minDate={localToday()} onChange={(startDate) => set({ start_date: startDate })} />
              </div>
              <div>
                <label className={LABEL} htmlFor="t-end">End date (optional)</label>
                <TaskDatePicker id="t-end" value={form.end_date} placeholder="Select date" minDate={form.start_date || localToday()} onChange={(endDate) => set({ end_date: endDate })} />
                <p className="mt-1 text-xs text-ink-muted">Leave blank to repeat until stopped manually.</p>
              </div>
            </div>
          </>
        ) : !recurring || editing ? (
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className={LABEL} htmlFor="t-start">Start date</label>
              <TaskDatePicker id="t-start" value={form.start_date} placeholder="Select date" onChange={(startDate) => {
                const due = deadlineFromDuration(startDate, form.allotted_hours, form.allotted_minutes)
                set({ start_date: startDate, ...(due ? due : {}) })
              }} />
            </div>
            <div>
              <label className={LABEL} htmlFor="t-due">Due date</label>
              <TaskDatePicker id="t-due" value={form.due_date} placeholder="Select date" onChange={(dueDate) => set({ due_date: dueDate })} />
            </div>
            <div>
              <label className={LABEL} htmlFor="t-duetime">Deadline time</label>
              <TaskTimePicker id="t-duetime" value={form.due_time} placeholder="e.g. 03:00 PM" onChange={(dueTime) => set({ due_time: dueTime })} />
            </div>
          </div>
        ) : null}

        {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy} className="!bg-[#D14E9A] hover:!bg-[#B83681]">
            <Sparkles size={15} aria-hidden /> {busy ? 'Saving...' : editing ? 'Save changes' : recurring ? 'Schedule Recurring Task' : 'Create Task'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
