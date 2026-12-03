import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowLeft,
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
import { HRMS_CARD_PALETTES } from '@/components/taskManagement/hrmsTheme'
import { useRemote } from '@/hooks/useRemote'
import { departmentService } from '@/services/employeeService'
import { taskService } from '@/services/taskService'
import type { Department } from '@/types/employee'
import type { DepartmentOverview, ProjectOverview } from '@/types/task'

interface MergedDepartment extends DepartmentOverview {
  membersCount: number
}

function projectDisplayName(name: string): string {
  return name.trim() === '' ? 'General Tasks' : name
}

function projectCompletionRate(p: ProjectOverview): number {
  return p.task_count > 0 ? Math.round((p.completed / p.task_count) * 100) : 0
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
  const navigate = useNavigate()
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedDeptId, setSelectedDeptId] = useState<string | null>(null)
  const [addOpen, setAddOpen] = useState(false)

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
    if (!selectedDeptId) return null
    return (
      mergedDepartments.find((d) => (d.department_id ?? '__none__') === selectedDeptId) ?? null
    )
  }, [mergedDepartments, selectedDeptId])

  const filteredDepartments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return mergedDepartments
    return mergedDepartments.filter((d) => d.department_name.toLowerCase().includes(q))
  }, [mergedDepartments, searchQuery])

  const filteredProjects = useMemo(() => {
    if (!selectedDept) return []
    const q = searchQuery.trim().toLowerCase()
    if (!q) return selectedDept.projects
    return selectedDept.projects.filter((p) =>
      projectDisplayName(p.project_name).toLowerCase().includes(q),
    )
  }, [selectedDept, searchQuery])

  const totalDepartmentsCount = mergedDepartments.length
  const totalProjectsCount = mergedDepartments.reduce((s, d) => s + d.project_count, 0)
  const totalMembersCount = directoryDepts.reduce((s, d) => s + d.employee_count, 0)
  const totalTasksCount = mergedDepartments.reduce((s, d) => s + d.task_count, 0)

  const openProjectBoard = (dept: DepartmentOverview, projectName: string) => {
    const qs = new URLSearchParams({
      dept: dept.department_id ?? 'none',
      deptName: dept.department_name,
      project: projectName,
    }).toString()
    navigate(`/tasks/projects/board?${qs}`)
  }

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        {selectedDept ? (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setSelectedDeptId(null)
                setSearchQuery('')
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
              {filteredProjects.length} {filteredProjects.length === 1 ? 'Project' : 'Projects'}
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2.5">
            <span className="rounded-xl bg-[#D14E9A]/10 px-3 py-1 text-xs font-bold text-[#D14E9A]">
              {totalDepartmentsCount} {totalDepartmentsCount === 1 ? 'Board' : 'Boards'}
            </span>
          </div>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#94a3b8]"
            />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={selectedDept ? 'Search projects...' : 'Search departments...'}
              className="h-[38px] w-[250px] rounded-[10px] border border-[#cbd5e1] bg-white pl-9 pr-3 text-sm text-[#1F2937] outline-none placeholder:text-[#94a3b8] focus:border-[#D14E9A]"
            />
          </div>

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
      {loading && !overview ? (
        <div className="flex justify-center py-20 text-sm text-[#64748b]">
          Loading department boards…
        </div>
      ) : selectedDept ? (
        /* ── DRILL-DOWN: Projects inside Selected Department ── */
        filteredProjects.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#cbd5e1] bg-white px-6 py-16 text-center">
            <p className="text-sm text-[#64748b]">
              No projects found under <b>{selectedDept.department_name}</b>.
            </p>
            <button
              type="button"
              onClick={() => navigate('/tasks/list')}
              className="mt-4 rounded-lg bg-[#D14E9A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B83681]"
            >
              View All Tasks
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
            {filteredProjects.map((proj, idx) => {
              const palette = HRMS_CARD_PALETTES[idx % HRMS_CARD_PALETTES.length]
              const display = projectDisplayName(proj.project_name)
              const prefix = display.substring(0, 3).toUpperCase()
              const rate = projectCompletionRate(proj)
              return (
                <div
                  key={proj.project_name || idx}
                  role="button"
                  tabIndex={0}
                  onClick={() => openProjectBoard(selectedDept, proj.project_name)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') openProjectBoard(selectedDept, proj.project_name)
                  }}
                  className="flex cursor-pointer flex-col overflow-hidden rounded-[16px] border border-[#e2e8f0] bg-white shadow-[0_2px_10px_rgba(15,23,42,0.04)] transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_16px_32px_-6px_rgba(20,40,79,0.16)]"
                >
                  <div className="px-5 py-4 text-white" style={{ background: palette.gradient }}>
                    <div className="mb-2 flex items-center justify-between">
                      <span className="rounded-xl border border-white/25 bg-white/20 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-[0.08em]">
                        {prefix}
                      </span>
                      <span className="rounded-xl bg-white/15 px-2.5 py-0.5 text-xs font-medium text-white">
                        {proj.task_count} {proj.task_count === 1 ? 'task' : 'tasks'}
                      </span>
                    </div>
                    <h3 className="truncate text-[18px] font-bold tracking-[-0.01em] text-white">
                      {display}
                    </h3>
                  </div>

                  <div className="flex flex-1 flex-col justify-between px-5 pt-4 pb-3.5">
                    <div className="mb-3.5">
                      <div className="mb-1.5 flex items-center justify-between text-xs text-[#64748b]">
                        <span className="font-medium">Overall Completion</span>
                        <span className="font-bold" style={{ color: palette.accent }}>
                          {rate}%
                        </span>
                      </div>
                      <div className="h-[7px] w-full overflow-hidden rounded-full bg-[#f1f5f9]">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{ width: `${rate}%`, background: palette.accent }}
                        />
                      </div>
                    </div>

                    <StatusChips
                      open={proj.not_started + proj.in_progress}
                      done={proj.completed}
                      review={proj.in_review}
                      reworkOrHold={proj.on_hold + proj.cancelled}
                    />
                  </div>

                  <div className="flex items-center justify-between border-t border-[#f1f5f9] bg-[#fafbfc] px-5 py-3">
                    <span className="text-xs font-medium text-[#64748b]">Project Details</span>
                    <span
                      className="inline-flex items-center gap-1 text-xs font-semibold"
                      style={{ color: palette.accent }}
                    >
                      Open Tasks <ChevronRight size={13} />
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        )
      ) : filteredDepartments.length === 0 ? (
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
          {filteredDepartments.map((dept, idx) => {
            const palette = HRMS_CARD_PALETTES[idx % HRMS_CARD_PALETTES.length]
            const key = dept.department_id ?? '__none__'
            return (
              <div
                key={key}
                role="button"
                tabIndex={0}
                onClick={() => {
                  setSelectedDeptId(key)
                  setSearchQuery('')
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    setSelectedDeptId(key)
                    setSearchQuery('')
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
                    {dept.project_count} {dept.project_count === 1 ? 'Project' : 'Projects'} · Open Board
                  </span>
                  <span
                    className="inline-flex items-center gap-1 text-[13px] font-semibold"
                    style={{ color: palette.accent }}
                  >
                    View Projects <ChevronRight size={14} />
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
