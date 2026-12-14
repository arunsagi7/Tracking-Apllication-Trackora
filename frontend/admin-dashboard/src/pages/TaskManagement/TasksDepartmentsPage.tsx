import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronRight,
  Folder,
  LayoutGrid,
  Plus,
  RefreshCw,
  Search,
  Users,
  X,
} from 'lucide-react'
import { DepartmentFormModal } from '@/components/departments/DepartmentFormModal'
import { HrmsSpinner } from '@/components/taskManagement/HrmsSpinner'
import { useRemote } from '@/hooks/useRemote'
import { departmentService, employeeService } from '@/services/employeeService'
import { taskService } from '@/services/taskService'
import { useAuthStore } from '@/stores/authStore'
import type { Department } from '@/types/employee'
import type { DepartmentOverview } from '@/types/task'
import type { Task } from '@/types/task'

type DepartmentRequestBucket = 'pending' | 'approved' | 'rejected'

function DepartmentRequestsPanel({ departmentId }: { departmentId: string }) {
  const [bucket, setBucket] = useState<DepartmentRequestBucket>('pending')
  const [mode, setMode] = useState<'normal' | 'recurring'>('normal')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selectedAssignees, setSelectedAssignees] = useState<Record<string, string>>({})
  const requests = useRemote(`department-requests-${departmentId}-${mode}-${bucket}`, () =>
    taskService.listDepartmentRequests({ page: 1, page_size: 100, status: bucket, mode }),
  )
  const employees = useRemote(`department-request-assignees-${departmentId}`, async () => {
    const page = await employeeService.list({ page: 1, page_size: 100, department_id: departmentId })
    return page.items.filter((employee) => employee.employment_status === 'ACTIVE')
  })
  const items: Task[] = requests.data?.items ?? []
  const decide = async (task: Task, decision: 'APPROVE' | 'REJECT') => {
    setBusyId(task.id)
    setError(null)
    try {
      await taskService.decideDepartmentRequest(
        task.id,
        decision,
        selectedAssignees[task.id] || task.department_request_recipient_employee_id,
      )
      await requests.reload()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not update this request.')
    } finally {
      setBusyId(null)
    }
  }
  const reassign = async (task: Task, employeeId: string) => {
    setBusyId(task.id)
    setError(null)
    try {
      await taskService.update(task.id, { assigned_to_employee_id: employeeId || null })
      await requests.reload()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not change the assignee.')
    } finally {
      setBusyId(null)
    }
  }
  const bucketLabel: Record<DepartmentRequestBucket, string> = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected' }
  return (
    <section className="rounded-xl border border-[#dbe1ea] bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e2e8f0] px-5 py-4">
        <div>
          <h2 className="text-lg font-bold text-[#172b4d]">Requests From Other Department</h2>
          <p className="mt-1 text-sm text-[#64748b]">Review incoming tasks before they are assigned to your employees.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-lg bg-[#f1f3f5] p-1">
            {(['normal', 'recurring'] as const).map((value) => <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)} className={`rounded-md px-3 py-2 text-xs font-semibold ${mode === value ? 'bg-[#D14E9A] text-white shadow-sm' : 'text-[#526079] hover:bg-white'}`}>{value === 'normal' ? 'Normal Tasks' : 'Recurring Tasks'}</button>)}
          </div>
          <div className="inline-flex rounded-lg bg-[#f1f3f5] p-1">
            {(['pending', 'approved', 'rejected'] as const).map((value) => (
            <button key={value} type="button" aria-pressed={bucket === value} onClick={() => setBucket(value)} className={`rounded-md px-3 py-2 text-sm font-semibold ${bucket === value ? 'bg-[#D14E9A] text-white shadow-sm' : 'text-[#526079] hover:bg-white'}`}>
              {bucketLabel[value]}
            </button>
            ))}
          </div>
        </div>
      </div>
      {error && <p role="alert" className="mx-5 mt-4 rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
      {requests.loading && !requests.data ? <p className="px-5 py-10 text-center text-sm text-[#64748b]">Loading requests…</p> : requests.error ? <p role="alert" className="px-5 py-10 text-center text-sm text-rose-600">{requests.error}</p> : (
        <div className="overflow-x-auto">
          <table className="min-w-[900px] w-full border-collapse text-left text-sm">
            <thead className="bg-[#f7f8fa] text-xs font-semibold text-[#64748b]"><tr>
              <th className="px-4 py-3">Task ID</th><th className="px-4 py-3">Sub Task ID</th><th className="px-4 py-3">Task</th><th className="px-4 py-3">Assignee</th><th className="px-4 py-3">Priority</th><th className="px-4 py-3">Created By</th>{bucket === 'pending' && <th className="px-4 py-3">Request Decision</th>}
            </tr></thead>
            <tbody className="divide-y divide-[#edf0f4]">
              {items.map((task) => <tr key={task.id} className="text-[#172b4d]">
                <td className="px-4 py-3"><span className="rounded bg-[#f1f2f4] px-2 py-1 text-xs font-bold text-[#526079]">{task.task_code}</span></td>
                <td className="px-4 py-3 text-[#0c66e4] underline">{task.sub_task_code ?? '—'}</td>
                <td className="max-w-[320px] truncate px-4 py-3 font-medium" title={task.task_name}>{task.task_name}</td>
                <td className="px-4 py-3">
                  {bucket === 'rejected' ? 'Unassigned' : <select aria-label={`Assignee for ${task.task_name}`} disabled={busyId === task.id || employees.loading} value={selectedAssignees[task.id] ?? task.assigned_to_employee_id ?? task.department_request_recipient_employee_id ?? ''} onChange={(event) => {
                    const employeeId = event.target.value
                    setSelectedAssignees((current) => ({ ...current, [task.id]: employeeId }))
                    if (bucket === 'approved') void reassign(task, employeeId)
                  }} className="h-9 min-w-44 rounded-lg border border-[#f2c9e0] bg-white px-2.5 text-sm outline-none focus:border-[#D14E9A]">
                    <option value="">Unassigned</option>
                    {(employees.data ?? []).map((employee) => <option key={employee.id} value={employee.id}>{employee.user.role === 'TEAM_LEAD' ? `${employee.team_lead_order ? `TL - ${employee.team_lead_order}: ` : 'TL: '}` : ''}{[employee.first_name, employee.last_name].filter(Boolean).join(' ')}</option>)}
                  </select>}
                </td>
                <td className="px-4 py-3">{task.priority}</td><td className="px-4 py-3">{task.created_by_name ?? '—'}</td>
                {bucket === 'pending' && <td className="px-4 py-3"><div className="flex items-center gap-2"><button type="button" disabled={busyId === task.id} onClick={() => void decide(task, 'APPROVE')} className="inline-flex items-center gap-1 rounded-md bg-[#16a34a] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"><Check size={13} /> Approve</button><button type="button" disabled={busyId === task.id} onClick={() => void decide(task, 'REJECT')} className="inline-flex items-center gap-1 rounded-md border border-[#ef4444] px-3 py-2 text-xs font-semibold text-[#dc2626] disabled:opacity-50"><X size={13} /> Reject</button></div></td>}
              </tr>)}
              {!items.length && <tr><td colSpan={bucket === 'pending' ? 7 : 6} className="px-4 py-12 text-center text-sm text-[#64748b]">No {bucket} requests from other departments.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      <div className="border-t border-[#e2e8f0] px-5 py-3 text-right text-xs text-[#64748b]">{requests.data?.total ?? 0} of {requests.data?.total ?? 0}</div>
    </section>
  )
}

interface MergedDepartment extends DepartmentOverview {
  membersCount: number
}

function StatusChips({
  open,
  done,
  review,
  reworkOrHold,
}: {
  open: number
  done: number
  review: number
  reworkOrHold: number
}) {
  return (
    <div className="grid grid-cols-4 gap-1.5">
      <div className="flex flex-col items-center justify-center rounded-lg border border-[#dbeafe] bg-[#f0f7ff] px-1 py-2">
        <div className="text-[14px] font-bold text-[#1d4ed8]">{open}</div>
        <div className="text-[10px] font-medium text-[#64748b]">Open</div>
      </div>
      <div className="flex flex-col items-center justify-center rounded-lg border border-[#dcfce7] bg-[#f0fdf4] px-1 py-2">
        <div className="text-[14px] font-bold text-[#15803d]">{done}</div>
        <div className="text-[10px] font-medium text-[#64748b]">Done</div>
      </div>
      <div className="flex flex-col items-center justify-center rounded-lg border border-[#fef3c7] bg-[#fffbeb] px-1 py-2">
        <div className="text-[14px] font-bold text-[#b45309]">{review}</div>
        <div className="text-[10px] font-medium text-[#64748b]">Review</div>
      </div>
      <div className="flex flex-col items-center justify-center rounded-lg border border-[#fee2e2] bg-[#fef2f2] px-1 py-2">
        <div className="text-[14px] font-bold text-[#b91c1c]">{reworkOrHold}</div>
        <div className="text-[10px] font-medium text-[#64748b]">Hold</div>
      </div>
    </div>
  )
}

function DepartmentModeCards({ department, onOpen }: {
  department: MergedDepartment
  onOpen: (mode: 'normal' | 'recurring') => void
}) {
  const deptId = department.department_id ?? undefined
  const loadMode = async (mode: 'normal' | 'recurring') => {
    const tasks = await taskService.departmentTasks({ department_id: deptId, mode, page: 1, page_size: 100 })
    const summary = await taskService.projectSummary({ department_id: deptId, project_name: '', all_projects: true, mode })
    return { tasks, summary }
  }
  const normal = useRemote(`department-normal-${department.department_id ?? 'none'}`, () => loadMode('normal'))
  const recurring = useRemote(`department-recurring-${department.department_id ?? 'none'}`, () => loadMode('recurring'))
  const modes = [
    { key: 'normal' as const, label: 'Normal Tasks', subtitle: 'Standard task workflow', result: normal, color: '#D14E9A', icon: '📁' },
    { key: 'recurring' as const, label: 'Recurring Tasks', subtitle: 'Scheduled and repeating work', result: recurring, color: '#059669', icon: '🔁' },
  ]
  return <div className="grid gap-5 md:grid-cols-2">
    {modes.map(({ key, label, subtitle, result, color, icon }) => {
      const total = result.data?.summary.total ?? result.data?.tasks.total ?? 0
      const progress = result.data?.summary.completion_percentage ?? 0
      const active = result.data?.summary.active ?? 0
      return <button key={key} type="button" onClick={() => onOpen(key)} className="flex flex-col overflow-hidden rounded-2xl border text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-card" style={{ borderColor: key === 'recurring' ? '#86efac' : '#f3c5e0', backgroundColor: key === 'recurring' ? '#f0fdf4' : '#ffffff' }}>
        <div className="flex w-full items-center justify-between px-5 py-4 text-white" style={{ background: key === 'normal' ? 'linear-gradient(110deg, #E05BA4, #BD3887)' : 'linear-gradient(110deg, #37B77B, #5ACB8B)' }}>
          <div><p className="text-[10px] font-bold uppercase tracking-wider text-white/80">{key === 'normal' ? 'Standard workflow' : 'Automated routines'}</p><h3 className="mt-1 flex items-center gap-2 text-lg font-bold"><span aria-hidden>{icon}</span>{label}</h3></div>
          <span className="rounded-full bg-white/20 px-3 py-1 text-xs font-semibold">{result.loading && !result.data ? '…' : `${total} tasks`}</span>
        </div>
        <div className="flex w-full flex-1 flex-col justify-between space-y-4 p-5" style={{ backgroundColor: key === 'recurring' ? '#f0fdf4' : '#ffffff' }}>
          <div className="space-y-4">
            <p className="text-xs text-ink-muted">{subtitle}</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-line bg-slate-50 p-3"><p className="text-xs font-medium text-ink-muted">Total {key === 'normal' ? 'Normal' : 'Recurring'} Tasks</p><p className="mt-1 text-2xl font-bold" style={{ color }}>{result.loading && !result.data ? '…' : total}</p></div>
              <div className="rounded-xl border border-line bg-slate-50 p-3"><p className="text-xs font-medium text-ink-muted">{key === 'normal' ? 'Overall Completion' : 'Active Tasks'}</p><p className="mt-1 text-2xl font-bold" style={{ color }}>{key === 'normal' ? `${progress}%` : result.loading && !result.data ? '…' : active}</p></div>
            </div>
            <div><div className="mb-1 flex justify-between text-xs text-ink-muted"><span>Progress</span><b style={{ color }}>{progress}%</b></div><div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full" style={{ width: `${progress}%`, backgroundColor: color }} /></div></div>
            {result.error && <p role="alert" className="text-xs text-rose-600">{result.error}</p>}
          </div>
          <div className="flex items-center justify-between border-t border-line pt-3 text-sm"><span className="text-ink-muted">{key === 'normal' ? 'Belonging Normal Tasks' : 'Belonging Recurring Tasks'}</span><span className="font-semibold" style={{ color }}>Enter {key === 'normal' ? 'Normal' : 'Recurring'} Tasks <ChevronRight size={14} className="inline" /></span></div>
        </div>
      </button>
    })}
  </div>
}

export default function TasksDepartmentsPage() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const user = useAuthStore((state) => state.user)
  const isTeamLead = user?.role === 'TEAM_LEAD'
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedDeptId, setSelectedDeptId] = useState<string | null>(() => {
    const value = params.get('dept')
    return value == null ? null : value === 'none' ? '__none__' : value
  })
  const [showDepartmentRequests, setShowDepartmentRequests] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const profile = useRemote(
    `department-workspace-profile-${user?.employee_id ?? 'none'}`,
    () => employeeService.get(user!.employee_id!),
    isTeamLead && Boolean(user?.employee_id),
  )
  const requestInbox = useRemote(
    `department-workspace-requests-${user?.id ?? 'none'}`,
    async () => {
      const [normal, recurring] = await Promise.all([
        taskService.listDepartmentRequests({ page: 1, page_size: 1, status: 'pending', mode: 'normal' }),
        taskService.listDepartmentRequests({ page: 1, page_size: 1, status: 'pending', mode: 'recurring' }),
      ])
      return normal.total + recurring.total
    },
    isTeamLead,
  )

  const remote = useRemote('hrms-departments-overview', async () => {
    const [ov, depts] = await Promise.all([
      taskService.overview(),
      departmentService.listAll().catch(() => [] as Department[]),
    ])
    return { overview: ov, directoryDepts: depts }
  })

  const overview = remote.data?.overview ?? null
  const directoryDepts = useMemo(() => remote.data?.directoryDepts ?? [], [remote.data])
  const loading = remote.loading
  const error = remote.error
  const loadData = remote.reload

  const mergedDepartments = useMemo<MergedDepartment[]>(() => {
    const byId = new Map<string, MergedDepartment>()
    const memberCountById = new Map<string, number>()
    for (const d of directoryDepts) {
      memberCountById.set(d.id, d.employee_count)
    }

    for (const d of overview?.departments ?? []) {
      const key = d.department_id ?? '__none__'
      byId.set(key, {
        ...d,
        membersCount: d.department_id ? (memberCountById.get(d.department_id) ?? 0) : 0,
      })
    }

    // Also include departments that exist in the org directory even before they have tasks.
    for (const d of directoryDepts) {
      if (!byId.has(d.id)) {
        byId.set(d.id, {
          department_id: d.id,
          department_name: d.name,
          project_count: 0,
          task_count: 0,
          not_started: 0,
          in_progress: 0,
          in_review: 0,
          completed: 0,
          on_hold: 0,
          cancelled: 0,
          total_hours: 0,
          allotted_hours: 0,
          projects: [],
          membersCount: d.employee_count,
        })
      }
    }

    return Array.from(byId.values())
  }, [overview, directoryDepts])

  const selectedDept = useMemo(() => {
    if (isTeamLead && profile.data?.department_id) {
      return mergedDepartments.find((department) => department.department_id === profile.data?.department_id) ?? null
    }
    if (!selectedDeptId) return null
    return (
      mergedDepartments.find((d) => (d.department_id ?? '__none__') === selectedDeptId) ?? null
    )
  }, [isTeamLead, profile.data?.department_id, mergedDepartments, selectedDeptId])

  useEffect(() => {
    if (!isTeamLead || !profile.data?.department_id || selectedDeptId) return
    setSelectedDeptId(profile.data.department_id)
    setParams({ dept: profile.data.department_id }, { replace: true })
  }, [isTeamLead, profile.data?.department_id, selectedDeptId, setParams])

  const filteredDepartments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return mergedDepartments
    return mergedDepartments.filter((d) => d.department_name.toLowerCase().includes(q))
  }, [mergedDepartments, searchQuery])
  const visibleDepartments = useMemo(
    () => isTeamLead
      ? mergedDepartments.filter((department) => department.department_id === profile.data?.department_id)
      : filteredDepartments,
    [isTeamLead, mergedDepartments, profile.data?.department_id, filteredDepartments],
  )

  const totalDepartmentsCount = mergedDepartments.length
  const totalProjectsCount = mergedDepartments.reduce((s, d) => s + d.project_count, 0)
  const totalMembersCount = directoryDepts.reduce((s, d) => s + d.employee_count, 0)
  const totalTasksCount = mergedDepartments.reduce((s, d) => s + d.task_count, 0)

  const openDepartmentMode = (mode: 'normal' | 'recurring') => {
    if (!selectedDept) return
    const qs = new URLSearchParams({
      dept: selectedDept.department_id ?? 'none',
      deptName: selectedDept.department_name,
      scope: 'department',
      mode,
    }).toString()
    navigate(`/tasks/projects/board?${qs}`)
  }

  return (
    <div className="space-y-6">
      {isTeamLead && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-xl bg-[#f1f3f5] p-1">
            <button type="button" aria-pressed={!showDepartmentRequests} onClick={() => setShowDepartmentRequests(false)} className={`rounded-lg px-4 py-2.5 text-sm font-semibold ${!showDepartmentRequests ? 'bg-[#D14E9A] text-white shadow-sm' : 'text-[#4b5563] hover:bg-white'}`}>
              All Departments
            </button>
            <button type="button" aria-pressed={showDepartmentRequests} onClick={() => setShowDepartmentRequests(true)} className={`rounded-lg px-4 py-2.5 text-sm font-semibold ${showDepartmentRequests ? 'bg-[#D14E9A] text-white shadow-sm' : 'text-[#4b5563] hover:bg-white'}`}>
              Requests From Other Department{(requestInbox.data ?? 0) > 0 ? ` (${requestInbox.data})` : ''}
            </button>
          </div>
          <select aria-label="Department" value={selectedDept?.department_id ?? ''} onChange={(event) => {
            const nextId = event.target.value
            if (isTeamLead) return
            setSelectedDeptId(nextId || null)
            setParams(nextId ? { dept: nextId } : {}, { replace: true })
            setShowDepartmentRequests(false)
          }} disabled={isTeamLead} className="h-[44px] min-w-[220px] rounded-[10px] border border-[#f3c5e0] bg-white px-4 text-sm text-[#172b4d] outline-none focus:border-[#D14E9A] disabled:cursor-default disabled:bg-white">
            {profile.data?.department_id && <option value={profile.data.department_id}>{profile.data.department?.name ?? selectedDept?.department_name ?? 'My Department'}</option>}
          </select>
        </div>
      )}
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
      {selectedDept ? (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setSelectedDeptId(null)
                setSearchQuery('')
                setParams({}, { replace: true })
              }}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#e2e8f0] bg-white px-4 text-sm font-semibold text-[#D14E9A] transition-colors hover:border-[#D14E9A]/40 hover:bg-[#FDF2F8]"
            >
              <ArrowLeft size={15} />
              Back
            </button>
            <h2 className="text-[16px] font-bold text-[#0f172a]">
              {selectedDept.department_name} Department
            </h2>
            <span className="rounded-xl bg-[#D14E9A]/10 px-2.5 py-0.5 text-xs font-semibold text-[#D14E9A]">
              2 Modes
            </span>
          </div>
        ) : (
          <div>
            <div className="flex items-center gap-2">
              <LayoutGrid size={18} className="text-[#D14E9A]" strokeWidth={2} />
              <h2 className="text-lg font-bold text-[#D14E9A]">
                Departments
              </h2>
            </div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#6B7280]">
              EXPLORE DEPARTMENT BOARDS, PROJECTS, AND TASK WORKFLOWS
            </p>
          </div>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-2.5">
          {!selectedDept && <div className="relative">
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#94a3b8]"
            />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search departments..."
              className="h-[38px] w-[250px] rounded-[10px] border border-[#cbd5e1] bg-white pl-9 pr-3 text-sm text-[#1F2937] outline-none placeholder:text-[#94a3b8] focus:border-[#D14E9A]"
            />
          </div>}

          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex h-[38px] items-center gap-1.5 rounded-[10px] border border-[#e2e8f0] bg-white px-3.5 text-xs font-semibold text-[#D14E9A] transition-colors hover:border-[#D14E9A]/40 hover:bg-[#FDF2F8]"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>

          {!selectedDept && (
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="inline-flex h-[38px] items-center gap-1.5 rounded-[10px] bg-[#D14E9A] px-4 text-xs font-semibold text-white shadow-[0_2px_8px_rgba(209,78,154,0.28)] transition-colors hover:bg-[#B83681]"
            >
              <Plus size={15} />
              Add Department
            </button>
          )}
        </div>
      </div>

      {/* Quick Metrics Ribbon (Main departments view) */}
      {!selectedDept && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-[14px] border border-[#e2e8f0] border-t-[3px] border-t-[#D14E9A] bg-white px-5 py-4 shadow-[0_2px_8px_rgba(15,23,42,0.03)] transition-transform hover:-translate-y-0.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#64748b]">Total Departments</span>
              <div className="flex h-7 w-7 items-center justify-center rounded-md bg-[#D14E9A]/10 text-[#D14E9A]">
                <LayoutGrid size={14} />
              </div>
            </div>
            <div className="mt-1.5 text-[26px] font-bold text-[#0f172a]">
              {totalDepartmentsCount}
            </div>
          </div>

          <div className="rounded-[14px] border border-[#e2e8f0] border-t-[3px] border-t-[#2563eb] bg-white px-5 py-4 shadow-[0_2px_8px_rgba(15,23,42,0.03)] transition-transform hover:-translate-y-0.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#64748b]">Total Active Projects</span>
              <div className="flex h-7 w-7 items-center justify-center rounded-md bg-[#2563eb]/10 text-[#2563eb]">
                <Folder size={14} />
              </div>
            </div>
            <div className="mt-1.5 text-[26px] font-bold text-[#2563eb]">
              {totalProjectsCount}
            </div>
          </div>

          <div className="rounded-[14px] border border-[#e2e8f0] border-t-[3px] border-t-[#059669] bg-white px-5 py-4 shadow-[0_2px_8px_rgba(15,23,42,0.03)] transition-transform hover:-translate-y-0.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#64748b]">Total Team Members</span>
              <div className="flex h-7 w-7 items-center justify-center rounded-md bg-[#059669]/10 text-[#059669]">
                <Users size={14} />
              </div>
            </div>
            <div className="mt-1.5 text-[26px] font-bold text-[#059669]">
              {totalMembersCount}
            </div>
          </div>

          <div className="rounded-[14px] border border-[#e2e8f0] border-t-[3px] border-t-[#7c3aed] bg-white px-5 py-4 shadow-[0_2px_8px_rgba(15,23,42,0.03)] transition-transform hover:-translate-y-0.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#64748b]">Total Tracked Tasks</span>
              <div className="flex h-7 w-7 items-center justify-center rounded-md bg-[#7c3aed]/10 text-[#7c3aed]">
                <CheckCircle2 size={14} />
              </div>
            </div>
            <div className="mt-1.5 text-[26px] font-bold text-[#7c3aed]">
              {totalTasksCount}
            </div>
          </div>
        </div>
      )}

      {/* Error State */}
      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* Loading State */}
      {loading ? (
        <div className="flex justify-center py-20">
          <HrmsSpinner tip="Loading department boards..." />
        </div>
      ) : selectedDept ? (
        showDepartmentRequests
          ? <DepartmentRequestsPanel departmentId={profile.data?.department_id ?? selectedDept.department_id ?? ''} />
          : <DepartmentModeCards department={selectedDept} onOpen={openDepartmentMode} />
      ) : visibleDepartments.length === 0 ? (
        /* ── EMPTY DEPARTMENTS STATE ── */
        <div className="rounded-2xl border border-dashed border-[#cbd5e1] bg-white px-6 py-16 text-center">
          <p className="text-sm text-[#64748b]">
            {searchQuery
              ? 'No departments match your search.'
              : 'No departments found. Add a department to get started.'}
          </p>
          {!searchQuery && (
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#D14E9A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B83681]"
            >
              <Plus size={14} /> Add Department
            </button>
          )}
        </div>
      ) : (
        /* ── MAIN VIEW: Gradient Department Cards Grid ── */
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
          {visibleDepartments.map((dept, idx) => {
            const palette = [
              { gradient: 'linear-gradient(110deg, #E05BA4, #BD3887)', accent: '#D14E9A' },
              { gradient: 'linear-gradient(110deg, #8F6BDD, #B79AE8)', accent: '#8F6BDD' },
              { gradient: 'linear-gradient(110deg, #438FE0, #80B4EF)', accent: '#438FE0' },
            ][idx % 3]
            const key = dept.department_id ?? '__none__'
            return (
              <div
                key={key}
                role="button"
                tabIndex={0}
                onClick={() => {
                  setSelectedDeptId(key)
                  setSearchQuery('')
                  setParams({ dept: dept.department_id ?? 'none' }, { replace: true })
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    setSelectedDeptId(key)
                    setSearchQuery('')
                    setParams({ dept: dept.department_id ?? 'none' }, { replace: true })
                  }
                }}
                className="flex cursor-pointer flex-col overflow-hidden rounded-[16px] border border-[#e2e8f0] bg-white shadow-[0_2px_10px_rgba(15,23,42,0.04)] transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_16px_32px_-6px_rgba(20,40,79,0.16)]"
              >
                <div className="px-[22px] py-[18px] text-white" style={{ background: palette.gradient }}>
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="truncate text-[17px] font-bold tracking-[-0.01em] text-white">
                      {dept.department_name}
                    </h2>
                    <span
                      title={`${dept.membersCount} team members`}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-white/15 px-2.5 py-0.5 text-xs font-medium text-white backdrop-blur-sm"
                    >
                      <Users size={12} /> {dept.membersCount}
                    </span>
                  </div>
                </div>

                <div className="flex flex-1 flex-col justify-between px-[22px] pt-[18px] pb-[14px]">
                  <StatusChips
                    open={dept.not_started + dept.in_progress}
                    done={dept.completed}
                    review={dept.in_review}
                    reworkOrHold={dept.on_hold + dept.cancelled}
                  />
                </div>

                <div className="flex items-center justify-between border-t border-[#f1f5f9] bg-[#fafbfc] px-[22px] py-3">
                  <span className="text-xs font-medium text-[#64748b]">
                    Normal and recurring tasks
                  </span>
                  <span
                    className="inline-flex items-center gap-1 text-[13px] font-semibold"
                    style={{ color: palette.accent }}
                  >
                    Open Department <ChevronRight size={14} />
                  </span>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {addOpen && (
        <DepartmentFormModal
          onClose={() => setAddOpen(false)}
          onSaved={() => {
            setAddOpen(false)
            void loadData()
          }}
        />
      )}
    </div>
  )
}
