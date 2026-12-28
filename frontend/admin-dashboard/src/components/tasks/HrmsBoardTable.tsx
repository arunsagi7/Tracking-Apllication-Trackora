import { type ChangeEvent, type CSSProperties, Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Coffee,
  Download,
  Equal,
  Eye,
  FileText,
  LogOut,
  MoreVertical,
  Paperclip,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Repeat2,
  Settings,
  Trash2,
  Upload,
  UserRound,
  Utensils,
  X,
  Zap,
} from 'lucide-react'
import { Button } from '@/components/common/Button'
import { ExpandableText } from '@/components/common/ExpandableText'
import { Modal } from '@/components/common/Modal'
import { RecurringHistoryModal } from '@/components/tasks/RecurringHistoryModal'
import { RejectOccurrenceModal } from '@/components/tasks/RejectOccurrenceModal'
import { TaskToast } from '@/components/tasks/TaskToast'
import { DateCalendarInput } from '@/components/taskManagement/AllocationControls'
import { formatDisplayDate } from '@/utils/allocationDates'
import { avatarColorFor, avatarInitials } from '@/utils/taskAvatar'
import { taskService } from '@/services/taskService'
import { clockOutFromTask, pauseTaskForAttendanceBreak, resumeTaskWithAttendance } from '@/services/taskAttendanceSync'
import { toUserMessage } from '@/utils/apiError'
import { fileToBase64, FINISHED_STATUSES, RECURRING_OUTCOMES, TASK_PRIORITY_LABELS, taskCodeLabel } from '@/utils/task'
import { collapseRecurringRows } from '@/utils/recurringTasks'
import type { EmployeeRecord } from '@/types/employee'
import type { Task, TaskAttachment, TaskPriority, TaskQuality, TaskStatus } from '@/types/task'
import { QUALITY_LEVELS } from '@/utils/taskQuality'

export type HrmsTableView =
  | 'list'
  | 'review'
  | 'completed'
  | 'backlog'
  | 'submitted'
  | 'external'
  /** HRMS "Requests From Other Department": read-only rows; only reassign (inside the task's department),
   * Approve or Reject. */
  | 'department_requests'
export type HrmsGroupBy = 'none' | 'status' | 'assignee' | 'priority'

export interface ReporterOption {
  id: string
  name: string
  isMe?: boolean
}

export interface QuickInlineTaskInput {
  task_name: string
  assigned_to_employee_id: string | null
  priority: TaskPriority
  reporter_user_id: string | null
  due_date: string | null
  due_time: string | null
  allotted_time: number
}

interface HrmsBoardTableProps {
  view: HrmsTableView
  items: Task[]
  totalCount: number
  employees: EmployeeRecord[]
  reporters: ReporterOption[]
  groupBy: HrmsGroupBy
  currentEmployeeId?: string | null
  selfAssignOnly?: boolean
  canEditTask?: (task: Task) => boolean
  canDeleteTask?: (task: Task) => boolean
  busy?: boolean
  /** HRMS recurring mode: one row per schedule, with its other days behind the History button. */
  recurring?: boolean
  /** Whether this user reviews the listed recurring work (approve / reject inside the history). */
  canReviewRecurring?: boolean
  onOpenTask: (taskId: string) => void
  onChanged: () => void
  onRefresh: () => void
  onCreateTask?: () => void
  onQuickInlineCreate?: (task: QuickInlineTaskInput) => Promise<void>
}

function shortEmployeeName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return 'Unassigned'
  const first = trimmed.split(/\s+/)[0]
  return first.length >= 2 ? trimmed : first
}

function formatEmployeeOptionLabel(emp: EmployeeRecord): string {
  const fullName = [emp.first_name, emp.last_name].filter(Boolean).join(' ').trim() || emp.user.email
  const dept = emp.department?.name ? `(${emp.department.name})` : ''
  if (emp.user.role === 'TEAM_LEAD') {
    const order = emp.team_lead_order ? `TL - ${emp.team_lead_order}: ` : 'TL: '
    return `${order}${fullName}${dept}`
  }
  return fullName
}

const STATUS_STYLE: Record<TaskStatus, { label: string; dot: string; pill: string }> = {
  NOT_STARTED: {
    label: 'To Do',
    dot: '#475569',
    pill: 'bg-[#f1f2f4] border-[#d0d7de] text-[#44546f]',
  },
  IN_PROGRESS: {
    label: 'In Progress',
    dot: '#0284c7',
    pill: 'bg-[#e0f2fe] border-[#bae6fd] text-[#0369a1]',
  },
  PAUSED: {
    label: 'Paused',
    dot: '#eab308',
    pill: 'bg-[#fef3c7] border-[#fde68a] text-[#92400e]',
  },
  REWORK_NEEDED: {
    label: 'Rework',
    dot: '#ef4444',
    pill: 'bg-[#fef2f2] border-[#fecaca] text-[#dc2626]',
  },
  ON_HOLD: {
    label: 'On Hold',
    dot: '#64748b',
    pill: 'bg-[#f1f5f9] border-[#cbd5e1] text-[#475569]',
  },
  SUBMITTED: {
    label: 'Submitted',
    dot: '#7c3aed',
    pill: 'bg-[#f3e8ff] border-[#ddd6fe] text-[#7c3aed]',
  },
  RESUBMITTED: {
    label: 'RESUBMITTED',
    dot: '#7c3aed',
    pill: 'bg-[#f3e8ff] border-[#ddd6fe] text-[#7c3aed]',
  },
  COMPLETED: {
    label: 'Done',
    dot: '#16a34a',
    pill: 'bg-[#dcfce7] border-[#bbf7d0] text-[#15803d]',
  },
  CANCELLED: {
    label: 'Cancelled',
    dot: '#64748b',
    pill: 'bg-[#f1f5f9] border-[#cbd5e1] text-[#64748b]',
  },
  MISSED: { label: 'Missed', dot: '#be123c', pill: 'bg-[#fff1f2] border-[#fecdd3] text-[#be123c]' },
  EXPIRED: { label: 'Expired', dot: '#c2410c', pill: 'bg-[#fff7ed] border-[#fed7aa] text-[#c2410c]' },
  REJECTED: { label: 'Rejected', dot: '#b91c1c', pill: 'bg-[#fef2f2] border-[#fecaca] text-[#b91c1c]' },
}

const STATUS_MENU_ITEMS: { value: TaskStatus; label: string; dot: string }[] = [
  { value: 'NOT_STARTED', label: 'To Do', dot: '#475569' },
  { value: 'IN_PROGRESS', label: 'In Progress', dot: '#0284c7' },
  { value: 'REWORK_NEEDED', label: 'Rework', dot: '#ef4444' },
  { value: 'COMPLETED', label: 'Done', dot: '#16a34a' },
]

const PRIORITY_UI: Record<TaskPriority, { label: string; cls: string }> = {
  LOW: { label: 'Low', cls: 'text-[#0c66e4]' },
  MEDIUM: { label: 'Medium', cls: 'text-[#d97706]' },
  HIGH: { label: 'High', cls: 'text-[#dc2626]' },
}

const QUALITY_OPTIONS = QUALITY_LEVELS

function PriorityIcon({ priority }: { priority: TaskPriority }) {
  if (priority === 'HIGH') return <ArrowUp size={12} strokeWidth={2.5} aria-hidden />
  if (priority === 'LOW') return <ArrowDown size={12} strokeWidth={2.5} aria-hidden />
  return <Equal size={12} strokeWidth={2.5} aria-hidden />
}

function formatCompactHours(hours: number | null | undefined, zeroAsZeroM = false): string {
  if (hours === null || hours === undefined) return '—'
  const totalMinutes = Math.round(Number(hours) * 60)
  if (!Number.isFinite(totalMinutes)) return '—'
  if (totalMinutes <= 0) return zeroAsZeroM ? '0m' : '—'
  const h = Math.floor(totalMinutes / 60)
  const m = totalMinutes % 60
  if (h > 0 && m > 0) return `${h}h ${m}m`
  if (h > 0) return `${h}h`
  return `${m}m`
}

function formatTime12h(timeStr: string | null | undefined): string {
  if (!timeStr) return ''
  const [hhStr, mmStr] = timeStr.split(':')
  const hh = Number(hhStr)
  if (!Number.isFinite(hh)) return timeStr.slice(0, 5)
  const suffix = hh >= 12 ? 'PM' : 'AM'
  const h12 = hh % 12 || 12
  return `${String(h12).padStart(2, '0')}:${mmStr ?? '00'} ${suffix}`
}

function formatDateTimeShort(iso: string | null | undefined): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  const day = String(date.getDate()).padStart(2, '0')
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${day} ${months[date.getMonth()]} ${date.getFullYear()}, ${hh}:${mm}`
}

function daysDiffFromToday(dueDate: string | null | undefined): number | null {
  if (!dueDate) return null
  const today = new Date()
  const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const [y, m, d] = dueDate.split('-').map(Number)
  if (!y || !m || !d) return null
  const dueMidnight = new Date(y, m - 1, d)
  return Math.round((dueMidnight.getTime() - todayMidnight.getTime()) / 86_400_000)
}

function DaysToGoBadge({ task, view }: { task: Task; view: HrmsTableView }) {
  if (view === 'review' || view === 'submitted' || view === 'completed' || FINISHED_STATUSES.includes(task.status) || !task.due_date) {
    return <span className="text-xs text-[#94a3b8]">—</span>
  }
  const diff = daysDiffFromToday(task.due_date)
  if (diff === null) return <span className="text-xs text-[#94a3b8]">—</span>
  if (diff < 0) {
    const abs = Math.abs(diff)
    return (
      <span className="inline-flex whitespace-nowrap rounded border border-[#fecaca] bg-[#fef2f2] px-2 py-0.5 text-[11px] font-semibold text-[#dc2626]">
        Overdue by {abs} {abs === 1 ? 'day' : 'days'}
      </span>
    )
  }
  if (diff === 0) {
    return (
      <span className="inline-flex whitespace-nowrap rounded border border-[#fde68a] bg-[#fffbeb] px-2 py-0.5 text-[11px] font-semibold text-[#d97706]">
        Due today
      </span>
    )
  }
  return (
    <span className="inline-flex whitespace-nowrap rounded border border-[#bbf7d0] bg-[#f0fdf4] px-2 py-0.5 text-[11px] font-semibold text-[#16a34a]">
      {diff} {diff === 1 ? 'day' : 'days'} to go
    </span>
  )
}

function groupLabelFor(task: Task, groupBy: HrmsGroupBy): string {
  if (groupBy === 'status') return STATUS_STYLE[task.status]?.label ?? task.status
  if (groupBy === 'priority') return TASK_PRIORITY_LABELS[task.priority]
  if (groupBy === 'assignee') return task.assignee_name || 'Unassigned'
  return ''
}

type CellMenu = {
  taskId: string
  field: 'assignee' | 'status' | 'priority' | 'reporter' | 'row_more' | 'reject_request'
  rect: { top: number; bottom: number; left: number; right: number }
}

const interTeamNumber = (task: Task) => Number(task.sub_task_code?.replace(/\D/g, '')) || Number.MAX_SAFE_INTEGER
const isWaitingAdopsFinal = (task: Task) =>
  Boolean(task.is_adops_final) && !task.inter_team_is_active && !FINISHED_STATUSES.includes(task.status)

export function HrmsBoardTable({
  view,
  items: allItems,
  employees,
  reporters,
  groupBy,
  currentEmployeeId,
  selfAssignOnly = false,
  canEditTask,
  canDeleteTask,
  busy = false,
  recurring = false,
  canReviewRecurring = false,
  onOpenTask,
  onChanged,
  onRefresh,
  onCreateTask,
  onQuickInlineCreate,
}: HrmsBoardTableProps) {
  const items = useMemo(() => (recurring ? collapseRecurringRows(allItems, view) : allItems), [allItems, recurring, view])
  const [historyTask, setHistoryTask] = useState<Task | null>(null)
  const [historyVersion, setHistoryVersion] = useState(0)
  const [rejectTarget, setRejectTarget] = useState<Task | null>(null)
  const [openMenu, setOpenMenu] = useState<CellMenu | null>(null)
  const [page, setPage] = useState(1)
  const [sortBy, setSortBy] = useState<'none' | 'due' | 'days'>('none')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc')
  const pageSize = 30
  const [mutatingId, setMutatingId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [taskToast, setTaskToast] = useState<string | null>(null)

  const [approveTarget, setApproveTarget] = useState<Task | null>(null)
  const [approveQuality, setApproveQuality] = useState<TaskQuality | ''>('')
  const [approveRating, setApproveRating] = useState<number>(4)
  const [approveRemarks, setApproveRemarks] = useState('')
  const [qualityDropdownOpen, setQualityDropdownOpen] = useState(false)
  const [reviewSaving, setReviewSaving] = useState(false)

  const [reworkTarget, setReworkTarget] = useState<Task | null>(null)
  const [reworkRemarks, setReworkRemarks] = useState('')

  const [deleteTarget, setDeleteTarget] = useState<Task | null>(null)
  const [deleteSaving, setDeleteSaving] = useState(false)

  const [pauseTarget, setPauseTarget] = useState<Task | null>(null)
  const [pauseTab, setPauseTab] = useState<'break' | 'reason'>('break')
  const [pauseOption, setPauseOption] = useState('')
  const [pauseReason, setPauseReason] = useState('')
  const [pauseSaving, setPauseSaving] = useState(false)
  const [breakTimers, setBreakTimers] = useState<Record<string, number>>({})
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    if (Object.keys(breakTimers).length === 0) return
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [breakTimers])

  const formatBreakRemaining = (taskId: string): string | null => {
    const endsAt = breakTimers[taskId]
    if (!endsAt) return null
    const secs = Math.max(0, Math.floor((endsAt - nowMs) / 1000))
    const mm = String(Math.floor(secs / 60)).padStart(2, '0')
    const ss = String(secs % 60).padStart(2, '0')
    return `Break: ${mm}:${ss} remaining`
  }

  const hasMyActiveTask = useMemo(
    () =>
      Boolean(
        currentEmployeeId &&
          items.some(
            (t) =>
              t.assigned_to_employee_id === currentEmployeeId &&
              t.status === 'IN_PROGRESS',
          ),
      ),
    [items, currentEmployeeId],
  )

  const [submitTarget, setSubmitTarget] = useState<Task | null>(null)
  const [submitResubmit, setSubmitResubmit] = useState(false)
  const [submitLink, setSubmitLink] = useState('')
  const [submitRemarks, setSubmitRemarks] = useState('')
  const [submitUploading, setSubmitUploading] = useState(false)
  const [submitSaving, setSubmitSaving] = useState(false)
  const submitFileRef = useRef<HTMLInputElement | null>(null)

  const [previewState, setPreviewState] = useState<{
    taskId: string
    att: TaskAttachment
    url: string | null
    loading: boolean
    error: string | null
  } | null>(null)

  const tableRef = useRef<HTMLDivElement | null>(null)
  const portalMenuRef = useRef<HTMLDivElement | null>(null)
  const cellMenuAnchorRef = useRef<HTMLElement | null>(null)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const [quickInlineOpen, setQuickInlineOpen] = useState(false)
  const [quickInlineName, setQuickInlineName] = useState('')
  const [quickInlineSaving, setQuickInlineSaving] = useState(false)
  const [quickInlineAssignee, setQuickInlineAssignee] = useState(currentEmployeeId ?? '')
  const [quickInlinePriority, setQuickInlinePriority] = useState<TaskPriority>('MEDIUM')
  const [quickInlineReporter, setQuickInlineReporter] = useState('')
  const [quickInlineDueDate, setQuickInlineDueDate] = useState('')
  const [quickInlineDueTime, setQuickInlineDueTime] = useState('')
  const [quickInlineHours, setQuickInlineHours] = useState('0')
  const [quickInlineMinutes, setQuickInlineMinutes] = useState('0')
  const quickInlineDefaultApplied = useRef(Boolean(currentEmployeeId))

  useEffect(() => {
    if (!quickInlineDefaultApplied.current && currentEmployeeId) {
      setQuickInlineAssignee(currentEmployeeId)
      quickInlineDefaultApplied.current = true
    }
  }, [currentEmployeeId])

  const submitQuickInline = async () => {
    const trimmed = quickInlineName.trim()
    if (!trimmed || !onQuickInlineCreate) return
    setQuickInlineSaving(true)
    setActionError(null)
    try {
      await onQuickInlineCreate({
        task_name: trimmed,
        assigned_to_employee_id: selfAssignOnly ? currentEmployeeId ?? null : quickInlineAssignee || null,
        priority: quickInlinePriority,
        reporter_user_id: quickInlineReporter || null,
        due_date: quickInlineDueDate || null,
        due_time: quickInlineDueTime || null,
        allotted_time: Number(quickInlineHours || 0) + Number(quickInlineMinutes || 0) / 60,
      })
      setQuickInlineName('')
      setQuickInlineAssignee(currentEmployeeId ?? '')
      setQuickInlinePriority('MEDIUM')
      setQuickInlineReporter('')
      setQuickInlineDueDate('')
      setQuickInlineDueTime('')
      setQuickInlineHours('0')
      setQuickInlineMinutes('0')
      setQuickInlineOpen(false)
    } catch (err) {
      setActionError(toUserMessage(err))
    } finally {
      setQuickInlineSaving(false)
    }
  }

  const toggleCellMenu = (
    taskId: string,
    field: CellMenu['field'],
    el: HTMLElement,
  ) => {
    const rect = el.getBoundingClientRect()
    setOpenMenu((cur) => {
      if (cur?.taskId === taskId && cur.field === field) {
        cellMenuAnchorRef.current = null
        return null
      }
      cellMenuAnchorRef.current = el
      return {
        taskId,
        field,
        rect: { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right },
      }
    })
  }

  const renderPortalMenu = (
    content: ReactNode,
    opts?: { maxHeight?: number; alignRight?: boolean; widthPx?: number },
  ) => {
    if (!openMenu) return null
    const maxHeight = opts?.maxHeight ?? 260
    const widthPx = opts?.widthPx ?? 260
    const spaceBelow = window.innerHeight - openMenu.rect.bottom
    const openUp = spaceBelow < maxHeight && openMenu.rect.top > spaceBelow
    const style: CSSProperties = {
      position: 'fixed',
      zIndex: 90,
      ...(openUp
        ? { bottom: window.innerHeight - openMenu.rect.top + 4 }
        : { top: openMenu.rect.bottom + 4 }),
      ...(opts?.alignRight
        ? { right: Math.max(8, window.innerWidth - openMenu.rect.right) }
        : { left: Math.max(8, Math.min(openMenu.rect.left, window.innerWidth - widthPx - 8)) }),
    }
    return createPortal(
      <div ref={portalMenuRef} style={style}>
        {content}
      </div>,
      document.body,
    )
  }

  useEffect(() => {
    if (!openMenu) return
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (!portalMenuRef.current?.contains(target) && !cellMenuAnchorRef.current?.contains(target)) {
        cellMenuAnchorRef.current = null
        setOpenMenu(null)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        cellMenuAnchorRef.current = null
        setOpenMenu(null)
      }
    }
    const handleViewportChange = () => {
      cellMenuAnchorRef.current = null
      setOpenMenu(null)
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    window.addEventListener('resize', handleViewportChange)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('resize', handleViewportChange)
    }
  }, [openMenu])

  const closePreview = () => {
    if (previewState?.url) URL.revokeObjectURL(previewState.url)
    setPreviewState(null)
  }

  const toggleSort = (kind: 'due' | 'days') => {
    if (sortBy !== kind) {
      setSortBy(kind)
      setSortDir('asc')
    } else {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    }
  }

  const sortedItems = useMemo(() => {
    if (sortBy === 'none') {
      // Inter-team steps are listed by their IT number (HRMS); every other list keeps the server's order.
      return items.length > 0 && items.every((task) => task.inter_team_workflow_id)
        ? [...items].sort((a, b) => interTeamNumber(a) - interTeamNumber(b))
        : items
    }
    return [...items].sort((a, b) => {
      if (sortBy === 'due') {
        const da = a.due_date ? new Date(a.due_date).getTime() : Number.MAX_SAFE_INTEGER
        const db = b.due_date ? new Date(b.due_date).getTime() : Number.MAX_SAFE_INTEGER
        return sortDir === 'asc' ? da - db : db - da
      }
      const diffA = daysDiffFromToday(a.due_date)
      const diffB = daysDiffFromToday(b.due_date)
      const va = diffA === null ? Number.MAX_SAFE_INTEGER : diffA
      const vb = diffB === null ? Number.MAX_SAFE_INTEGER : diffB
      return sortDir === 'asc' ? va - vb : vb - va
    })
  }, [items, sortBy, sortDir])

  useEffect(() => {
    setPage(1)
  }, [items, view, groupBy])

  const pageCount = Math.max(1, Math.ceil(sortedItems.length / pageSize))
  const currentPage = Math.min(page, pageCount)
  const pageItems = sortedItems.slice((currentPage - 1) * pageSize, currentPage * pageSize)

  const groupedSections = useMemo(() => {
    if (groupBy === 'none') return [{ key: '__all__', label: '', rows: pageItems }]
    const groups = new Map<string, Task[]>()
    for (const task of pageItems) {
      const key = groupLabelFor(task, groupBy)
      groups.set(key, [...(groups.get(key) ?? []), task])
    }
    return Array.from(groups, ([label, rows]) => ({ key: label, label, rows }))
  }, [pageItems, groupBy])

  const patchTask = async (taskId: string, payload: Parameters<typeof taskService.update>[1]) => {
    setActionError(null)
    setMutatingId(taskId)
    setOpenMenu(null)
    try {
      await taskService.update(taskId, payload)
      onChanged()
      setTaskToast('Task updated successfully')
    } catch (err) {
      setActionError(toUserMessage(err))
    } finally {
      setMutatingId(null)
    }
  }

  const isRequestView = view === 'department_requests'
  const decideDepartmentRequest = async (taskId: string, decision: 'APPROVE' | 'REJECT') => {
    setActionError(null)
    setMutatingId(taskId)
    setOpenMenu(null)
    try {
      await taskService.decideDepartmentRequest(taskId, decision)
      onChanged()
    } catch (err) {
      setActionError(toUserMessage(err))
    } finally {
      setMutatingId(null)
    }
  }

  const runTimerAction = async (taskId: string, fn: () => Promise<Task>) => {
    setActionError(null)
    setMutatingId(taskId)
    try {
      await fn()
      onChanged()
    } catch (err) {
      setActionError(toUserMessage(err))
    } finally {
      setMutatingId(null)
    }
  }

  const openApproveModal = (task: Task) => {
    setApproveTarget(task)
    setApproveQuality('')
    setApproveRating(0)
    setApproveRemarks('')
    setActionError(null)
  }

  const submitApprove = async () => {
    if (!approveTarget || !approveQuality) return
    setReviewSaving(true)
    setActionError(null)
    try {
      await taskService.approve(approveTarget.id, {
        quality_of_task: approveQuality,
        rating: approveRating,
        admin_remarks: approveRemarks,
        assignment_id: approveTarget.assignment_id ?? undefined,
      })
      setApproveTarget(null)
      if (recurring) {
        setHistoryVersion((version) => version + 1)
        setTaskToast('Task approved and marked completed.')
      }
      onChanged()
    } catch (err) {
      setActionError(toUserMessage(err))
    } finally {
      setReviewSaving(false)
    }
  }

  const openReworkModal = (task: Task) => {
    setReworkTarget(task)
    setReworkRemarks('')
    setActionError(null)
  }

  const submitRework = async () => {
    if (!reworkTarget || !reworkRemarks.trim()) return
    setReviewSaving(true)
    setActionError(null)
    try {
      await taskService.rework(reworkTarget.id, {
        admin_remarks: reworkRemarks.trim(),
        assignment_id: reworkTarget.assignment_id ?? undefined,
      })
      setReworkTarget(null)
      onChanged()
    } catch (err) {
      setActionError(toUserMessage(err))
    } finally {
      setReviewSaving(false)
    }
  }

  const confirmDelete = async () => {
    if (!deleteTarget) return
    setDeleteSaving(true)
    setActionError(null)
    try {
      await taskService.remove(deleteTarget.id)
      setDeleteTarget(null)
      onChanged()
    } catch (err) {
      setActionError(toUserMessage(err))
    } finally {
      setDeleteSaving(false)
    }
  }

  const openAttachmentPreview = async (taskId: string, att: TaskAttachment) => {
    setPreviewState({ taskId, att, url: null, loading: true, error: null })
    try {
      const blob = await taskService.fetchAttachmentBlob(taskId, att.id)
      const url = URL.createObjectURL(blob)
      setPreviewState({ taskId, att, url, loading: false, error: null })
    } catch (err) {
      setPreviewState({ taskId, att, url: null, loading: false, error: toUserMessage(err) })
    }
  }

  const openSubmitModal = (task: Task, isResubmit = false) => {
    setOpenMenu(null)
    setSubmitTarget(task)
    setSubmitResubmit(isResubmit)
    setSubmitLink(task.task_sheet_link ?? '')
    setSubmitRemarks(task.employee_remarks ?? '')
    setActionError(null)
  }

  const handleSubmitFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    if (files.length === 0 || !submitTarget) return
    setSubmitUploading(true)
    setActionError(null)
    try {
      const createdAttachments: TaskAttachment[] = []
      for (const file of files) {
        const content_base64 = await fileToBase64(file)
        createdAttachments.push(await taskService.addAttachment(submitTarget.id, {
          filename: file.name,
          content_type: file.type,
          content_base64,
        }))
      }
      setSubmitTarget((cur) => (cur ? { ...cur, attachments: [...(cur.attachments ?? []), ...createdAttachments] } : cur))
      onChanged()
    } catch (err) {
      setActionError(toUserMessage(err))
    } finally {
      setSubmitUploading(false)
      if (submitFileRef.current) submitFileRef.current.value = ''
    }
  }

  const removeSubmitAttachment = async (attachment: TaskAttachment) => {
    if (!submitTarget) return
    setSubmitUploading(true)
    setActionError(null)
    try {
      await taskService.deleteAttachment(submitTarget.id, attachment.id)
      setSubmitTarget((cur) => cur
        ? { ...cur, attachments: (cur.attachments ?? []).filter((item) => item.id !== attachment.id) }
        : cur)
      onChanged()
    } catch (err) {
      setActionError(toUserMessage(err))
    } finally {
      setSubmitUploading(false)
    }
  }

  const confirmSubmitTask = async () => {
    if (!submitTarget) return
    setSubmitSaving(true)
    setActionError(null)
    try {
      await taskService.submit(submitTarget.id, {
        task_sheet_link: submitLink.trim(),
        employee_remarks: submitRemarks.trim(),
      })
      setSubmitTarget(null)
      onChanged()
    } catch (err) {
      setActionError(toUserMessage(err))
    } finally {
      setSubmitSaving(false)
    }
  }

  const confirmPauseWithBreak = async (option: '15_mins' | '30_mins', minutes: number) => {
    if (!pauseTarget) return
    setPauseSaving(true)
    setActionError(null)
    try {
      await pauseTaskForAttendanceBreak(pauseTarget.id, {
        pause_type: 'BREAK',
        break_option: option,
        reason: minutes === 15 ? 'Refreshment Break' : 'Lunch Break',
      })
      const targetId = pauseTarget.id
      setBreakTimers((cur) => ({ ...cur, [targetId]: Date.now() + minutes * 60 * 1000 }))
      setNowMs(Date.now())
      setPauseTarget(null)
      setPauseOption('')
      setPauseReason('')
      onChanged()
    } catch (err) {
      setActionError(toUserMessage(err))
    } finally {
      setPauseSaving(false)
    }
  }

  const confirmClockOut = async () => {
    if (!pauseTarget) return
    setPauseSaving(true)
    setActionError(null)
    try {
      await clockOutFromTask(pauseTarget.id)
      setPauseTarget(null)
      setPauseOption('')
      setPauseReason('')
      onChanged()
    } catch (err) {
      setActionError(toUserMessage(err))
    } finally {
      setPauseSaving(false)
    }
  }

  const confirmPauseTask = async () => {
    if (!pauseTarget) return
    setPauseSaving(true)
    setActionError(null)
    try {
      await taskService.pause(
        pauseTarget.id,
        pauseOption
          ? { pause_type: 'BREAK', break_option: pauseOption, reason: pauseReason.trim() }
          : { pause_type: 'ANOTHER_REASON', reason: pauseReason.trim() },
      )
      setPauseTarget(null)
      setPauseOption('')
      setPauseReason('')
      onChanged()
    } catch (err) {
      setActionError(toUserMessage(err))
    } finally {
      setPauseSaving(false)
    }
  }

  const colCount = (recurring ? 1 : 0) + (
    view === 'completed'
      ? 22
      : view === 'review'
        ? 17
        : view === 'submitted'
          ? 18
          : view === 'department_requests'
            ? 13
            : 14)

  return (
    <div ref={tableRef} className="space-y-3">
      <TaskToast message={taskToast} onClose={() => setTaskToast(null)} />
      {actionError && (
        <div className="flex items-center justify-between rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="ml-3 font-semibold hover:underline">
            Dismiss
          </button>
        </div>
      )}

      <div className="overflow-hidden rounded-lg border border-[#dfe1e6] bg-white shadow-[0_1px_3px_rgba(9,30,66,0.08)]">
        <div
          ref={scrollContainerRef}
          className="jira-task-table-scroll overflow-x-auto"
        >
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-[#dfe1e6] bg-[#f7f8f9] text-[12px] font-bold text-[#626f86]">
              <th className="w-[80px] px-2 py-2.5">Task ID</th>
              <th className="w-[72px] px-2 py-2.5 leading-tight">Sub Task<br />ID</th>
              <th className="w-[240px] min-w-[240px] max-w-[240px] px-2 py-2.5">Task</th>
              <th className="w-[112px] px-2 py-2.5">Assignee</th>
              <th className="w-[96px] px-2 py-2.5">Status</th>
              <th className="w-[84px] px-2 py-2.5">Priority</th>
              <th className="w-[104px] min-w-[104px] px-2 py-2.5">Reporter</th>
              {view !== 'completed' && <th className="w-[72px] min-w-[72px] px-2 py-2.5">Created By</th>}
              <th className="w-[132px] min-w-[132px] px-2 py-2.5">
                <div className="flex items-center gap-1.5">
                  <span>Due Date &amp; Deadline</span>
                  <button
                    type="button"
                    onClick={() => toggleSort('due')}
                    aria-label="Sort due dates"
                    className="rounded px-1 py-0.5 text-[12px] font-bold text-[#44546f] hover:bg-slate-200"
                  >
                    {sortBy === 'due' && sortDir === 'desc' ? '↓↑' : '↑↓'}
                  </button>
                </div>
              </th>
              <th className="w-[78px] min-w-[78px] px-2 py-2.5">
                <div className="flex items-center gap-1">
                  <span>Days To Go</span>
                  <button
                    type="button"
                    onClick={() => toggleSort('days')}
                    aria-label="Sort days to go"
                    className="rounded px-1 py-0.5 text-[12px] font-bold text-[#44546f] hover:bg-slate-200"
                  >
                    {sortBy === 'days' && sortDir === 'desc' ? '↓↑' : '↑↓'}
                  </button>
                </div>
              </th>
              <th className="w-[70px] px-2 py-2.5">Allotted Time</th>
              <th className="w-[66px] px-2 py-2.5">Time Taken</th>
              {view === 'review' && (
                <>
                  <th className="w-[96px] min-w-[96px] px-2 py-2.5">Submitted On</th>
                  <th className="w-[80px] min-w-[80px] px-2 py-2.5">Task Sheet Link</th>
                  <th className="w-[100px] min-w-[100px] px-2 py-2.5">Employee Remarks</th>
                  <th className="w-[80px] min-w-[80px] px-2 py-2.5">Submitted Proofs</th>
                </>
              )}
              {view === 'submitted' && (
                <>
                  <th className="w-[96px] min-w-[96px] px-2 py-2.5">Submitted On</th>
                  <th className="w-[80px] min-w-[80px] px-2 py-2.5">Task Sheet Link</th>
                  <th className="w-[78px] min-w-[78px] px-2 py-2.5">Attachments</th>
                  <th className="w-[100px] min-w-[100px] px-2 py-2.5">Employee Remarks</th>
                </>
              )}
              {view === 'completed' && (
                <>
                  <th className="w-[80px] min-w-[80px] px-2 py-2.5">Quality</th>
                  <th className="w-[66px] min-w-[66px] px-2 py-2.5">Rating</th>
                  <th className="w-[80px] min-w-[80px] px-2 py-2.5">Task Sheet Link</th>
                  <th className="w-[78px] min-w-[78px] px-2 py-2.5">Attachments</th>
                  <th className="w-[100px] min-w-[100px] px-2 py-2.5">Employee Remarks</th>
                  <th className="w-[100px] min-w-[100px] px-2 py-2.5">Admin Remarks</th>
                  <th className="w-[72px] px-2 py-2.5 text-center">Rework Count</th>
                  <th className="w-[88px] min-w-[88px] px-2 py-2.5">Approved By</th>
                  <th className="w-[72px] min-w-[72px] px-2 py-2.5">Created By</th>
                  <th className="w-[96px] min-w-[96px] px-2 py-2.5">{recurring ? 'Finished On' : 'Completed On'}</th>
                </>
              )}
              {recurring && <th className="w-[80px] min-w-[80px] px-2 py-2.5 text-center">History</th>}
              <th className="w-[112px] min-w-[112px] px-2 py-2.5">{isRequestView ? 'Request Decision' : 'Timer Actions'}</th>
              {view !== 'review' && view !== 'completed' && !isRequestView && (
                <th className="w-[36px] px-1 py-2.5 text-center" aria-label="Settings">
                  <Settings size={14} className="inline text-[#626f86]" aria-hidden />
                </th>
              )}
            </tr>
          </thead>

          <tbody className="divide-y divide-[#f1f2f4] text-[13px] text-[#172b4d]">
            {items.length === 0 ? (
              <tr>
                <td colSpan={colCount} className="px-6 py-12 text-center text-sm text-[#626f86]">
                  No tasks match the current view and filters.
                </td>
              </tr>
            ) : (
              groupedSections.map((section) => (
                <Fragment key={section.key}>
                  {groupBy !== 'none' && (
                    <tr className="bg-[#f8fafc]">
                      <td colSpan={colCount} className="px-4 py-2 text-xs font-bold uppercase tracking-wide text-[#44546f]">
                        {section.label} ({section.rows.length})
                      </td>
                    </tr>
                  )}
                  {section.rows.map((task, rowIndex) => {
                    const assignmentRows = task.assignment_id
                      ? section.rows.filter((row) => row.id === task.id && row.assignment_id)
                      : []
                    const isFirstAssignmentRow = !task.assignment_id || assignmentRows[0] === task
                    const sharedRowSpan = Math.max(1, assignmentRows.length)
                    const isInterTeamStep = Boolean(task.inter_team_workflow_id && task.inter_team_code)
                    const isFirstWorkflowRow = isInterTeamStep && (
                      rowIndex === 0 || section.rows[rowIndex - 1]?.inter_team_workflow_id !== task.inter_team_workflow_id
                    )
                    let workflowRowSpan = 1
                    if (isFirstWorkflowRow) {
                      while (section.rows[rowIndex + workflowRowSpan]?.inter_team_workflow_id === task.inter_team_workflow_id) {
                        workflowRowSpan += 1
                      }
                    }
                    const isClosed = FINISHED_STATUSES.includes(task.status)
                    const statusStyle = STATUS_STYLE[task.status] ?? STATUS_STYLE.NOT_STARTED
                    const prioStyle = PRIORITY_UI[task.priority] ?? PRIORITY_UI.MEDIUM
                    const isMutating = mutatingId === task.id
                    const isAssigneeMenuOpen = openMenu?.taskId === task.id && openMenu.field === 'assignee'
                    const isSharedTask = (task.assignees?.length ?? 0) > 1 && !task.assignment_id && !task.assigned_to_employee_id
                    const isStatusMenuOpen = openMenu?.taskId === task.id && openMenu.field === 'status'
                    const isPriorityMenuOpen = openMenu?.taskId === task.id && openMenu.field === 'priority'
                    const isReporterMenuOpen = openMenu?.taskId === task.id && openMenu.field === 'reporter'

                    const allAtts = task.attachments ?? []
                    const submissionAtts = allAtts.filter((a) => !a.is_creation_attachment)
                    const proofAtts = submissionAtts.length > 0 ? submissionAtts : allAtts
                    const editable = canEditTask ? canEditTask(task) : true
                    const rowCanEdit =
                      editable && !isClosed && view !== 'review' && view !== 'submitted' && view !== 'completed' && !isRequestView
                    // HRMS: the receiving team lead / admin may only reassign a request, inside the task's department.
                    const canReassign = rowCanEdit || (isRequestView && !isSharedTask)
                    const assigneeChoices = isRequestView
                      ? employees.filter((emp) => emp.department_id === task.department_id && emp.employment_status !== 'INACTIVE')
                      : employees
                    const rowCanDelete = canDeleteTask ? canDeleteTask(task) : true
                    const showTrailingCol = view !== 'review' && view !== 'completed' && !isRequestView
                    // Deleting a recurring task removes its schedule; days with logged time stay as history.
                    const hasLoggedTime = !recurring && Number(task.total_time_taken) > 0
                    const isDeleteDisabled = hasLoggedTime || !rowCanDelete
                    const isMyTask = Boolean(currentEmployeeId && task.assigned_to_employee_id === currentEmployeeId)
                    const isMoreMenuOpen = openMenu?.taskId === task.id && openMenu.field === 'row_more'
                    const qualityInfo = QUALITY_OPTIONS.find((q) => q.value === task.quality_of_task)

                    return (
                      <tr key={task.assignment_id ?? task.id} className="transition-colors hover:bg-[#f8fafc]">
                        {/* Task ID */}
                        {isInterTeamStep ? isFirstWorkflowRow && <td rowSpan={workflowRowSpan} className="whitespace-nowrap px-2 py-2 align-middle">
                          <span className="inline-block whitespace-nowrap rounded bg-[#f1f2f4] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#44546f]">
                            {task.inter_team_code}
                          </span>
                          {task.adops_code && <span className="mt-0.5 block text-[10.5px] font-semibold text-[#b42318]">{task.adops_code}</span>}
                        </td> : isFirstAssignmentRow && <td rowSpan={sharedRowSpan} className="whitespace-nowrap px-2 py-2 align-middle">
                          <span className="inline-block whitespace-nowrap rounded bg-[#f1f2f4] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#44546f]">
                            {task.task_code}
                          </span>
                          {task.adops_code && <span className="mt-0.5 block text-[10.5px] font-semibold text-[#b42318]">{task.adops_code}</span>}
                        </td>}

                        {/* Sub Task ID */}
                        {isFirstAssignmentRow && <td rowSpan={sharedRowSpan} className="whitespace-nowrap px-2 py-2 align-middle">
                          {task.sub_task_code && isRequestView ? (
                            <span className="whitespace-nowrap text-[12px] font-medium text-[#44546f]">{task.sub_task_code}</span>
                          ) : task.sub_task_code ? (
                            <button
                              type="button"
                              onClick={() => onOpenTask(task.id)}
                              className="whitespace-nowrap text-[12px] font-medium text-[#0c66e4] underline hover:text-[#0055cc]"
                            >
                              {task.sub_task_code}
                            </button>
                          ) : (
                            <span className="text-xs text-[#94a3b8]">—</span>
                          )}
                        </td>}

                        {/* Task Name */}
                        {isFirstAssignmentRow && <td rowSpan={sharedRowSpan} className="w-[240px] min-w-[240px] max-w-[240px] px-2 py-2 align-middle">
                          <div className="flex items-center gap-1.5">
                            {isRequestView ? (
                              <span className="flex min-w-0 cursor-default items-center gap-1.5 text-left font-medium text-[#172b4d]">
                                <Zap size={13} className="shrink-0 text-[#ea580c]" aria-hidden />
                                <span className="truncate">{task.task_name}</span>
                              </span>
                            ) : (
                            <button
                              type="button"
                              onClick={() => onOpenTask(task.id)}
                              className="flex min-w-0 items-center gap-1.5 text-left font-medium text-[#172b4d] hover:text-[#0c66e4]"
                            >
                              <Zap size={13} className="shrink-0 text-[#ea580c]" aria-hidden />
                              <span className="truncate">{task.task_name}</span>
                            </button>
                            )}
                            {task.recurring_source_id && (
                              <span className="inline-flex shrink-0 items-center gap-1 rounded border border-[#bbf7d0] bg-[#f0fdf4] px-1.5 py-0.5 text-[10px] font-semibold text-[#16a34a]">
                                <Repeat2 size={10} aria-hidden /> Recurring
                              </span>
                            )}
                          </div>
                        </td>}

                        {/* Assignee (inline dropdown) */}
                        <td className="relative px-2 py-2">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={!canReassign || isMutating || isSharedTask}
                              aria-label={isSharedTask ? `Assignees of ${taskCodeLabel(task)}: ${task.assignee_name}` : `Change assignee for ${taskCodeLabel(task)}`}
                              onClick={(e) => toggleCellMenu(task.id, 'assignee', e.currentTarget)}
                              className={`group inline-flex max-w-[170px] items-center gap-1.5 rounded-md border px-1.5 py-1 text-left transition ${
                                isAssigneeMenuOpen
                                  ? 'border-[#0c66e4] bg-white ring-2 ring-[#0c66e4]/15'
                                  : canReassign
                                    ? 'border-transparent hover:border-[#dfe1e6] hover:bg-white'
                                    : 'border-transparent'
                              } disabled:cursor-default disabled:hover:border-transparent`}
                            >
                              {isSharedTask ? (
                                <>
                                  <span className="flex shrink-0 -space-x-1.5" aria-hidden>
                                    {task.assignees!.slice(0, 3).map((assignee) => (
                                      <span
                                        key={assignee.assignment_id}
                                        className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-white text-[10px] font-bold text-white"
                                        style={{ backgroundColor: avatarColorFor(assignee.name) }}
                                      >
                                        {avatarInitials(assignee.name)}
                                      </span>
                                    ))}
                                  </span>
                                  <span className="min-w-0 truncate text-[13px] font-medium text-[#172b4d]">
                                    {task.assignees!.map((person) => shortEmployeeName(person.name)).join(', ')}
                                  </span>
                                </>
                              ) : task.assignee_name ? (
                                <>
                                  <span
                                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
                                    style={{ backgroundColor: avatarColorFor(task.assignee_name) }}
                                  >
                                    {avatarInitials(task.assignee_name)}
                                  </span>
                                  <span className="truncate text-[13px] font-medium text-[#172b4d]">{shortEmployeeName(task.assignee_name)}</span>
                                </>
                              ) : (
                                <>
                                  <UserRound size={15} className="shrink-0 text-[#94a3b8]" aria-hidden />
                                  <span className="text-[12px] text-[#64748b]">Unassigned</span>
                                </>
                              )}
                            </button>
                            {rowCanEdit && task.assigned_to_employee_id && (
                              <button
                                type="button"
                                disabled={isMutating}
                                title="Unassign"
                                aria-label={`Unassign ${taskCodeLabel(task)}`}
                                onClick={() => void patchTask(task.id, { assigned_to_employee_id: null })}
                                className="rounded p-0.5 text-[#94a3b8] hover:bg-slate-100 hover:text-[#475569]"
                              >
                                <X size={12} aria-hidden />
                              </button>
                            )}
                          </div>

                          {isAssigneeMenuOpen &&
                            renderPortalMenu(
                              <div
                                role="listbox"
                                aria-label="Assignee options"
                                className="max-h-64 w-64 overflow-y-auto rounded-lg border border-[#dfe1e6] bg-white py-1.5 shadow-[0_10px_30px_rgba(9,30,66,0.16)]"
                              >
                              {!isRequestView && (
                              <button
                                type="button"
                                onClick={() => void patchTask(task.id, { assigned_to_employee_id: null })}
                                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] text-[#172b4d] hover:bg-[#f1f5f9]"
                              >
                                <UserRound size={15} className="text-[#5b46c4]" aria-hidden />
                                <span>Unassigned</span>
                              </button>
                              )}
                              {isRequestView && assigneeChoices.length === 0 && (
                                <p className="px-3 py-2 text-[12px] text-[#64748b]">No active employees in this department.</p>
                              )}
                              {assigneeChoices.map((emp) => {
                                const display = formatEmployeeOptionLabel(emp)
                                const nameForAvatar =
                                  [emp.first_name, emp.last_name].filter(Boolean).join(' ').trim() || emp.user.email
                                const selected = emp.id === task.assigned_to_employee_id
                                return (
                                  <button
                                    key={emp.id}
                                    type="button"
                                    onClick={() => void patchTask(task.id, { assigned_to_employee_id: emp.id })}
                                    className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[13px] hover:bg-[#eff6ff] ${
                                      selected ? 'bg-[#eff6ff] font-medium' : ''
                                    }`}
                                  >
                                    <span className="flex min-w-0 items-center gap-2.5">
                                      <span
                                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
                                        style={{ backgroundColor: avatarColorFor(nameForAvatar) }}
                                      >
                                        {avatarInitials(nameForAvatar)}
                                      </span>
                                      <span className="truncate text-[#172b4d]">{display}</span>
                                    </span>
                                    {selected && <Check size={14} className="shrink-0 text-[#10b981]" aria-hidden />}
                                  </button>
                                )
                              })}
                            </div>,
                              { maxHeight: 260, widthPx: 256 },
                            )}
                        </td>

                        {/* Status (inline pill dropdown) */}
                        <td className="relative px-2 py-2">
                          {(() => {
                            if (isWaitingAdopsFinal(task)) {
                              return (
                                <span title="This task unlocks after every project in the Adops flow is approved." className="whitespace-nowrap rounded border border-[#ffe58f] bg-[#fffbe6] px-2 py-0.5 text-[12px] font-medium text-[#ad6800]">
                                  Waiting for projects
                                </span>
                              )
                            }
                            const canChangeStatus = (rowCanEdit || isMyTask) && !isClosed && !isRequestView
                            return (
                              <button
                                type="button"
                                disabled={isMutating || !canChangeStatus}
                                aria-label={`Change status for ${taskCodeLabel(task)}`}
                                onClick={(e) => toggleCellMenu(task.id, 'status', e.currentTarget)}
                                className={`inline-flex items-center gap-1 whitespace-nowrap rounded border px-2 py-0.5 text-[12px] font-medium ${statusStyle.pill} ${
                                  canChangeStatus ? 'cursor-pointer hover:brightness-95' : 'cursor-default'
                                }`}
                              >
                                <span>{statusStyle.label}</span>
                                {canChangeStatus && <ChevronDown size={11} className="opacity-70" aria-hidden />}
                              </button>
                            )
                          })()}

                          {isStatusMenuOpen &&
                            renderPortalMenu(
                              <div
                                role="listbox"
                                aria-label="Status options"
                                className="w-44 rounded-lg border border-[#dfe1e6] bg-white py-1.5 shadow-[0_10px_30px_rgba(9,30,66,0.16)]"
                              >
                                {STATUS_MENU_ITEMS.map((item) => {
                                  const active = task.status === item.value
                                  return (
                                    <button
                                      key={item.value}
                                      type="button"
                                      onClick={() => void patchTask(task.id, { status: item.value })}
                                      className="flex w-full items-center justify-between px-3 py-2 text-left text-[13px] font-medium text-[#172b4d] hover:bg-[#f1f5f9]"
                                    >
                                      <span className="flex items-center gap-2.5">
                                        <span
                                          className="h-2.5 w-2.5 rounded-full"
                                          style={{ backgroundColor: item.dot }}
                                        />
                                        <span className={active ? 'font-bold' : ''}>{item.label}</span>
                                      </span>
                                      {active && <Check size={14} className="text-[#10b981]" aria-hidden />}
                                    </button>
                                  )
                                })}
                              </div>,
                              { maxHeight: 260, widthPx: 176 },
                            )}
                        </td>

                        {/* Priority (inline dropdown) */}
                        <td className="relative px-2 py-2">
                          <button
                            type="button"
                            disabled={!rowCanEdit || isMutating}
                            aria-label={`Change priority for ${taskCodeLabel(task)}`}
                            onClick={(e) => toggleCellMenu(task.id, 'priority', e.currentTarget)}
                            className={`inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[12px] font-semibold ${prioStyle.cls} ${
                              rowCanEdit ? 'hover:bg-slate-100' : ''
                            } disabled:cursor-default`}
                          >
                            <PriorityIcon priority={task.priority} />
                            <span>{prioStyle.label}</span>
                          </button>

                          {isPriorityMenuOpen &&
                            renderPortalMenu(
                              <div
                                role="listbox"
                                aria-label="Priority options"
                                className="w-36 rounded-lg border border-[#dfe1e6] bg-white py-1.5 shadow-[0_10px_30px_rgba(9,30,66,0.16)]"
                              >
                                {(['LOW', 'MEDIUM', 'HIGH'] as TaskPriority[]).map((p) => (
                                  <button
                                    key={p}
                                    type="button"
                                    onClick={() => void patchTask(task.id, { priority: p })}
                                    className={`flex w-full items-center justify-between px-3 py-2 text-left text-[12px] font-semibold hover:bg-[#f1f5f9] ${PRIORITY_UI[p].cls}`}
                                  >
                                    <span className="flex items-center gap-1.5">
                                      <PriorityIcon priority={p} />
                                      <span>{PRIORITY_UI[p].label}</span>
                                    </span>
                                    {task.priority === p && <Check size={13} className="text-[#10b981]" aria-hidden />}
                                  </button>
                                ))}
                              </div>,
                              { maxHeight: 160, widthPx: 144 },
                            )}
                        </td>

                        {/* Reporter (inline dropdown) */}
                        <td className="relative px-2 py-2">
                          <button
                            type="button"
                            disabled={!rowCanEdit || isMutating}
                            aria-label={`Change reporter for ${taskCodeLabel(task)}`}
                            onClick={(e) => toggleCellMenu(task.id, 'reporter', e.currentTarget)}
                            className={`inline-flex max-w-[100px] items-center gap-1.5 rounded px-1 py-0.5 ${
                              rowCanEdit ? 'hover:bg-slate-100' : ''
                            } disabled:cursor-default`}
                          >
                            {task.reporter_name ? (
                              <>
                                <span
                                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
                                  style={{ backgroundColor: avatarColorFor(task.reporter_name) }}
                                >
                                  {avatarInitials(task.reporter_name)}
                                </span>
                                <span className="truncate text-[13px] text-[#172b4d]">{task.reporter_name}</span>
                              </>
                            ) : (
                              <span className="text-xs text-[#64748b]">
                                {rowCanEdit ? 'Select reporter' : 'Unassigned'}
                              </span>
                            )}
                            {rowCanEdit && <ChevronDown size={11} className="shrink-0 text-[#94a3b8]" aria-hidden />}
                          </button>

                          {isReporterMenuOpen &&
                            renderPortalMenu(
                              <div
                                role="listbox"
                                aria-label="Reporter options"
                                className="max-h-60 w-56 overflow-y-auto rounded-lg border border-[#dfe1e6] bg-white py-1.5 shadow-[0_10px_30px_rgba(9,30,66,0.16)]"
                              >
                                <button
                                  type="button"
                                  onClick={() => void patchTask(task.id, { reporter_user_id: null })}
                                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] text-[#64748b] hover:bg-[#f1f5f9]"
                                >
                                  Clear reporter
                                </button>
                                {reporters.map((rep) => {
                                  const active = task.reporter_user_id === rep.id
                                  return (
                                    <button
                                      key={rep.id}
                                      type="button"
                                      onClick={() => void patchTask(task.id, { reporter_user_id: rep.id })}
                                      className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[13px] hover:bg-[#eff6ff] ${
                                        active ? 'bg-[#eff6ff] font-medium' : ''
                                      }`}
                                    >
                                      <span className="flex min-w-0 items-center gap-2">
                                        <span
                                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
                                          style={{ backgroundColor: avatarColorFor(rep.name) }}
                                        >
                                          {avatarInitials(rep.name)}
                                        </span>
                                        <span className="truncate text-[#172b4d]">
                                          {rep.name}
                                          {rep.isMe ? ' (me)' : ''}
                                        </span>
                                      </span>
                                      {active && <Check size={13} className="text-[#10b981]" aria-hidden />}
                                    </button>
                                  )
                                })}
                              </div>,
                              { maxHeight: 240, widthPx: 224 },
                            )}
                        </td>

                        {/* Created By (shown here for non-completed tabs) */}
                        {view !== 'completed' && (
                          <td className="max-w-[72px] truncate whitespace-nowrap px-2 py-2 text-[12px] text-[#475569]">
                            {task.created_by_name || task.reporter_name || '—'}
                          </td>
                        )}

                        {/* Due Date & Deadline */}
                        <td className="px-2 py-2">
                          {!rowCanEdit ? (
                            <div className="whitespace-nowrap text-[12px] text-[#475569]">
                              <div>{task.due_date ? formatDisplayDate(task.due_date) : '—'}</div>
                              {task.due_time && (
                                <div className="text-[11px] text-[#64748b]">{formatTime12h(task.due_time)}</div>
                              )}
                            </div>
                          ) : (
                            <div className="space-y-0.5">
                              <DateCalendarInput
                                value={task.due_date ?? ''}
                                emptyLabel="Set date"
                                ariaLabel={`Due date for ${taskCodeLabel(task)}`}
                                buttonClassName="h-7 w-[140px] border-[#dfe1e6] font-medium text-[#172b4d]"
                                onChange={(iso) => void patchTask(task.id, { due_date: iso })}
                                onClear={() => void patchTask(task.id, { due_date: null })}
                              />
                              {task.due_time && (
                                <div className="pl-1 text-[11px] text-[#64748b]">{formatTime12h(task.due_time)}</div>
                              )}
                            </div>
                          )}
                        </td>

                        {/* Days To Go */}
                        <td className="px-2 py-2">
                          <DaysToGoBadge task={task} view={view} />
                        </td>

                        {/* Allotted Time */}
                        <td className="whitespace-nowrap px-2 py-2 text-[12px] text-[#475569]">
                          {formatCompactHours(task.allotted_time, false)}
                        </td>

                        {/* Time Taken */}
                        <td className="whitespace-nowrap px-2 py-2 text-[12px] font-medium text-[#0c66e4]">
                          <div>{formatCompactHours(task.total_time_taken ?? 0, true)}</div>
                          {task.status === 'PAUSED' && formatBreakRemaining(task.id) && (
                            <div className="mt-0.5 text-[11px] font-semibold text-[#c27827]">
                              {formatBreakRemaining(task.id)}
                            </div>
                          )}
                        </td>

                        {/* Review columns */}
                        {view === 'review' && (
                          <>
                            <td className="whitespace-nowrap px-2 py-2 text-[12px] text-[#475569]">
                              {formatDateTimeShort(task.submitted_date)}
                            </td>
                            <td className="px-2 py-2">
                              {task.task_sheet_link ? (
                                <a
                                  href={task.task_sheet_link}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="whitespace-nowrap text-[12px] text-[#0c66e4] hover:underline"
                                >
                                  Open submission link
                                </a>
                              ) : (
                                <span className="text-xs text-[#94a3b8]">—</span>
                              )}
                            </td>
                            <td className="max-w-[160px] px-2 py-2 text-[12px] text-[#475569]">
                              <ExpandableText text={task.employee_remarks} className="break-words" />
                            </td>
                            <td className="px-2 py-2">
                              {proofAtts.length === 0 ? (
                                <span className="text-[12px] text-[#94a3b8]">No attachments</span>
                              ) : (
                                <div className="flex flex-col gap-1">
                                  {proofAtts.map((att) => (
                                    <div key={att.id} className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        title="Preview attachment"
                                        aria-label={`Preview ${att.filename}`}
                                        onClick={() => void openAttachmentPreview(task.id, att)}
                                        className="text-[#0c66e4] hover:text-[#0055cc]"
                                      >
                                        <Eye size={13} aria-hidden />
                                      </button>
                                      <button
                                        type="button"
                                        title="Download attachment"
                                        aria-label={`Download ${att.filename}`}
                                        onClick={() => void taskService.downloadAttachment(task.id, att.id, att.filename)}
                                        className="text-[#0c66e4] hover:text-[#0055cc]"
                                      >
                                        <Download size={13} aria-hidden />
                                      </button>
                                      <span className="max-w-[56px] truncate text-[12px] text-[#0c66e4]">
                                        {att.filename}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </td>
                          </>
                        )}

                        {/* Submitted columns (Attachments before Employee Remarks) */}
                        {view === 'submitted' && (
                          <>
                            <td className="whitespace-nowrap px-2 py-2 text-[12px] text-[#475569]">
                              {formatDateTimeShort(task.submitted_date)}
                            </td>
                            <td className="px-2 py-2">
                              {task.task_sheet_link ? (
                                <a
                                  href={task.task_sheet_link}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="whitespace-nowrap text-[12px] text-[#0c66e4] hover:underline"
                                >
                                  Open submission link
                                </a>
                              ) : (
                                <span className="text-xs text-[#94a3b8]">—</span>
                              )}
                            </td>
                            <td className="px-2 py-2">
                              {proofAtts.length === 0 ? (
                                <span className="text-[12px] text-[#94a3b8]">No attachments</span>
                              ) : (
                                <div className="flex flex-col gap-1">
                                  {proofAtts.map((att) => (
                                    <div key={att.id} className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        title="Preview attachment"
                                        aria-label={`Preview ${att.filename}`}
                                        onClick={() => void openAttachmentPreview(task.id, att)}
                                        className="text-[#0c66e4] hover:text-[#0055cc]"
                                      >
                                        <Eye size={13} aria-hidden />
                                      </button>
                                      <button
                                        type="button"
                                        title="Download attachment"
                                        aria-label={`Download ${att.filename}`}
                                        onClick={() => void taskService.downloadAttachment(task.id, att.id, att.filename)}
                                        className="text-[#0c66e4] hover:text-[#0055cc]"
                                      >
                                        <Download size={13} aria-hidden />
                                      </button>
                                      <span className="max-w-[56px] truncate text-[12px] text-[#0c66e4]">
                                        {att.filename}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="max-w-[160px] px-2 py-2 text-[12px] text-[#475569]">
                              <ExpandableText text={task.employee_remarks} className="break-words" />
                            </td>
                          </>
                        )}

                        {/* Completed columns */}
                        {view === 'completed' && (
                          <>
                            <td className="px-2 py-2">
                              {qualityInfo ? (
                                <span
                                  className={`inline-flex whitespace-nowrap rounded border px-2 py-0.5 text-[11px] font-semibold ${qualityInfo.pill}`}
                                >
                                  {qualityInfo.label}
                                </span>
                              ) : (
                                <span className="text-xs text-[#94a3b8]">—</span>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-2 py-2">
                              {task.rating ? (
                                <span
                                  aria-label={`${task.rating} out of 5 stars`}
                                  className="tracking-wider text-[#f5c400]"
                                >
                                  {'★'.repeat(Math.min(5, task.rating))}
                                </span>
                              ) : (
                                <span className="text-xs text-[#94a3b8]">—</span>
                              )}
                            </td>
                            <td className="px-2 py-2">
                              {task.task_sheet_link ? (
                                <a
                                  href={task.task_sheet_link}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-[12px] text-[#0c66e4] hover:underline"
                                >
                                  Open
                                </a>
                              ) : (
                                <span className="text-xs text-[#94a3b8]">—</span>
                              )}
                            </td>
                            <td className="px-2 py-2">
                              {proofAtts.length === 0 ? (
                                <span className="text-xs text-[#94a3b8]">—</span>
                              ) : (
                                <div className="flex flex-col gap-1">
                                  {proofAtts.map((att) => (
                                    <div key={att.id} className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        title="Preview attachment"
                                        aria-label={`Preview ${att.filename}`}
                                        onClick={() => void openAttachmentPreview(task.id, att)}
                                        className="text-[#0c66e4] hover:text-[#0055cc]"
                                      >
                                        <Eye size={13} aria-hidden />
                                      </button>
                                      <button
                                        type="button"
                                        title="Download attachment"
                                        aria-label={`Download ${att.filename}`}
                                        onClick={() => void taskService.downloadAttachment(task.id, att.id, att.filename)}
                                        className="text-[#0c66e4] hover:text-[#0055cc]"
                                      >
                                        <Download size={13} aria-hidden />
                                      </button>
                                      <span className="max-w-[56px] truncate text-[12px] text-[#0c66e4]">
                                        {att.filename}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="max-w-[160px] px-2 py-2 text-[12px] text-[#475569]">
                              <ExpandableText text={task.employee_remarks} className="break-words" />
                            </td>
                            <td className="max-w-[160px] px-2 py-2 text-[12px] text-[#475569]">
                              <ExpandableText text={task.admin_remarks} className="break-words" />
                            </td>
                            <td className="px-2 py-2 text-center text-[12px] text-[#475569]">
                              {task.rework_count ?? 0}
                            </td>
                            <td className="whitespace-nowrap px-2 py-2 text-[12px] text-[#475569]">
                              {task.approved_by_name || '—'}
                            </td>
                            <td className="whitespace-nowrap px-2 py-2 text-[12px] text-[#475569]">
                              {task.created_by_name || task.reporter_name || '—'}
                            </td>
                            <td className="whitespace-nowrap px-2 py-2 text-[12px] text-[#475569]">
                              {recurring && !task.reviewed_date && task.due_date ? formatDisplayDate(task.due_date) : formatDateTimeShort(task.reviewed_date)}
                            </td>
                          </>
                        )}

                        {recurring && (
                          <td className="px-2 py-2 text-center">
                            {task.recurring_source_id ? (
                              <button
                                type="button"
                                title="View recurring history"
                                aria-label={`View history of ${task.task_code}`}
                                onClick={() => setHistoryTask(task)}
                                className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[12px] font-medium text-[#0c66e4] hover:bg-[#eff6ff]"
                              >
                                <Eye size={15} aria-hidden />
                                <span>View</span>
                              </button>
                            ) : null}
                          </td>
                        )}

                        {/* Timer Actions / Review Buttons / Done Tag */}
                        <td className="px-2 py-2">
                          <div className="relative flex items-center gap-1.5">
                            {isRequestView ? (
                              <>
                                <button
                                  type="button"
                                  disabled={isMutating}
                                  onClick={() => void decideDepartmentRequest(task.id, 'APPROVE')}
                                  className="inline-flex items-center gap-1 rounded-md bg-[#16a34a] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#15803d] disabled:opacity-60"
                                >
                                  <Check size={12} aria-hidden /> Approve
                                </button>
                                <button
                                  type="button"
                                  disabled={isMutating}
                                  onClick={(e) => toggleCellMenu(task.id, 'reject_request', e.currentTarget)}
                                  className="inline-flex items-center gap-1 rounded-md bg-[#ef4444] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#dc2626] disabled:opacity-60"
                                >
                                  <X size={12} aria-hidden /> Reject
                                </button>
                                {openMenu?.taskId === task.id && openMenu.field === 'reject_request' && renderPortalMenu(
                                  <div
                                    role="dialog"
                                    aria-label="Reject this task request?"
                                    className="w-56 rounded-lg border border-[#dfe1e6] bg-white p-3 text-left shadow-[0_10px_30px_rgba(9,30,66,0.16)]"
                                  >
                                    <p className="text-[12.5px] font-semibold text-[#172b4d]">Reject this task request?</p>
                                    <p className="mt-1 text-[11.5px] text-[#64748b]">The requester will be notified.</p>
                                    <div className="mt-2.5 flex justify-end gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => setOpenMenu(null)}
                                        className="rounded border border-[#d9d9d9] px-2 py-0.5 text-[11.5px] text-[#172b4d]"
                                      >
                                        No
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => void decideDepartmentRequest(task.id, 'REJECT')}
                                        className="rounded bg-[#ef4444] px-2 py-0.5 text-[11.5px] font-semibold text-white"
                                      >
                                        Yes, reject
                                      </button>
                                    </div>
                                  </div>,
                                  { maxHeight: 120, widthPx: 224, alignRight: true },
                                )}
                              </>
                            ) : view === 'review' && recurring ? (
                              // HRMS: recurring days are reviewed one by one inside the history.
                              <span className="text-[13px] text-[#94a3b8]">—</span>
                            ) : view === 'review' ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openApproveModal(task)}
                                  className="rounded-md bg-[#16a34a] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#15803d]"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openReworkModal(task)}
                                  className="rounded-md border border-[#fda4af] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#e11d48] hover:bg-[#fff1f2]"
                                >
                                  Rework
                                </button>
                              </>
                            ) : task.status === 'COMPLETED' ? (
                              <span className="inline-flex items-center rounded border border-[#bbf7d0] bg-[#f0fdf4] px-2 py-0.5 text-[11px] font-semibold text-[#16a34a]">
                                ✓ Done
                              </span>
                            ) : RECURRING_OUTCOMES.includes(task.status) ? (
                              <span className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${statusStyle.pill}`}>
                                {statusStyle.label}
                              </span>
                            ) : task.status === 'SUBMITTED' || task.status === 'RESUBMITTED' ? (
                              <span className="inline-flex items-center rounded border border-[#bae6fd] bg-[#eff6ff] px-2 py-0.5 text-[11px] font-semibold text-[#0284c7]">
                                In Review
                              </span>
                            ) : isMyTask ? (
                              task.status === 'IN_PROGRESS' ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={isMutating}
                                    onClick={() => {
                                      setPauseTarget(task)
                                      setPauseTab('break')
                                      setPauseOption('')
                                      setPauseReason('')
                                    }}
                                    className="inline-flex items-center gap-1.5 rounded-[7px] border border-[#f59e0b] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#b45309] transition-colors hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    <PauseCircle size={13} aria-hidden /> Pause
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openSubmitModal(task, false)}
                                    className="inline-flex items-center gap-1.5 rounded-[7px] bg-[#1677ff] px-3 py-1.5 text-[12px] font-semibold text-white shadow-sm transition-colors hover:bg-[#0958d9]"
                                  >
                                    <CheckCircle2 size={13} aria-hidden /> Submit
                                  </button>
                                </>
                              ) : task.status === 'PAUSED' ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={isMutating || hasMyActiveTask}
                                    onClick={() => {
                                      setBreakTimers((cur) => {
                                        const next = { ...cur }
                                        delete next[task.id]
                                        return next
                                      })
                                      void runTimerAction(task.id, () => resumeTaskWithAttendance(task.id))
                                    }}
                                    className="inline-flex items-center gap-1.5 rounded-[7px] bg-[#7c3aed] px-3 py-1.5 text-[12px] font-semibold text-white shadow-sm transition-colors hover:bg-[#6d28d9] disabled:cursor-not-allowed disabled:opacity-55"
                                  >
                                    <PlayCircle size={13} aria-hidden /> Resume
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openSubmitModal(task, false)}
                                    className="inline-flex items-center gap-1.5 rounded-[7px] border border-[#f5e1eb] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#172b4d] transition-colors hover:bg-slate-50"
                                  >
                                    <CheckCircle2 size={13} aria-hidden /> Submit
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isMutating || hasMyActiveTask}
                                  onClick={() => void runTimerAction(task.id, () => taskService.start(task.id))}
                                  className="inline-flex items-center gap-1.5 rounded-[7px] bg-[#16a34a] px-3 py-1.5 text-[12px] font-semibold text-white shadow-sm transition-colors hover:bg-[#15803d] disabled:cursor-not-allowed disabled:opacity-55"
                                >
                                  <PlayCircle size={13} aria-hidden /> Start
                                </button>
                              )
                            ) : (
                              <span className="text-[13px] text-[#94a3b8]">—</span>
                            )}
                          </div>
                        </td>

                        {/* Trailing delete / resubmit column */}
                        {showTrailingCol && (
                          <td className="relative px-2 py-2 text-center">
                            {view === 'submitted' ? (
                              isMyTask && (
                                <div className="inline-block">
                                  <button
                                    type="button"
                                    aria-label={`Submission actions for ${taskCodeLabel(task)}`}
                                    onClick={(e) => toggleCellMenu(task.id, 'row_more', e.currentTarget)}
                                    className="inline-flex rounded p-1 text-[#8590a2] hover:bg-slate-100 hover:text-[#172b4d]"
                                  >
                                    <MoreVertical size={15} aria-hidden />
                                  </button>
                                  {isMoreMenuOpen &&
                                    renderPortalMenu(
                                      <div className="w-32 rounded-lg border border-[#dfe1e6] bg-white py-1 shadow-lg">
                                        <button
                                          type="button"
                                          onClick={() => openSubmitModal(task, true)}
                                          className="block w-full px-3 py-1.5 text-left text-xs font-medium text-[#172b4d] hover:bg-[#f1f5f9]"
                                        >
                                          Resubmit
                                        </button>
                                      </div>,
                                      { maxHeight: 80, alignRight: true, widthPx: 128 },
                                    )}
                                </div>
                              )
                            ) : (
                              rowCanDelete && (
                                <button
                                  type="button"
                                  disabled={isDeleteDisabled}
                                  title={hasLoggedTime ? 'Time has been logged on this task' : 'Delete task'}
                                  aria-label={`Delete task ${taskCodeLabel(task)}`}
                                  onClick={() => setDeleteTarget(task)}
                                  className="inline-flex rounded p-1.5 text-rose-600 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent"
                                >
                                  <Trash2 size={14} aria-hidden />
                                </button>
                              )
                            )}
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </Fragment>
              ))
            )}
            {quickInlineOpen && onQuickInlineCreate && (
              <tr className="border-t border-[#dfe1e6] bg-[#fffafd]">
                <td colSpan={colCount} className="px-2 py-2">
                  <form className="flex min-w-[1250px] items-center gap-2" onSubmit={(event) => { event.preventDefault(); void submitQuickInline() }}>
                    <input
                      autoFocus
                      value={quickInlineName}
                      onChange={(e) => setQuickInlineName(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Escape') { setQuickInlineOpen(false); setQuickInlineName('') } }}
                      placeholder="What needs to be done? (Press Enter to create)"
                      className="h-10 min-w-64 flex-[2] rounded-md border border-[#D14E9A] bg-white px-3 text-sm text-[#172b4d] outline-none focus:ring-2 focus:ring-pink-100"
                    />
                    <select aria-label="Quick task assignee" disabled={selfAssignOnly} className="h-10 min-w-36 flex-1 rounded-md border border-[#f3c5e0] bg-white px-2 text-sm text-[#344054] disabled:cursor-not-allowed disabled:bg-[#fafafa] disabled:text-[#667085]" value={selfAssignOnly ? currentEmployeeId ?? '' : quickInlineAssignee} onChange={(e) => setQuickInlineAssignee(e.target.value)}>
                      {!selfAssignOnly && <option value="">Unassigned (Backlog)</option>}
                      {employees.filter((employee) => employee.employment_status === 'ACTIVE').map((employee) => <option key={employee.id} value={employee.id}>{formatEmployeeOptionLabel(employee)}</option>)}
                    </select>
                    <select aria-label="Quick task priority" className="h-10 min-w-28 flex-1 rounded-md border border-[#f3c5e0] bg-white px-2 text-sm text-[#344054]" value={quickInlinePriority} onChange={(e) => setQuickInlinePriority(e.target.value as TaskPriority)}>
                      {(['HIGH', 'MEDIUM', 'LOW'] as TaskPriority[]).map((priority) => <option key={priority} value={priority}>{TASK_PRIORITY_LABELS[priority]}</option>)}
                    </select>
                    <select aria-label="Quick task reporter" className="h-10 min-w-40 flex-1 rounded-md border border-[#f3c5e0] bg-white px-2 text-sm text-[#344054]" value={quickInlineReporter} onChange={(e) => setQuickInlineReporter(e.target.value)}>
                      <option value="">Reporter (optional)</option>
                      {reporters.map((reporter) => <option key={reporter.id} value={reporter.id}>{reporter.name}</option>)}
                    </select>
                    <input aria-label="Quick task due date" type="date" value={quickInlineDueDate} onChange={(e) => setQuickInlineDueDate(e.target.value)} className="h-10 min-w-36 rounded-md border border-[#f3c5e0] bg-white px-2 text-sm text-[#344054]" />
                    <input aria-label="Quick task deadline time" type="time" value={quickInlineDueTime} onChange={(e) => setQuickInlineDueTime(e.target.value)} className="h-10 min-w-32 rounded-md border border-[#f3c5e0] bg-white px-2 text-sm text-[#344054]" />
                    <div className="flex shrink-0 items-center gap-1 text-sm text-[#344054]">
                      <input aria-label="Quick task allotted hours" type="number" min="0" value={quickInlineHours} onChange={(e) => setQuickInlineHours(e.target.value)} className="h-10 w-16 rounded-md border border-[#f3c5e0] bg-white px-2" /> hrs
                      <input aria-label="Quick task allotted minutes" type="number" min="0" max="59" value={quickInlineMinutes} onChange={(e) => setQuickInlineMinutes(e.target.value)} className="h-10 w-16 rounded-md border border-[#f3c5e0] bg-white px-2" /> mins
                    </div>
                    <button type="submit" disabled={quickInlineSaving || !quickInlineName.trim()} className="h-10 shrink-0 rounded-md bg-[#D14E9A] px-4 text-xs font-semibold text-white hover:bg-[#B83681] disabled:opacity-50">{quickInlineSaving ? 'Creating...' : 'Create Task'}</button>
                    <button
                      type="button"
                      disabled={quickInlineSaving}
                      onClick={() => {
                        setQuickInlineOpen(false)
                        setQuickInlineName('')
                      }}
                      className="h-10 shrink-0 rounded-md border border-[#dfe1e6] bg-white px-3 text-xs font-medium text-[#44546f] hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                  </form>
                </td>
              </tr>
            )}
          </tbody>
        </table>
        </div>

        {/* Footer with + Create Task, + Quick Inline, count & refresh matching HRMS */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#dfe1e6] bg-white px-3.5 py-2.5">
          <div className="flex items-center gap-3">
            {onCreateTask && (
              <button
                type="button"
                onClick={onCreateTask}
                className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#D14E9A] px-3 py-1.5 text-[12px] font-semibold text-white shadow-sm transition-colors hover:bg-[#B83681]"
              >
                <Plus size={13} strokeWidth={2.5} aria-hidden />
                Create Task
              </button>
            )}
            {onQuickInlineCreate && (
              <button
                type="button"
                onClick={() => setQuickInlineOpen(true)}
                className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#2563eb] hover:underline"
              >
                <Plus size={13} strokeWidth={2.5} aria-hidden />
                Quick Inline
              </button>
            )}
          </div>

          <div className="ml-auto flex flex-wrap items-center justify-end gap-2 text-xs font-medium text-[#626f86]">
            <span>
              {sortedItems.length === 0
                ? '0 of 0'
                : `${(currentPage - 1) * pageSize + 1}–${Math.min(currentPage * pageSize, sortedItems.length)} of ${sortedItems.length}`}
            </span>
            {pageCount > 1 && (
              <div className="flex items-center gap-1" aria-label="Task table pagination">
                <button
                  type="button"
                  aria-label="Previous page"
                  disabled={currentPage <= 1}
                  onClick={() => setPage((value) => Math.max(1, value - 1))}
                  className="inline-flex items-center justify-center rounded border border-[#dfe1e6] bg-white p-1 text-[#44546f] hover:border-[#D14E9A] hover:text-[#D14E9A] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft size={14} aria-hidden />
                </button>
                <span className="min-w-12 text-center">{currentPage} / {pageCount}</span>
                <button
                  type="button"
                  aria-label="Next page"
                  disabled={currentPage >= pageCount}
                  onClick={() => setPage((value) => Math.min(pageCount, value + 1))}
                  className="inline-flex items-center justify-center rounded border border-[#dfe1e6] bg-white p-1 text-[#44546f] hover:border-[#D14E9A] hover:text-[#D14E9A] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronRight size={14} aria-hidden />
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={onRefresh}
              disabled={busy}
              aria-label="Refresh table"
              className="inline-flex items-center justify-center rounded p-1 text-[#44546f] hover:bg-slate-100 disabled:opacity-50"
            >
              <RefreshCw size={13} className={busy ? 'animate-spin' : ''} aria-hidden />
            </button>
          </div>
        </div>

      </div>

      {/* Approve Task Modal (HRMS design with star quality dropdown) */}
      {approveTarget &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/45 p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget && !reviewSaving) {
                setQualityDropdownOpen(false)
                setApproveTarget(null)
              }
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Approve Task"
              className="w-full max-w-[460px] rounded-[14px] bg-white p-6 shadow-[0_20px_60px_rgba(15,23,42,0.22)]"
            >
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-[16px] font-bold text-[#172b4d]">Approve Task</h3>
                <button
                  type="button"
                  disabled={reviewSaving}
                  onClick={() => {
                    setQualityDropdownOpen(false)
                    setApproveTarget(null)
                  }}
                  aria-label="Close approve modal"
                  className="rounded-lg p-1 text-[#64748b] hover:bg-slate-100 hover:text-[#172b4d]"
                >
                  <X size={17} />
                </button>
              </div>

              <div className="space-y-4">
                <div className="flex items-center gap-2.5 rounded-[10px] bg-[#f4f7fb] px-3.5 py-2.5">
                  <span className="shrink-0 rounded bg-[#eef4ff] px-2 py-0.5 text-[11px] font-bold text-[#2563eb]">
                    {approveTarget.sub_task_code || taskCodeLabel(approveTarget)}
                  </span>
                  <span className="text-[13px] font-bold leading-snug text-[#172b4d]">
                    {approveTarget.task_name}
                  </span>
                </div>

                {/* Quality custom dropdown with stars */}
                <div className="relative">
                  <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wide text-[#475569]">
                    <span className="mr-0.5 text-rose-500">*</span>QUALITY OF TASK
                  </label>
                  <button
                    type="button"
                    onClick={() => setQualityDropdownOpen((v) => !v)}
                    className={`flex w-full items-center justify-between rounded-[8px] border bg-white px-3 py-2 text-left text-[13px] transition-colors ${
                      qualityDropdownOpen
                        ? 'border-[#D14E9A] ring-2 ring-[#D14E9A]/15'
                        : 'border-[#f5d5e6] hover:border-[#D14E9A]'
                    }`}
                  >
                    {(() => {
                      const selected = QUALITY_OPTIONS.find((q) => q.value === approveQuality)
                      return selected ? (
                        <span className="flex w-full items-center justify-between pr-2">
                          <span className="font-medium text-[#172b4d]">{selected.label}</span>
                          <span className="text-[13px] tracking-wider text-[#f5c400]">
                            {'★'.repeat(selected.rating)}
                          </span>
                        </span>
                      ) : (
                        <span className="text-[#94a3b8]">Select quality</span>
                      )
                    })()}
                    <ChevronDown size={14} className="shrink-0 text-[#94a3b8]" aria-hidden />
                  </button>

                  {qualityDropdownOpen && (
                    <div
                      role="listbox"
                      aria-label="Quality of task options"
                      className="absolute left-0 right-0 top-[68px] z-40 rounded-[10px] border border-[#e2e8f0] bg-white py-1.5 shadow-[0_12px_32px_rgba(15,23,42,0.16)]"
                    >
                      {QUALITY_OPTIONS.map((opt) => {
                        const active = approveQuality === opt.value
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => {
                              setApproveQuality(opt.value)
                              setApproveRating(opt.rating)
                              setQualityDropdownOpen(false)
                            }}
                            className={`flex w-full items-center justify-between px-3.5 py-2.5 text-left text-[13px] transition-colors ${
                              active ? 'bg-[#FDF2F8] font-semibold' : 'hover:bg-[#FDF2F8]/60'
                            }`}
                          >
                            <span className="text-[#172b4d]">{opt.label}</span>
                            <span className="text-[13px] tracking-wider text-[#f5c400]">
                              {'★'.repeat(opt.rating)}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                <div>
                  <label htmlFor="hrms-approve-remarks" className="mb-1.5 block text-[11px] font-bold uppercase tracking-wide text-[#475569]">
                    ADMIN REMARKS
                  </label>
                  <textarea
                    id="hrms-approve-remarks"
                    rows={3}
                    value={approveRemarks}
                    onChange={(e) => setApproveRemarks(e.target.value)}
                    placeholder="Optional notes for the employee"
                    className="w-full rounded-[8px] border border-[#e2e8f0] bg-white px-3 py-2 text-[13px] text-[#172b4d] outline-none placeholder:text-[#94a3b8] focus:border-[#D14E9A]"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    disabled={reviewSaving || !approveQuality}
                    onClick={() => {
                      setQualityDropdownOpen(false)
                      setApproveTarget(null)
                    }}
                    className="h-9 rounded-[8px] border border-[#e2e8f0] bg-white px-4 text-[13px] font-semibold text-[#172b4d] hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={reviewSaving}
                    onClick={() => void submitApprove()}
                    className="h-9 rounded-[8px] bg-[#D14E9A] px-4 text-[13px] font-semibold text-white shadow-sm hover:bg-[#B83681] disabled:opacity-60"
                  >
                    {reviewSaving ? 'Saving…' : 'Approve & Complete'}
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {historyTask && (
        <RecurringHistoryModal
          task={historyTask}
          view={view}
          canReview={canReviewRecurring}
          version={historyVersion}
          onApprove={openApproveModal}
          onReject={setRejectTarget}
          onPreview={(taskId, attachment) => void openAttachmentPreview(taskId, attachment)}
          onClose={() => setHistoryTask(null)}
        />
      )}
      {rejectTarget && (
        <RejectOccurrenceModal
          task={rejectTarget}
          onClose={() => setRejectTarget(null)}
          onRejected={() => {
            setRejectTarget(null)
            setHistoryVersion((version) => version + 1)
            setTaskToast("This date's occurrence was rejected and closed.")
            onChanged()
          }}
        />
      )}

      {/* Request Rework Modal (HRMS design) */}
      {reworkTarget &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/45 p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget && !reviewSaving) setReworkTarget(null)
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Request Rework"
              className="w-full max-w-[460px] rounded-[14px] bg-white p-6 shadow-[0_20px_60px_rgba(15,23,42,0.22)]"
            >
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-[16px] font-bold text-[#172b4d]">Request Rework</h3>
                <button
                  type="button"
                  disabled={reviewSaving}
                  onClick={() => setReworkTarget(null)}
                  aria-label="Close rework modal"
                  className="rounded-lg p-1 text-[#64748b] hover:bg-slate-100 hover:text-[#172b4d]"
                >
                  <X size={17} />
                </button>
              </div>

              <div className="space-y-4">
                <div className="flex items-center gap-2.5 rounded-[10px] bg-[#f4f7fb] px-3.5 py-2.5">
                  <span className="shrink-0 rounded bg-[#eef4ff] px-2 py-0.5 text-[11px] font-bold text-[#2563eb]">
                    {reworkTarget.sub_task_code || taskCodeLabel(reworkTarget)}
                  </span>
                  <span className="text-[13px] font-bold leading-snug text-[#172b4d]">
                    {reworkTarget.task_name}
                  </span>
                </div>

                <div>
                  <label htmlFor="hrms-rework-remarks" className="mb-1.5 block text-[11px] font-bold uppercase tracking-wide text-[#475569]">
                    <span className="mr-0.5 text-rose-500">*</span>REASON FOR REWORK
                  </label>
                  <textarea
                    id="hrms-rework-remarks"
                    rows={4}
                    value={reworkRemarks}
                    onChange={(e) => setReworkRemarks(e.target.value)}
                    placeholder="Explain what needs to be fixed or redone"
                    className="w-full rounded-[8px] border border-[#e2e8f0] bg-white px-3 py-2 text-[13px] text-[#172b4d] outline-none placeholder:text-[#94a3b8] focus:border-[#D14E9A]"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    disabled={reviewSaving}
                    onClick={() => setReworkTarget(null)}
                    className="h-9 rounded-[8px] border border-[#e2e8f0] bg-white px-4 text-[13px] font-semibold text-[#172b4d] hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={reviewSaving || !reworkRemarks.trim()}
                    onClick={() => void submitRework()}
                    className="h-9 rounded-[8px] bg-[#ff4d4f] px-4 text-[13px] font-semibold text-white shadow-sm hover:bg-[#ff7875] disabled:opacity-60"
                  >
                    {reviewSaving ? 'Sending…' : 'Send Back for Rework'}
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* Delete Task Confirmation Modal (HRMS style) */}
      {deleteTarget &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-start justify-center bg-slate-900/45 p-4 pt-[100px]"
            onClick={(e) => {
              if (e.target === e.currentTarget && !deleteSaving) setDeleteTarget(null)
            }}
          >
            <div
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="hrms-delete-task-title"
              className="w-full max-w-[416px] rounded-[12px] bg-white p-7 shadow-[0_12px_40px_rgba(15,23,42,0.18)]"
            >
              <div className="flex items-start gap-3.5">
                <span
                  aria-hidden
                  className="mt-0.5 flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-[#faad14] text-[13px] font-bold text-white"
                >
                  !
                </span>
                <div className="min-w-0 flex-1">
                  <h3 id="hrms-delete-task-title" className="text-[16px] font-semibold leading-snug text-[#172b4d]">
                    {recurring ? 'Delete recurring task and all occurrences?' : 'Delete task?'}
                  </h3>
                  <p className="mt-2 text-[13.5px] leading-relaxed text-[#4b5563]">
                    &ldquo;{deleteTarget.task_name}&rdquo; will be permanently deleted, including {recurring ? 'its schedule and every day without logged time. Days with logged time stay in the history.' : 'its task history.'}
                  </p>
                </div>
              </div>
              <div className="mt-6 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  disabled={deleteSaving}
                  className="h-8 rounded-[6px] border border-[#d9d9d9] bg-white px-4 text-[13px] font-medium text-[#172b4d] transition-colors hover:border-[#D14E9A] hover:text-[#D14E9A] disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void confirmDelete()}
                  disabled={deleteSaving}
                  className="h-8 rounded-[6px] bg-[#ff4d4f] px-4 text-[13px] font-medium text-white shadow-sm transition-colors hover:bg-[#ff7875] disabled:opacity-60"
                >
                  {deleteSaving ? 'Deleting…' : 'Delete'}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* Attachment Preview Modal */}
      {previewState && createPortal(
        // Above the recurring history, which can open a preview too.
        <div className="relative z-[110]"><Modal title={previewState.att.filename} onClose={closePreview}>
          <div className="space-y-4 px-6 py-5">
            {previewState.loading ? (
              <p className="text-sm text-ink-muted">Loading preview…</p>
            ) : previewState.error ? (
              <p className="text-sm text-rose-600">{previewState.error}</p>
            ) : previewState.url ? (
              previewState.att.content_type.startsWith('image/') ? (
                <img
                  src={previewState.url}
                  alt={previewState.att.filename}
                  className="max-h-[65vh] w-full rounded-lg border border-line object-contain"
                />
              ) : previewState.att.content_type === 'application/pdf' ? (
                <iframe
                  src={previewState.url}
                  title={previewState.att.filename}
                  className="h-[65vh] w-full rounded-lg border border-line"
                />
              ) : (
                <p className="text-sm text-ink-muted">
                  Preview is not supported for this file type ({previewState.att.content_type}). Use Download below.
                </p>
              )
            ) : null}

            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={closePreview}>
                Close
              </Button>
              <Button
                variant="primary"
                className="!bg-[#D14E9A] hover:!bg-[#B83681]"
                onClick={() =>
                  void taskService.downloadAttachment(previewState.taskId, previewState.att.id, previewState.att.filename)
                }
              >
                Download
              </Button>
            </div>
          </div>
        </Modal></div>,
        document.body,
      )}

      {/* Pause Task Modal (HRMS Break / Another Reason design) */}
      {pauseTarget &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/45 p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget && !pauseSaving) setPauseTarget(null)
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Pause Task"
              className="w-full max-w-[540px] rounded-[16px] bg-white p-6 shadow-[0_20px_60px_rgba(15,23,42,0.22)]"
            >
              <div className="mb-5 flex items-center justify-between gap-3">
                <h3 className="flex min-w-0 items-center gap-2 text-[15px] font-bold text-[#172b4d]">
                  <PauseCircle size={18} className="shrink-0 text-[#c27827]" aria-hidden />
                  <span className="shrink-0">Pause Task:</span>
                  <span className="truncate text-[#D14E9A]">{pauseTarget.task_name}</span>
                </h3>
                <button
                  type="button"
                  disabled={pauseSaving}
                  onClick={() => setPauseTarget(null)}
                  aria-label="Close pause modal"
                  className="rounded-lg p-1 text-[#64748b] hover:bg-slate-100 hover:text-[#172b4d]"
                >
                  <X size={17} />
                </button>
              </div>

              {/* Segmented Tabs */}
              <div className="mb-6 grid grid-cols-2 rounded-[10px] bg-[#f4f5f7] p-1">
                <button
                  type="button"
                  onClick={() => setPauseTab('break')}
                  className={`flex items-center justify-center gap-2 rounded-[8px] py-2 text-[13px] font-semibold transition-all ${
                    pauseTab === 'break'
                      ? 'bg-white text-[#c27827] shadow-sm'
                      : 'text-[#475569] hover:text-[#172b4d]'
                  }`}
                >
                  <Coffee size={15} aria-hidden />
                  Break
                </button>
                <button
                  type="button"
                  onClick={() => setPauseTab('reason')}
                  className={`flex items-center justify-center gap-2 rounded-[8px] py-2 text-[13px] font-semibold transition-all ${
                    pauseTab === 'reason'
                      ? 'bg-white text-[#2563eb] shadow-sm'
                      : 'text-[#475569] hover:text-[#172b4d]'
                  }`}
                >
                  <FileText size={15} aria-hidden />
                  Another Reason
                </button>
              </div>

              {pauseTab === 'break' ? (
                <div className="space-y-5 pb-2 text-center">
                  <p className="text-[14px] font-bold text-[#172b4d]">Resume timer after ……</p>
                  <div className="mx-auto grid max-w-[400px] grid-cols-2 gap-4">
                    <button
                      type="button"
                      disabled={pauseSaving}
                      onClick={() => void confirmPauseWithBreak('15_mins', 15)}
                      className="flex flex-col items-center justify-center rounded-[16px] bg-[#c87d24] px-5 py-8 text-white shadow-[0_8px_20px_rgba(200,125,36,0.28)] transition-all hover:-translate-y-0.5 hover:bg-[#b56f1c] disabled:opacity-60"
                    >
                      <Coffee size={28} strokeWidth={2} className="mb-3" aria-hidden />
                      <span className="text-[19px] font-extrabold leading-tight">15 minutes</span>
                      <span className="mt-1 text-[11.5px] font-medium text-white/90">Refreshment Break</span>
                    </button>
                    <button
                      type="button"
                      disabled={pauseSaving}
                      onClick={() => void confirmPauseWithBreak('30_mins', 30)}
                      className="flex flex-col items-center justify-center rounded-[16px] bg-[#c87d24] px-5 py-8 text-white shadow-[0_8px_20px_rgba(200,125,36,0.28)] transition-all hover:-translate-y-0.5 hover:bg-[#b56f1c] disabled:opacity-60"
                    >
                      <Utensils size={28} strokeWidth={2} className="mb-3" aria-hidden />
                      <span className="text-[19px] font-extrabold leading-tight">30 minutes</span>
                      <span className="mt-1 text-[11.5px] font-medium text-white/90">Lunch Break</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={pauseSaving}
                    onClick={() => void confirmClockOut()}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#1677ff] px-4 py-2 text-[13px] font-semibold text-white shadow-sm hover:bg-[#0958d9] disabled:opacity-60"
                  >
                    <LogOut size={15} aria-hidden />
                    {pauseSaving ? 'Logging out…' : 'Log Out'}
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  <div>
                    <p className="mb-2.5 text-[12.5px] font-bold text-[#172b4d]">Specify the reason for pausing:</p>
                    <div className="flex flex-wrap gap-2">
                      {[
                        'Team Meeting',
                        'Client Discussion',
                        'System / Internet Issue',
                        'Official Discussion',
                        'Personal Work',
                      ].map((reason) => {
                        const active = pauseReason === reason
                        return (
                          <button
                            key={reason}
                            type="button"
                            onClick={() => {
                              setPauseOption('')
                              setPauseReason(reason)
                            }}
                            className={`rounded-[6px] border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                              active
                                ? 'border-[#60a5fa] bg-[#eff6ff] text-[#2563eb]'
                                : 'border-[#e2e8f0] bg-white text-[#475569] hover:border-[#cbd5e1]'
                            }`}
                          >
                            {reason}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                  <div>
                    <textarea
                      rows={3}
                      maxLength={300}
                      value={pauseReason}
                      onChange={(e) => {
                        setPauseOption('')
                        setPauseReason(e.target.value)
                      }}
                      placeholder="Type details or reason for pause..."
                      className="w-full rounded-[8px] border border-[#e2e8f0] bg-white px-3 py-2.5 text-[13px] text-[#172b4d] outline-none placeholder:text-[#94a3b8] focus:border-[#D14E9A]"
                    />
                    <div className="mt-1 text-right text-[11px] text-[#64748b]">
                      {pauseReason.length} / 300
                    </div>
                  </div>
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      disabled={pauseSaving}
                      onClick={() => setPauseTarget(null)}
                      className="h-9 rounded-[8px] border border-[#e2e8f0] bg-white px-4 text-[13px] font-semibold text-[#172b4d] hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={pauseSaving || !pauseReason.trim()}
                      onClick={() => void confirmPauseTask()}
                      className="h-9 rounded-[8px] bg-[#D14E9A] px-4 text-[13px] font-semibold text-white shadow-sm hover:bg-[#B83681] disabled:opacity-60"
                    >
                      {pauseSaving ? 'Pausing…' : 'Confirm Pause'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>,
          document.body,
        )}

      {/* Submit / Resubmit Deliverable Modal (HRMS design) */}
      {submitTarget &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/45 p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget && !submitSaving && !submitUploading) setSubmitTarget(null)
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Submit Deliverable"
              className="w-full max-w-[520px] rounded-[14px] bg-white p-6 shadow-[0_20px_60px_rgba(15,23,42,0.22)]"
            >
              <div className="mb-4 flex items-center justify-between gap-3">
                <h3 className="flex items-center gap-2 text-[16px] font-bold text-[#172b4d]">
                  <CheckCircle2 size={18} className="text-[#16a34a]" aria-hidden />
                  <span>
                    {submitResubmit ? 'Resubmit Deliverable' : 'Submit Deliverable'}:{' '}
                    {submitTarget.sub_task_code || taskCodeLabel(submitTarget)}
                  </span>
                </h3>
                <button
                  type="button"
                  disabled={submitSaving || submitUploading}
                  onClick={() => setSubmitTarget(null)}
                  aria-label="Close submit modal"
                  className="rounded-lg p-1 text-[#64748b] hover:bg-slate-100 hover:text-[#172b4d]"
                >
                  <X size={17} />
                </button>
              </div>

              <div className="space-y-4">
                <p className="text-[12.5px] font-semibold leading-snug text-[#D14E9A]">
                  Add at least one item before submitting: a task link, remarks, or an attachment.
                </p>

                <div>
                  <label htmlFor="hrms-submit-link" className="mb-1.5 block text-[12.5px] font-bold text-[#172b4d]">
                    Task Sheet / PR Link <span className="font-normal text-[#94a3b8]">(Optional)</span>
                  </label>
                  <input
                    id="hrms-submit-link"
                    type="url"
                    value={submitLink}
                    onChange={(e) => setSubmitLink(e.target.value)}
                    placeholder="Optional: https://github.com/... or Google Drive link"
                    className="w-full rounded-[8px] border border-[#f5d5e6] bg-white px-3 py-2 text-[13px] text-[#172b4d] outline-none placeholder:text-[#94a3b8] focus:border-[#D14E9A]"
                  />
                </div>

                <div>
                  <label htmlFor="hrms-submit-remarks" className="mb-1.5 block text-[12.5px] font-bold text-[#172b4d]">
                    Remarks <span className="font-normal text-[#94a3b8]">(Optional)</span>
                  </label>
                  <textarea
                    id="hrms-submit-remarks"
                    rows={3}
                    value={submitRemarks}
                    onChange={(e) => setSubmitRemarks(e.target.value)}
                    placeholder="Optional: Add submission notes..."
                    className="w-full rounded-[8px] border border-[#D14E9A] bg-white px-3 py-2 text-[13px] text-[#172b4d] outline-none placeholder:text-[#94a3b8] focus:ring-2 focus:ring-[#D14E9A]/15"
                  />
                </div>

                <div>
                  <p className="mb-2 text-[12.5px] font-bold text-[#172b4d]">
                    Screenshots / Attachments{' '}
                    <span className="font-normal text-[#94a3b8]">
                      (Optional - Images, Screenshots, PPT, DOCX, Excel, PDF)
                    </span>
                  </p>
                  <input
                    ref={submitFileRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => void handleSubmitFileUpload(e)}
                  />
                  <button
                    type="button"
                    disabled={submitUploading}
                    onClick={() => submitFileRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-[8px] border border-[#f5d5e6] bg-white px-3.5 py-2 text-[12.5px] font-semibold text-[#172b4d] hover:border-[#D14E9A] hover:text-[#D14E9A] disabled:opacity-60"
                  >
                    <Upload size={13} aria-hidden />
                    {submitUploading ? 'Uploading…' : 'Upload Screenshots / Files'}
                  </button>
                  {(submitTarget.attachments ?? []).length > 0 && (
                    <ul className="mt-2 space-y-1 rounded-lg border border-line bg-slate-50 px-3 py-2 text-xs text-[#44546f]">
                      {(submitTarget.attachments ?? []).map((att) => (
                        <li key={att.id} className="flex min-w-0 items-center gap-2 rounded-md px-1.5 py-0.5 hover:bg-[#f8edf4]">
                          <Paperclip size={13} className="shrink-0 text-[#94a3b8]" aria-hidden />
                          <span className="min-w-0 flex-1 truncate" title={att.filename}>{att.filename}</span>
                          <button
                            type="button"
                            title={`Remove ${att.filename}`}
                            aria-label={`Remove ${att.filename}`}
                            disabled={submitUploading || submitSaving}
                            onClick={() => void removeSubmitAttachment(att)}
                            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#8590a2] hover:bg-white hover:text-rose-600 disabled:opacity-50"
                          >
                            <Trash2 size={14} aria-hidden />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    disabled={submitSaving || submitUploading}
                    onClick={() => setSubmitTarget(null)}
                    className="h-9 rounded-[8px] border border-[#f5d5e6] bg-white px-4 text-[13px] font-semibold text-[#172b4d] hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={submitSaving || submitUploading}
                    onClick={() => void confirmSubmitTask()}
                    className="h-9 rounded-[8px] bg-[#D14E9A] px-4 text-[13px] font-semibold text-white shadow-sm hover:bg-[#B83681] disabled:opacity-60"
                  >
                    {submitSaving ? 'Submitting…' : submitResubmit ? 'Resubmit Task' : 'Submit Task'}
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
