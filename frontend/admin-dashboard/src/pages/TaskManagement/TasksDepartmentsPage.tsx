import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  CheckCircle2,
  ChevronRight,
  Folder,
  LayoutGrid,
  Plus,
  RefreshCw,
  Search,
  Users,
} from 'lucide-react'
import { DepartmentFormModal } from '@/components/departments/DepartmentFormModal'
import ProjectBoardPage from '@/pages/TaskManagement/ProjectBoardPage'
import { DepartmentRequestsBoard } from '@/components/tasks/DepartmentRequestsBoard'
import { HrmsSpinner } from '@/components/taskManagement/HrmsSpinner'
import { useRemote } from '@/hooks/useRemote'
import { departmentService, employeeService } from '@/services/employeeService'
import { taskService } from '@/services/taskService'
import { useAuthStore } from '@/stores/authStore'
import type { Department } from '@/types/employee'
import type { DepartmentOverview } from '@/types/task'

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

export default function TasksDepartmentsPage() {
  const [params, setParams] = useSearchParams()
  const user = useAuthStore((state) => state.user)
  const isTeamLead = user?.role === 'TEAM_LEAD'
  const canReviewDepartmentRequests =
    isTeamLead || user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN' || user?.role === 'MANAGER'
  const [searchQuery, setSearchQuery] = useState('')
  // The URL is the source of truth, so the board's Back link (no ?dept) returns to the department cards.
  const deptParam = params.get('dept')
  const selectedDeptId: string | null = deptParam == null ? null : deptParam === 'none' ? '__none__' : deptParam
  const [showDepartmentRequests, setShowDepartmentRequests] = useState(false)
  const requestsOpen = canReviewDepartmentRequests && showDepartmentRequests
  const [addOpen, setAddOpen] = useState(false)
  const profile = useRemote(
    `department-workspace-profile-${user?.employee_id ?? 'none'}`,
    () => employeeService.get(user!.employee_id!),
    isTeamLead && Boolean(user?.employee_id),
  )
  useEffect(() => {
    if (!isTeamLead || !profile.data?.department_id || params.get('scope') === 'department') return
    setParams({
      dept: profile.data.department_id,
      deptName: profile.data.department?.name ?? 'My Department',
      scope: 'department',
      mode: 'normal',
    }, { replace: true })
  }, [isTeamLead, profile.data?.department_id, profile.data?.department?.name, params, setParams])
  const requestInbox = useRemote(
    `department-workspace-requests-${user?.id ?? 'none'}-${profile.data?.department_id ?? 'all'}`,
    async () => {
      // HRMS badge: every pending request across normal, recurring and inter-team work.
      const departmentId = isTeamLead ? profile.data?.department_id ?? undefined : undefined
      const counts = await Promise.all(
        (['normal', 'recurring', 'interteam'] as const).map((mode) =>
          taskService
            .workspace({ scope: 'department_requests', mode, request_status: 'pending', department_id: departmentId })
            .then((rows) => rows.length)
            .catch(() => 0),
        ),
      )
      return counts.reduce((sum, n) => sum + n, 0)
    },
    canReviewDepartmentRequests && (!isTeamLead || Boolean(profile.data?.department_id)),
  )

  const remote = useRemote('hrms-departments-overview', async () => {
    const [ov, depts] = await Promise.all([
      taskService.overview(),
      departmentService.listAll().catch(() => taskService.departmentOptions().catch(() => []) as Promise<Pick<Department, 'id' | 'name' | 'employee_count'>[]>),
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
    // HRMS: a team lead opens their own department by default and may pick any other one, where they see
    // only the work they report on.
    const teamLeadDeptId = isTeamLead ? (selectedDeptId ?? profile.data?.department_id ?? null) : null
    if (teamLeadDeptId) {
      return mergedDepartments.find((department) => department.department_id === teamLeadDeptId) ?? null
    }
    if (!selectedDeptId) return null
    return (
      mergedDepartments.find((d) => (d.department_id ?? '__none__') === selectedDeptId) ?? null
    )
  }, [isTeamLead, profile.data?.department_id, mergedDepartments, selectedDeptId])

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

  return (
    <div className="space-y-6">
      {canReviewDepartmentRequests && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-xl bg-[#f1f3f5] p-1">
            <button type="button" aria-pressed={!showDepartmentRequests} onClick={() => setShowDepartmentRequests(false)} className={`rounded-lg px-4 py-2.5 text-sm font-semibold ${!showDepartmentRequests ? 'bg-[#D14E9A] text-white shadow-sm' : 'text-[#4b5563] hover:bg-white'}`}>
              All Departments
            </button>
            <button type="button" aria-pressed={showDepartmentRequests} onClick={() => setShowDepartmentRequests(true)} className={`rounded-lg px-4 py-2.5 text-sm font-semibold ${showDepartmentRequests ? 'bg-[#D14E9A] text-white shadow-sm' : 'text-[#4b5563] hover:bg-white'}`}>
              Requests From Other Department{(requestInbox.data ?? 0) > 0 ? ` (${requestInbox.data})` : ''}
            </button>
          </div>
          {isTeamLead && (
            <select
              aria-label="Select department"
              value={selectedDept?.department_id ?? profile.data?.department_id ?? ''}
              onChange={(event) => {
                const next = mergedDepartments.find((department) => department.department_id === event.target.value)
                if (!next?.department_id) return
                setShowDepartmentRequests(false)
                setParams({ dept: next.department_id, deptName: next.department_name, scope: 'department', mode: 'normal' }, { replace: true })
              }}
              className="w-[280px] rounded-lg border border-[#e2e8f0] bg-white px-4 py-3 text-sm font-medium text-[#526079] outline-none focus:border-[#D14E9A]"
            >
              {mergedDepartments.filter((department) => department.department_id).map((department) => (
                <option key={department.department_id} value={department.department_id!}>{department.department_name}</option>
              ))}
            </select>
          )}
        </div>
      )}
      {/* Header Bar (department list only: an opened department shows the board's own breadcrumb and Back) */}
      {!selectedDept && !requestsOpen && <div className="flex flex-wrap items-center justify-between gap-4">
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
      </div>}

      {/* Quick Metrics Ribbon (Main departments view) */}
      {!selectedDept && !requestsOpen && (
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
      ) : canReviewDepartmentRequests && showDepartmentRequests ? (
        <DepartmentRequestsBoard
          departmentId={isTeamLead ? profile.data?.department_id ?? undefined : undefined}
          onChanged={() => void requestInbox.reload()}
        />
      ) : selectedDept ? (
        <ProjectBoardPage />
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
                  setSearchQuery('')
                  setParams({ dept: dept.department_id ?? 'none', deptName: dept.department_name, scope: 'department', mode: 'normal' }, { replace: true })
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    setSearchQuery('')
                    setParams({ dept: dept.department_id ?? 'none', deptName: dept.department_name, scope: 'department', mode: 'normal' }, { replace: true })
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
