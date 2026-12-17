import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Paperclip,
  Pencil,
  Send,
  Settings,
  Trash2,
  X,
  Zap,
} from 'lucide-react'
import { HrmsSpinner } from '@/components/taskManagement/HrmsSpinner'
import { useRemote } from '@/hooks/useRemote'
import { adminService, departmentService, employeeService } from '@/services/employeeService'
import { taskService } from '@/services/taskService'
import { useAuthStore } from '@/stores/authStore'
import { toUserMessage } from '@/utils/apiError'
import { cn } from '@/utils/cn'
import { fileToBase64, formatBytes, taskCodeLabel } from '@/utils/task'
import type {
  RecurringTaskDefinition,
  Task,
  TaskPriority,
  TaskStatus,
  TaskUpdateInput,
} from '@/types/task'
import { QUALITY_LABELS } from '@/utils/taskQuality'

interface Props {
  taskId: string
  onClose: () => void
  onChanged: () => void
  onEdit: (task: Task) => void
}

const STATUS_OPTIONS: { value: TaskStatus; label: string; dot: string; pill: string }[] = [
  { value: 'NOT_STARTED', label: 'To Do', dot: '#64748b', pill: 'border-[#cbd5e1] bg-[#f8fafc] text-[#334155]' },
  { value: 'IN_PROGRESS', label: 'In Progress', dot: '#2563eb', pill: 'border-[#bfdbfe] bg-[#eff6ff] text-[#1d4ed8]' },
  { value: 'PAUSED', label: 'Paused', dot: '#d97706', pill: 'border-[#fde68a] bg-[#fffbeb] text-[#b45309]' },
  { value: 'SUBMITTED', label: 'Submitted', dot: '#7c3aed', pill: 'border-[#ddd6fe] bg-[#f5f3ff] text-[#6d28d9]' },
  { value: 'REWORK_NEEDED', label: 'Rework', dot: '#dc2626', pill: 'border-[#fecaca] bg-[#fef2f2] text-[#b91c1c]' },
  { value: 'RESUBMITTED', label: 'Resubmitted', dot: '#0284c7', pill: 'border-[#bae6fd] bg-[#f0f9ff] text-[#0369a1]' },
  { value: 'COMPLETED', label: 'Done', dot: '#16a34a', pill: 'border-[#bbf7d0] bg-[#f0fdf4] text-[#15803d]' },
  { value: 'ON_HOLD', label: 'On Hold', dot: '#64748b', pill: 'border-[#e2e8f0] bg-[#f1f5f9] text-[#475569]' },
  { value: 'CANCELLED', label: 'Cancelled', dot: '#94a3b8', pill: 'border-[#e2e8f0] bg-[#f8fafc] text-[#64748b]' },
]

const PRIORITY_OPTIONS: { value: TaskPriority; label: string; cls: string }[] = [
  { value: 'LOW', label: 'Low', cls: 'text-[#2563eb]' },
  { value: 'MEDIUM', label: 'Medium', cls: 'text-[#d97706]' },
  { value: 'HIGH', label: 'High', cls: 'text-[#dc2626]' },
]

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

const AVATAR_COLORS = ['#0f766e', '#2563eb', '#7c3aed', '#d97706', '#db2777', '#059669']
function avatarBg(name: string): string {
  let h = 0
  for (let i = 0; i < name.length; i += 1) h = (h * 31 + name.charCodeAt(i)) >>> 0
  return AVATAR_COLORS[h % AVATAR_COLORS.length]
}
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return parts.length ? parts[0][0].toUpperCase() : '?'
}
function isImageFile(name: string): boolean {
  return /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(name)
}
function formatLogged(hours: number): string {
  const mins = Math.round((Number(hours) || 0) * 60)
  if (mins < 60) return `${mins}m`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m ? `${h}h ${m}m` : `${h}h`
}
function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

export function TaskDetailModal({ taskId, onClose, onChanged }: Props) {
  const currentUser = useAuthStore((s) => s.user)
  const { data: task, loading, error, reload } = useRemote(`task-${taskId}`, () => taskService.get(taskId))
  const attachmentsRemote = useRemote(`task-att-${taskId}`, () => taskService.listAttachments(taskId))
  const commentsRemote = useRemote(`task-comments-${taskId}`, () => taskService.listComments(taskId))
  const requestsRemote = useRemote(`task-requests-${taskId}`, () => taskService.listTaskRequests(taskId))
  const employeesRemote = useRemote('task-detail-employees', () =>
    employeeService.list({ page: 1, page_size: 100 }).catch(() => ({ items: [] })),
  )
  const adminsRemote = useRemote('task-detail-admins', () =>
    adminService.list().catch(() => []),
  )
  const departmentsRemote = useRemote('task-detail-depts', () =>
    departmentService.listAll().catch(() => []),
  )
  const recurringRemote = useRemote('task-detail-recurring', () =>
    taskService.listRecurring().catch(() => [] as RecurringTaskDefinition[]),
  )

  const [toast, setToast] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [savingField, setSavingField] = useState(false)

  // Editable inline fields
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')
  const [editingDesc, setEditingDesc] = useState(false)
  const [descDraft, setDescDraft] = useState('')
  const [hrsDraft, setHrsDraft] = useState('0')
  const [minsDraft, setMinsDraft] = useState('0')

  // Section collapses & tabs
  const [descOpen, setDescOpen] = useState(true)
  const [attOpen, setAttOpen] = useState(true)
  const [attFilter, setAttFilter] = useState<'all' | 'images' | 'docs'>('all')
  const [activityTab, setActivityTab] = useState<'comments' | 'request'>('comments')
  const [reqSubTab, setReqSubTab] = useState<'send' | 'receive'>('send')

  // Right-side / status dropdowns
  const [openDropdown, setOpenDropdown] = useState<null | 'status' | 'assignee' | 'priority' | 'reporter'>(null)

  // Attachments upload
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [uploadingAtt, setUploadingAtt] = useState(false)

  // Comments
  const [commentText, setCommentText] = useState('')
  const [commentBusy, setCommentBusy] = useState(false)

  // Inline Send Request
  const [reqDeptId, setReqDeptId] = useState('')
  const [reqUserId, setReqUserId] = useState('')
  const [reqContent, setReqContent] = useState('')
  const [reqFiles, setReqFiles] = useState<File[]>([])
  const [reqBusy, setReqBusy] = useState(false)
  const [reqReplies, setReqReplies] = useState<Record<string, string>>({})

  const [draftsFor, setDraftsFor] = useState<Task | null>(null)
  if (task && draftsFor !== task) {
    setDraftsFor(task)
    setTitleDraft(task.task_name)
    setDescDraft(task.task_details || '')
    const totalMins = Math.round((Number(task.allotted_time) || 0) * 60)
    setHrsDraft(String(Math.floor(totalMins / 60)))
    setMinsDraft(String(totalMins % 60))
  }

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 2600)
    return () => window.clearTimeout(timer)
  }, [toast])

  const showUpdatedToast = (msg = 'Task updated successfully') => {
    setToast(msg)
  }

  const patchTask = async (patch: TaskUpdateInput) => {
    if (!task) return
    setSavingField(true)
    setActionError(null)
    setOpenDropdown(null)
    try {
      await taskService.update(task.id, patch)
      reload()
      onChanged()
      showUpdatedToast()
    } catch (err) {
      setActionError(toUserMessage(err))
    } finally {
      setSavingField(false)
    }
  }

  const saveTitle = async () => {
    if (!task) return
    const trimmed = titleDraft.trim()
    setEditingTitle(false)
    if (!trimmed || trimmed === task.task_name) {
      setTitleDraft(task.task_name)
      return
    }
    await patchTask({ task_name: trimmed })
  }

  const saveDescription = async () => {
    if (!task) return
    setEditingDesc(false)
    if (descDraft === (task.task_details || '')) return
    await patchTask({ task_details: descDraft })
  }

  const saveAllottedTime = async () => {
    if (!task) return
    const h = Math.max(0, Number(hrsDraft) || 0)
    const m = Math.max(0, Math.min(59, Number(minsDraft) || 0))
    const hoursDecimal = Number((h + m / 60).toFixed(2))
    if (hoursDecimal === Number(task.allotted_time || 0)) return
    await patchTask({ allotted_time: hoursDecimal })
  }

  const uploadAttachment = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !task) return
    setUploadingAtt(true)
    setActionError(null)
    try {
      const content_base64 = await fileToBase64(file)
      await taskService.addAttachment(task.id, {
        filename: file.name,
        content_type: file.type || 'application/octet-stream',
        content_base64,
      })
      attachmentsRemote.reload()
      showUpdatedToast('Attachment uploaded')
    } catch (err) {
      setActionError(toUserMessage(err))
    } finally {
      setUploadingAtt(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const postComment = async () => {
    if (!task || !commentText.trim()) return
    setCommentBusy(true)
    setActionError(null)
    try {
      await taskService.addComment(task.id, commentText.trim())
      setCommentText('')
      commentsRemote.reload()
      showUpdatedToast('Comment saved')
    } catch (err) {
      setActionError(toUserMessage(err))
    } finally {
      setCommentBusy(false)
    }
  }

  const sendTaskRequest = async () => {
    if (!task || !reqContent.trim() || (!reqDeptId && !reqUserId)) {
      setActionError('Select a department or user and enter your request message.')
      return
    }
    setReqBusy(true)
    setActionError(null)
    try {
      const created = await taskService.createTaskRequest(task.id, {
        content: reqContent.trim(),
        ...(reqUserId ? { recipient_employee_id: reqUserId } : { recipient_department_id: reqDeptId }),
      })
      for (const file of reqFiles) {
        await taskService.addTaskRequestAttachment(created.id, {
          filename: file.name,
          content_type: file.type || 'application/octet-stream',
          content_base64: await fileToBase64(file),
          kind: 'REQUEST',
        })
      }
      setReqContent('')
      setReqFiles([])
      setReqUserId('')
      requestsRemote.reload()
      showUpdatedToast('Request sent')
    } catch (err) {
      setActionError(toUserMessage(err))
    } finally {
      setReqBusy(false)
    }
  }

  const employees = useMemo(
    () => (employeesRemote.data?.items ?? []).filter((e) => e.employment_status === 'ACTIVE'),
    [employeesRemote.data],
  )
  const reporters = useMemo(() => {
    const out: { id: string; name: string }[] = []
    for (const a of adminsRemote.data ?? []) {
      out.push({ id: a.id, name: `${a.full_name || a.email} (Admin)` })
    }
    for (const e of employees) {
      if (e.user.role === 'EMPLOYEE') continue
      if (e.user_id && !out.some((x) => x.id === e.user_id)) {
        const nm = [e.first_name, e.last_name].filter(Boolean).join(' ').trim() || e.user.email
        out.push({ id: e.user_id, name: nm })
      }
    }
    return out
  }, [adminsRemote.data, employees])

  const filteredEmployeesForReq = useMemo(() => {
    if (!reqDeptId) return employees
    return employees.filter((e) => e.department_id === reqDeptId)
  }, [employees, reqDeptId])

  const attachments = useMemo(() => attachmentsRemote.data ?? [], [attachmentsRemote.data])
  const filteredAttachments = useMemo(() => {
    if (attFilter === 'images') return attachments.filter((a) => isImageFile(a.filename))
    if (attFilter === 'docs') return attachments.filter((a) => !isImageFile(a.filename))
    return attachments
  }, [attachments, attFilter])

  const allRequests = useMemo(() => requestsRemote.data ?? [], [requestsRemote.data])
  const sentRequests = useMemo(
    () => allRequests.filter((r) => r.created_by_user_id === currentUser?.id),
    [allRequests, currentUser?.id],
  )
  const receivedRequests = useMemo(
    () => allRequests.filter((r) => r.created_by_user_id !== currentUser?.id),
    [allRequests, currentUser?.id],
  )

  const recurringDef = task?.recurring_source_id
    ? (recurringRemote.data ?? []).find((d) => d.id === task.recurring_source_id) ?? null
    : null

  const statusMeta = STATUS_OPTIONS.find((s) => s.value === task?.status) ?? STATUS_OPTIONS[0]
  const priorityMeta = PRIORITY_OPTIONS.find((p) => p.value === task?.priority) ?? PRIORITY_OPTIONS[1]
  const allottedHours = Number(task?.allotted_time || 0)
  const loggedHours = Number(task?.total_time_taken || 0)
  const trackedPct = allottedHours > 0 ? Math.min(100, Math.round((loggedHours / allottedHours) * 100)) : 0
  const isRecurring = Boolean(task?.recurring_source_id)

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      {/* Top-center floating toast matching HRMS Screenshot 8 */}
      {toast && (
        <div
          role="status"
          className="fixed left-1/2 top-4 z-[100] flex -translate-x-1/2 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-[13px] font-medium text-[#192b4d] shadow-[0_6px_20px_rgba(15,23,42,0.16)]"
        >
          <CheckCircle2 size={16} className="text-[#16a34a]" aria-hidden />
          <span>{toast}</span>
        </div>
      )}

      <div
        role="dialog"
        aria-modal="true"
        aria-label={task ? task.task_name : 'Task details'}
        style={{ zoom: 0.9 }}
        className="task-form-typography flex max-h-[98vh] w-full max-w-[1200px] flex-col overflow-hidden rounded-xl bg-white shadow-[0_20px_60px_rgba(15,23,42,0.22)]"
      >
        {/* Top Breadcrumb + Close */}
        <div className="flex items-center justify-between border-b border-[#f0f0f0] px-6 py-3.5">
          <div className="flex items-center gap-2 text-[12px] font-semibold text-[#0c66e4]">
            <Zap size={13} className="text-[#f59e0b]" aria-hidden />
            <span>{task ? task.sub_task_code || taskCodeLabel(task) : 'Task'}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1 text-[#64748b] hover:bg-slate-100 hover:text-[#172b4d]"
          >
            <X size={18} />
          </button>
        </div>

        {loading && !task ? (
          <div className="flex min-h-[360px] items-center justify-center">
            <HrmsSpinner tip="Loading task details..." />
          </div>
        ) : error || !task ? (
          <div className="p-8 text-center text-sm text-rose-600">{error ?? 'Task not found.'}</div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {/* Title + Status Dropdown Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 pb-3 pt-4">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span className="h-4 w-4 shrink-0 rounded-[4px] bg-[#7c3aed]" aria-hidden />
                {editingTitle ? (
                  <input
                    autoFocus
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onBlur={() => void saveTitle()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void saveTitle()
                      if (e.key === 'Escape') {
                        setTitleDraft(task.task_name)
                        setEditingTitle(false)
                      }
                    }}
                    className="w-full rounded-md border border-[#D14E9A] px-2.5 py-1 text-2xl font-bold text-[#172b4d] outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditingTitle(true)}
                    className="group flex min-w-0 items-center gap-2 text-left"
                  >
                    <h2 className="truncate text-2xl font-bold text-[#172b4d] group-hover:text-[#D14E9A]">
                      {task.task_name}
                    </h2>
                    <Pencil size={13} className="shrink-0 text-[#94a3b8] group-hover:text-[#D14E9A]" aria-hidden />
                  </button>
                )}
              </div>

              {/* Status dropdown button */}
              <div className="relative">
                <button
                  type="button"
                  disabled={savingField}
                  onClick={() => setOpenDropdown((cur) => (cur === 'status' ? null : 'status'))}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-[7px] border px-3 py-1 text-[12.5px] font-semibold',
                    statusMeta.pill,
                  )}
                >
                  <span>{statusMeta.label}</span>
                  <ChevronDown size={13} aria-hidden />
                </button>
                {openDropdown === 'status' && (
                  <div className="absolute right-0 top-9 z-40 w-44 rounded-lg border border-[#e2e8f0] bg-white py-1 shadow-lg">
                    {STATUS_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => void patchTask({ status: opt.value })}
                        className="flex w-full items-center justify-between px-3 py-1.5 text-left text-[12.5px] font-medium text-[#172b4d] hover:bg-slate-50"
                      >
                        <span className="flex items-center gap-2">
                          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: opt.dot }} />
                          <span>{opt.label}</span>
                        </span>
                        {task.status === opt.value && <Check size={13} className="text-[#16a34a]" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {actionError && (
              <div className="mx-6 mb-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {actionError}
              </div>
            )}

            {/* Two-column Jira Body */}
            <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto px-6 pb-6 pt-1 lg:grid-cols-[1.55fr_1fr] lg:gap-6">
              {/* LEFT COLUMN */}
              <div className="space-y-5 pr-1">
                {/* Description */}
                <div>
                  <button
                    type="button"
                    onClick={() => setDescOpen((v) => !v)}
                    className="mb-2 flex items-center gap-1.5 text-[13px] font-bold text-[#172b4d]"
                  >
                    {descOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    <span>Description</span>
                  </button>
                  {descOpen && (
                    editingDesc ? (
                      <div className="space-y-2">
                        <textarea
                          autoFocus
                          rows={3}
                          value={descDraft}
                          onChange={(e) => setDescDraft(e.target.value)}
                          className="w-full rounded-lg border border-[#D14E9A] p-2.5 text-[13px] text-[#172b4d] outline-none"
                          placeholder="Add a description..."
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => void saveDescription()}
                            className="rounded-md bg-[#D14E9A] px-3 py-1 text-xs font-semibold text-white hover:bg-[#B83681]"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDescDraft(task.task_details || '')
                              setEditingDesc(false)
                            }}
                            className="rounded-md border border-slate-200 px-3 py-1 text-xs text-slate-600"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => setEditingDesc(true)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') setEditingDesc(true)
                        }}
                        className="min-h-[44px] cursor-pointer rounded-lg border border-[#f1f5f9] bg-[#f8fafc] px-3.5 py-2.5 text-[13px] text-[#334155] hover:border-[#e2e8f0]"
                      >
                        {task.task_details || <span className="text-[#94a3b8]">Add a description...</span>}
                      </div>
                    )
                  )}
                </div>

                {/* Inter-team workflow step (HRMS ITASK) */}
                {task.inter_team_workflow_id && (
                  <div className="rounded-xl border border-[#c7d2fe] bg-[#f5f3ff] p-4 text-[#4338ca]">
                    <h3 className="mb-1 text-[13px] font-bold">
                      {task.inter_team_code} · Series {task.inter_team_sequence} of {task.inter_team_total_steps}
                    </h3>
                    <p className="text-[12px] text-[#5b5b83]">
                      {task.inter_team_is_active
                        ? 'This series is active.'
                        : 'This series unlocks when the previous series is submitted.'}{' '}
                      Workflow status: {(task.inter_team_status ?? '').replaceAll('_', ' ') || '—'}
                      {task.inter_team_current_step ? ` · current series ${task.inter_team_current_step}` : ''}
                    </p>
                  </div>
                )}

                {/* Multi-assignee task: each person's hours, status and review (HRMS TaskAssignment) */}
                {(task.assignees?.length ?? 0) > 0 && (
                  <div className="rounded-xl border border-[#e2e8f0] bg-white p-4">
                    <h3 className="mb-3 text-[13px] font-bold text-[#172b4d]">Assignees ({task.assignees!.length})</h3>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[480px] text-left text-[12px]">
                        <thead className="text-[10.5px] font-bold uppercase tracking-wider text-[#64748b]">
                          <tr>
                            <th className="py-1.5 pr-3">Person</th>
                            <th className="py-1.5 pr-3">Allotted</th>
                            <th className="py-1.5 pr-3">Logged</th>
                            <th className="py-1.5 pr-3">Status</th>
                            <th className="py-1.5">Quality</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#f1f5f9] text-[#334155]">
                          {task.assignees!.map((a) => (
                            <tr key={a.assignment_id}>
                              <td className="py-2 pr-3 font-medium">{a.name}</td>
                              <td className="py-2 pr-3">{Number(a.allotted_time || 0).toFixed(2)}h</td>
                              <td className="py-2 pr-3">{Number(a.total_time_taken || 0).toFixed(2)}h</td>
                              <td className="py-2 pr-3">{a.status.replaceAll('_', ' ')}</td>
                              <td className="py-2">
                                {a.quality_of_task ? `${QUALITY_LABELS[a.quality_of_task]}${a.rating ? ` · ${a.rating}/5` : ''}` : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Recurring Schedule Card (Screenshots 6 & 7) */}
                {isRecurring && (
                  <div className="rounded-xl border border-[#e2e8f0] bg-white p-4">
                    <h3 className="mb-3 text-[13px] font-bold text-[#172b4d]">Recurring Schedule</h3>
                    <div className="mb-3">
                      <p className="mb-2 text-[10.5px] font-bold uppercase tracking-wider text-[#64748b]">
                        REPEAT ON
                      </p>
                      <div className="flex flex-wrap items-center gap-3">
                        {WEEKDAYS.map((day, idx) => {
                          const checked = recurringDef ? recurringDef.weekdays.includes(idx) : true
                          return (
                            <label key={day} className="inline-flex items-center gap-1.5 text-[12.5px] text-[#334155]">
                              <span
                                className={cn(
                                  'flex h-4 w-4 items-center justify-center rounded-[4px] border text-white',
                                  checked ? 'border-[#D14E9A] bg-[#D14E9A]' : 'border-slate-300 bg-white',
                                )}
                              >
                                {checked && <Check size={11} strokeWidth={3} />}
                              </span>
                              <span>{day}</span>
                            </label>
                          )
                        })}
                      </div>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <p className="mb-1 text-[10.5px] font-bold uppercase tracking-wider text-[#64748b]">
                          START DATE
                        </p>
                        <div className="rounded-lg border border-[#e2e8f0] bg-[#f8fafc] px-3 py-2 text-[12.5px] text-[#334155]">
                          {formatShortDate(recurringDef?.start_date || task.start_date) || '—'}
                        </div>
                      </div>
                      <div>
                        <p className="mb-1 text-[10.5px] font-bold uppercase tracking-wider text-[#64748b]">
                          END DATE (OPTIONAL)
                        </p>
                        <div className="rounded-lg border border-[#e2e8f0] bg-[#f8fafc] px-3 py-2 text-[12.5px] text-[#64748b]">
                          {recurringDef?.end_date ? formatShortDate(recurringDef.end_date) : 'Ongoing'}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Attachments */}
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => setAttOpen((v) => !v)}
                      className="flex items-center gap-1.5 text-[13px] font-bold text-[#172b4d]"
                    >
                      {attOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      <span>Attachments</span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-[#475569]">
                        {attachments.length}
                      </span>
                    </button>
                    <div>
                      <input
                        ref={fileInputRef}
                        type="file"
                        className="hidden"
                        onChange={(e) => void uploadAttachment(e)}
                      />
                      <button
                        type="button"
                        disabled={uploadingAtt}
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#e2e8f0] bg-white px-2.5 py-1 text-[12px] font-medium text-[#334155] hover:border-[#D14E9A] hover:text-[#D14E9A]"
                      >
                        <Download size={12} aria-hidden />
                        {uploadingAtt ? 'Uploading...' : 'Add Attachment'}
                      </button>
                    </div>
                  </div>

                  {attOpen && (
                    <div className="rounded-xl border border-[#e2e8f0] bg-white p-3">
                      <div className="mb-3 flex items-center gap-2 border-b border-[#f1f5f9] pb-2">
                        {(
                          [
                            { key: 'all', label: 'All' },
                            { key: 'images', label: 'Images' },
                            { key: 'docs', label: 'Documents' },
                          ] as const
                        ).map((t) => (
                          <button
                            key={t.key}
                            type="button"
                            onClick={() => setAttFilter(t.key)}
                            className={cn(
                              'rounded-md px-2.5 py-1 text-[12px] font-semibold',
                              attFilter === t.key
                                ? 'bg-[#eff6ff] text-[#2563eb]'
                                : 'text-[#64748b] hover:text-[#172b4d]',
                            )}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>
                      {filteredAttachments.length === 0 ? (
                        <p className="py-4 text-center text-[12px] text-[#94a3b8]">No attachments yet.</p>
                      ) : (
                        <ul className="space-y-1.5">
                          {filteredAttachments.map((att) => (
                            <li
                              key={att.id}
                              className="flex items-center justify-between rounded-lg border border-[#f1f5f9] px-3 py-2 text-[12.5px]"
                            >
                              <div className="min-w-0">
                                <p className="truncate font-medium text-[#172b4d]">{att.filename}</p>
                                <p className="text-[11px] text-[#94a3b8]">{formatBytes(att.size_bytes)}</p>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  aria-label={`Download ${att.filename}`}
                                  onClick={() => void taskService.downloadAttachment(task.id, att.id, att.filename)}
                                  className="rounded p-1 text-[#64748b] hover:bg-slate-100 hover:text-[#0c66e4]"
                                >
                                  <Download size={13} />
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Delete ${att.filename}`}
                                  onClick={() =>
                                    void taskService
                                      .deleteAttachment(task.id, att.id)
                                      .then(() => attachmentsRemote.reload())
                                  }
                                  className="rounded p-1 text-[#64748b] hover:bg-rose-50 hover:text-rose-600"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>

                {/* Activity (Comments & Request) */}
                <div>
                  <h3 className="mb-2 text-[13px] font-bold text-[#172b4d]">Activity</h3>
                  <div className="mb-3 flex gap-5 border-b border-[#f0f0f0]">
                    <button
                      type="button"
                      onClick={() => setActivityTab('comments')}
                      className={cn(
                        '-mb-px border-b-2 pb-2 text-[12.5px] font-semibold',
                        activityTab === 'comments'
                          ? 'border-[#D14E9A] text-[#D14E9A]'
                          : 'border-transparent text-[#64748b] hover:text-[#172b4d]',
                      )}
                    >
                      Comments
                    </button>
                    <button
                      type="button"
                      onClick={() => setActivityTab('request')}
                      className={cn(
                        '-mb-px border-b-2 pb-2 text-[12.5px] font-semibold',
                        activityTab === 'request'
                          ? 'border-[#D14E9A] text-[#D14E9A]'
                          : 'border-transparent text-[#64748b] hover:text-[#172b4d]',
                      )}
                    >
                      Request
                    </button>
                  </div>

                  {activityTab === 'comments' ? (
                    <div className="space-y-3">
                      <div className="flex items-start gap-2.5">
                        <span
                          className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
                          style={{ backgroundColor: avatarBg(currentUser?.email?.split('@')[0] || 'U') }}
                        >
                          {initials(currentUser?.email?.split('@')[0] || 'U')}
                        </span>
                        <div className="flex-1 space-y-2">
                          <textarea
                            rows={2}
                            value={commentText}
                            onChange={(e) => setCommentText(e.target.value)}
                            placeholder="Add a comment..."
                            className="w-full rounded-lg border border-[#e2e8f0] bg-white p-2.5 text-[13px] text-[#172b4d] outline-none placeholder:text-[#94a3b8] focus:border-[#D14E9A]"
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap gap-1.5">
                              {['Status update...', 'Thanks...', 'Agree...'].map((chip) => (
                                <button
                                  key={chip}
                                  type="button"
                                  onClick={() => setCommentText(chip.replace('...', ''))}
                                  className="rounded-full border border-[#e2e8f0] bg-[#f8fafc] px-2.5 py-0.5 text-[11px] text-[#64748b] hover:border-[#D14E9A] hover:text-[#D14E9A]"
                                >
                                  {chip}
                                </button>
                              ))}
                            </div>
                            <button
                              type="button"
                              disabled={commentBusy || !commentText.trim()}
                              onClick={() => void postComment()}
                              className="rounded-md bg-[#D14E9A] px-3 py-1 text-[12px] font-semibold text-white hover:bg-[#B83681] disabled:opacity-60"
                            >
                              {commentBusy ? 'Saving...' : 'Save'}
                            </button>
                          </div>
                        </div>
                      </div>

                      {(commentsRemote.data ?? []).length === 0 ? (
                        <p className="text-[12px] italic text-[#94a3b8]">No comments yet. Add one above!</p>
                      ) : (
                        <ul className="space-y-2">
                          {(commentsRemote.data ?? []).map((c) => (
                            <li key={c.id} className="rounded-lg border border-[#f1f5f9] bg-[#f8fafc] px-3 py-2 text-[12.5px]">
                              <p className="whitespace-pre-wrap text-[#172b4d]">{c.text}</p>
                              <p className="mt-1 text-[11px] text-[#64748b]">
                                {c.actor_name ?? 'User'} · {new Date(c.created_at).toLocaleString()}
                              </p>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setReqSubTab('send')}
                          className={cn(
                            'rounded-md border px-3 py-1 text-[12px] font-semibold',
                            reqSubTab === 'send'
                              ? 'border-[#D14E9A] bg-[#FDF2F8] text-[#D14E9A]'
                              : 'border-[#e2e8f0] bg-white text-[#475569]',
                          )}
                        >
                          Send Request ({sentRequests.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setReqSubTab('receive')}
                          className={cn(
                            'rounded-md border px-3 py-1 text-[12px] font-semibold',
                            reqSubTab === 'receive'
                              ? 'border-[#D14E9A] bg-[#FDF2F8] text-[#D14E9A]'
                              : 'border-[#e2e8f0] bg-white text-[#475569]',
                          )}
                        >
                          Receive Request ({receivedRequests.length})
                        </button>
                      </div>

                      {reqSubTab === 'send' ? (
                        <div className="overflow-x-auto rounded-lg border border-[#e2e8f0]">
                          <table className="w-full min-w-[540px] border-collapse text-left text-[12px]">
                            <thead className="border-b border-[#e2e8f0] bg-[#f8fafc] text-[11px] font-bold text-[#475569]">
                              <tr>
                                <th className="px-2.5 py-2">Department</th>
                                <th className="px-2.5 py-2">Users</th>
                                <th className="px-2.5 py-2">Content</th>
                                <th className="px-2.5 py-2">Submit Requirement</th>
                                <th className="px-2.5 py-2">Actions</th>
                              </tr>
                            </thead>
                            <tbody>
                              <tr className="border-b border-[#f1f5f9] align-top">
                                <td className="p-2">
                                  <select
                                    value={reqDeptId}
                                    onChange={(e) => {
                                      setReqDeptId(e.target.value)
                                      setReqUserId('')
                                    }}
                                    className="w-24 rounded border border-[#e2e8f0] bg-white px-1.5 py-1 text-[11.5px] outline-none"
                                  >
                                    <option value="">All depts</option>
                                    {(departmentsRemote.data ?? []).map((d) => (
                                      <option key={d.id} value={d.id}>
                                        {d.name}
                                      </option>
                                    ))}
                                  </select>
                                </td>
                                <td className="p-2">
                                  <select
                                    value={reqUserId}
                                    onChange={(e) => setReqUserId(e.target.value)}
                                    className="w-28 rounded border border-[#e2e8f0] bg-white px-1.5 py-1 text-[11.5px] outline-none"
                                  >
                                    <option value="">Select user</option>
                                    {filteredEmployeesForReq.map((emp) => (
                                      <option key={emp.id} value={emp.id}>
                                        {[emp.first_name, emp.last_name].filter(Boolean).join(' ') || emp.user.email}
                                      </option>
                                    ))}
                                  </select>
                                </td>
                                <td className="p-2">
                                  <textarea
                                    rows={2}
                                    value={reqContent}
                                    onChange={(e) => setReqContent(e.target.value)}
                                    placeholder="Type your request message..."
                                    className="w-40 rounded border border-[#e2e8f0] p-1.5 text-[11.5px] outline-none focus:border-[#D14E9A]"
                                  />
                                  <div className="mt-1.5 flex items-center gap-1.5">
                                    <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#e2e8f0] bg-white px-2 py-0.5 text-[11px] text-[#475569] hover:border-[#D14E9A]">
                                      <Paperclip size={11} /> Attach File
                                      <input
                                        type="file"
                                        multiple
                                        className="sr-only"
                                        onChange={(e) => {
                                          const picked = Array.from(e.target.files || [])
                                          setReqFiles((cur) => [...cur, ...picked])
                                          e.target.value = ''
                                        }}
                                      />
                                    </label>
                                    <button
                                      type="button"
                                      disabled={reqBusy || !reqContent.trim()}
                                      onClick={() => void sendTaskRequest()}
                                      className="inline-flex items-center gap-1 rounded bg-[#D14E9A] px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-[#B83681] disabled:opacity-60"
                                    >
                                      <Send size={10} /> {reqBusy ? '...' : 'Send'}
                                    </button>
                                  </div>
                                </td>
                                <td className="p-2 text-[11px] italic text-[#94a3b8]">
                                  Receiver submits requirement here
                                </td>
                                <td className="p-2" />
                              </tr>

                              {sentRequests.map((r) => (
                                <tr key={r.id} className="border-b border-[#f1f5f9] align-top">
                                  <td className="p-2 font-medium text-[#475569]">{r.recipient_department || '—'}</td>
                                  <td className="p-2 font-medium text-[#172b4d]">{r.recipient_name}</td>
                                  <td className="p-2 text-[#172b4d]">{r.content}</td>
                                  <td className="p-2 text-[#166534]">
                                    {r.response_content || <span className="italic text-[#94a3b8]">Pending</span>}
                                  </td>
                                  <td className="p-2 text-[11px] font-semibold text-[#64748b]">{r.decision_status}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : receivedRequests.length === 0 ? (
                        <p className="text-[12px] italic text-[#94a3b8]">No requests received for this task yet.</p>
                      ) : (
                        <div className="space-y-2">
                          {receivedRequests.map((r) => (
                            <div key={r.id} className="rounded-lg border border-[#e2e8f0] p-3 text-[12px]">
                              <div className="flex items-center justify-between">
                                <span className="font-bold text-[#172b4d]">{r.created_by_name}</span>
                                <span className="rounded bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">
                                  {r.decision_status}
                                </span>
                              </div>
                              <p className="mt-1 text-[#334155]">{r.content}</p>
                              {r.response_content ? (
                                <p className="mt-2 rounded bg-emerald-50 p-2 text-[#166534]">{r.response_content}</p>
                              ) : (
                                <div className="mt-2 flex gap-2">
                                  <input
                                    value={reqReplies[r.id] || ''}
                                    onChange={(e) =>
                                      setReqReplies((cur) => ({ ...cur, [r.id]: e.target.value }))
                                    }
                                    placeholder="Submit response..."
                                    className="flex-1 rounded border border-[#e2e8f0] px-2.5 py-1 text-[12px] outline-none focus:border-[#D14E9A]"
                                  />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void taskService
                                        .respondToTaskRequest(r.id, (reqReplies[r.id] || '').trim())
                                        .then(() => {
                                          setReqReplies((cur) => ({ ...cur, [r.id]: '' }))
                                          requestsRemote.reload()
                                          showUpdatedToast('Response submitted')
                                        })
                                    }
                                    className="rounded bg-[#D14E9A] px-3 py-1 text-[11.5px] font-semibold text-white hover:bg-[#B83681]"
                                  >
                                    Submit
                                  </button>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* RIGHT COLUMN: Details */}
              <div className="mt-6 rounded-xl border border-[#e2e8f0] bg-white p-4 lg:mt-0">
                <div className="mb-4 flex items-center justify-between">
                  <h3 className="text-[13px] font-bold text-[#172b4d]">Details</h3>
                  <Settings size={14} className="text-[#64748b]" aria-hidden />
                </div>

                <div className="space-y-3.5 text-[12.5px]">
                  {/* Assignee */}
                  <div className="relative">
                    <label className="mb-1 block text-[11px] font-semibold text-[#64748b]">Assignee</label>
                    <button
                      type="button"
                      onClick={() => setOpenDropdown((cur) => (cur === 'assignee' ? null : 'assignee'))}
                      className="flex w-full items-center justify-between rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-left hover:border-[#D14E9A]"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {task.assignee_name ? (
                          <>
                            <span
                              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white"
                              style={{ backgroundColor: avatarBg(task.assignee_name) }}
                            >
                              {initials(task.assignee_name)}
                            </span>
                            <span className="truncate font-medium text-[#172b4d]">
                              {task.assignee_name}
                              {task.department_name ? ` (${task.department_name})` : ''}
                            </span>
                          </>
                        ) : (
                          <span className="text-[#94a3b8]">Unassigned</span>
                        )}
                      </span>
                      <ChevronDown size={13} className="shrink-0 text-[#94a3b8]" />
                    </button>
                    {openDropdown === 'assignee' && (
                      <div className="absolute left-0 right-0 top-[60px] z-40 max-h-56 overflow-y-auto rounded-lg border border-[#e2e8f0] bg-white py-1 shadow-lg">
                        <button
                          type="button"
                          onClick={() => void patchTask({ assigned_to_employee_id: null })}
                          className="block w-full px-3 py-2 text-left text-[12.5px] text-[#475569] hover:bg-slate-50"
                        >
                          Unassigned
                        </button>
                        {employees.map((emp) => {
                          const nm = [emp.first_name, emp.last_name].filter(Boolean).join(' ').trim() || emp.user.email
                          const active = emp.id === task.assigned_to_employee_id
                          return (
                            <button
                              key={emp.id}
                              type="button"
                              onClick={() => void patchTask({ assigned_to_employee_id: emp.id })}
                              className={cn(
                                'flex w-full items-center gap-2 px-3 py-2 text-left text-[12.5px] hover:bg-[#FDF2F8]',
                                active && 'bg-[#FDF2F8] font-semibold text-[#D14E9A]',
                              )}
                            >
                              <span
                                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white"
                                style={{ backgroundColor: avatarBg(nm) }}
                              >
                                {initials(nm)}
                              </span>
                              <span className="truncate">
                                {nm}
                                {emp.department?.name ? ` (${emp.department.name})` : ''}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>

                  {/* Priority */}
                  <div className="relative">
                    <label className="mb-1 block text-[11px] font-semibold text-[#64748b]">Priority</label>
                    <button
                      type="button"
                      onClick={() => setOpenDropdown((cur) => (cur === 'priority' ? null : 'priority'))}
                      className="flex w-full items-center justify-between rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-left hover:border-[#D14E9A]"
                    >
                      <span className={cn('font-semibold', priorityMeta.cls)}>{priorityMeta.label}</span>
                      <ChevronDown size={13} className="text-[#94a3b8]" />
                    </button>
                    {openDropdown === 'priority' && (
                      <div className="absolute left-0 right-0 top-[60px] z-40 rounded-lg border border-[#e2e8f0] bg-white py-1 shadow-lg">
                        {PRIORITY_OPTIONS.map((p) => (
                          <button
                            key={p.value}
                            type="button"
                            onClick={() => void patchTask({ priority: p.value })}
                            className={cn(
                              'flex w-full items-center justify-between px-3 py-2 text-left text-[12.5px] font-semibold hover:bg-slate-50',
                              p.cls,
                            )}
                          >
                            <span>{p.label}</span>
                            {task.priority === p.value && <Check size={13} className="text-[#16a34a]" />}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Allotted Time */}
                  <div>
                    <label className="mb-1 block text-[10.5px] font-bold uppercase tracking-wide text-[#475569]">
                      <span className="text-rose-500">*</span> ALLOTTED TIME
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="flex items-center overflow-hidden rounded-lg border border-[#e2e8f0] bg-white">
                        <input
                          type="number"
                          min={0}
                          value={hrsDraft}
                          onChange={(e) => setHrsDraft(e.target.value)}
                          onBlur={() => void saveAllottedTime()}
                          className="w-full px-2.5 py-1.5 text-[12.5px] text-[#172b4d] outline-none"
                        />
                        <span className="bg-[#f8fafc] px-2.5 py-1.5 text-[11.5px] text-[#64748b]">hrs</span>
                      </div>
                      <div className="flex items-center overflow-hidden rounded-lg border border-[#e2e8f0] bg-white">
                        <input
                          type="number"
                          min={0}
                          max={59}
                          value={minsDraft}
                          onChange={(e) => setMinsDraft(e.target.value)}
                          onBlur={() => void saveAllottedTime()}
                          className="w-full px-2.5 py-1.5 text-[12.5px] text-[#172b4d] outline-none"
                        />
                        <span className="bg-[#f8fafc] px-2.5 py-1.5 text-[11.5px] text-[#64748b]">mins</span>
                      </div>
                    </div>
                  </div>

                  {/* Normal Task Dates */}
                  {!isRecurring && (
                    <>
                      <div>
                        <label className="mb-1 block text-[10.5px] font-bold uppercase tracking-wide text-[#475569]">
                          <span className="text-rose-500">*</span> START DATE
                        </label>
                        <input
                          type="date"
                          value={task.start_date?.slice(0, 10) || ''}
                          onChange={(e) => void patchTask({ start_date: e.target.value || null })}
                          className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-1.5 text-[12.5px] text-[#172b4d] outline-none focus:border-[#D14E9A]"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-[10.5px] font-bold uppercase tracking-wide text-[#475569]">
                          <span className="text-rose-500">*</span> DUE DATE
                        </label>
                        <input
                          type="date"
                          value={task.due_date?.slice(0, 10) || ''}
                          onChange={(e) => void patchTask({ due_date: e.target.value || null })}
                          className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-1.5 text-[12.5px] text-[#172b4d] outline-none focus:border-[#D14E9A]"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-[10.5px] font-bold uppercase tracking-wide text-[#475569]">
                          DEADLINE TIME
                        </label>
                        <input
                          type="time"
                          value={task.due_time?.slice(0, 5) || ''}
                          onChange={(e) => void patchTask({ due_time: e.target.value || null })}
                          className="w-full rounded-lg border border-[#e2e8f0] bg-white px-3 py-1.5 text-[12.5px] text-[#172b4d] outline-none focus:border-[#D14E9A]"
                        />
                      </div>
                    </>
                  )}

                  {/* Reporter */}
                  <div className="relative">
                    <label className="mb-1 block text-[11px] font-semibold text-[#64748b]">Reporter</label>
                    <button
                      type="button"
                      onClick={() => setOpenDropdown((cur) => (cur === 'reporter' ? null : 'reporter'))}
                      className="flex w-full items-center justify-between rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-left hover:border-[#D14E9A]"
                    >
                      <span className="truncate font-medium text-[#172b4d]">
                        {task.reporter_name || 'Unassigned'}
                      </span>
                      <ChevronDown size={13} className="shrink-0 text-[#94a3b8]" />
                    </button>
                    {openDropdown === 'reporter' && (
                      <div className="absolute left-0 right-0 top-[60px] z-40 max-h-48 overflow-y-auto rounded-lg border border-[#e2e8f0] bg-white py-1 shadow-lg">
                        <button
                          type="button"
                          onClick={() => void patchTask({ reporter_user_id: null })}
                          className="block w-full px-3 py-2 text-left text-[12.5px] text-[#64748b] hover:bg-slate-50"
                        >
                          Unassigned
                        </button>
                        {reporters.map((rep) => (
                          <button
                            key={rep.id}
                            type="button"
                            onClick={() => void patchTask({ reporter_user_id: rep.id })}
                            className={cn(
                              'block w-full px-3 py-2 text-left text-[12.5px] hover:bg-[#FDF2F8]',
                              rep.id === task.reporter_user_id && 'bg-[#FDF2F8] font-semibold text-[#D14E9A]',
                            )}
                          >
                            {rep.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Time Tracking */}
                  <div className="border-t border-[#f1f5f9] pt-3">
                    <p className="mb-1.5 text-[11px] font-semibold text-[#64748b]">Time Tracking</p>
                    <div className="mb-1.5 flex items-center justify-between text-[12px] text-[#334155]">
                      <span>
                        Logged: <strong>{formatLogged(loggedHours)}</strong>
                      </span>
                      <span>
                        Allotted: <strong>{allottedHours}h</strong>
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-[#f1f5f9]">
                      <div
                        className="h-full rounded-full bg-[#D14E9A]"
                        style={{ width: `${trackedPct}%` }}
                      />
                    </div>
                    <p className="mt-1 text-right text-[11px] text-[#64748b]">{trackedPct}%</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
