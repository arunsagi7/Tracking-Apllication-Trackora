import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  CheckCircle2,
  Edit3,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { ConfirmDialog } from '@/components/employees/ConfirmDialog'
import { AdminMemberModal } from '@/components/taskManagement/AdminMemberModal'
import { BulkUploadTeamModal } from '@/components/taskManagement/BulkUploadTeamModal'
import { HrmsSpinner } from '@/components/taskManagement/HrmsSpinner'
import { HrmsStatCard as StatCard } from '@/components/taskManagement/HrmsStatCard'
import { TeamMemberModal } from '@/components/taskManagement/TeamMemberModal'
import { useRemote } from '@/hooks/useRemote'
import { adminService, departmentService, employeeService } from '@/services/employeeService'
import { useAuthStore } from '@/stores/authStore'
import type { AdminMember, Department, EmployeeRecord } from '@/types/employee'
import { toUserMessage } from '@/utils/apiError'
import { employeePermissions, fullName } from '@/utils/employee'
import { cn } from '@/utils/cn'

type MainTab = 'employee' | 'admin'
type PasswordTarget =
  | { kind: 'employee'; record: EmployeeRecord }
  | { kind: 'admin'; record: AdminMember }
type DeleteTarget =
  | { kind: 'employee'; record: EmployeeRecord }
  | { kind: 'admin'; record: AdminMember }

export default function TasksTeamAccessPage() {
  const user = useAuthStore((s) => s.user)
  const isAdmin = user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN'
  const { canCreate, canEdit, canDelete, limitedEdit } = employeePermissions(user)

  const [activeTab, setActiveTab] = useState<MainTab>('employee')
  const [search, setSearch] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const [memberModal, setMemberModal] = useState<EmployeeRecord | 'new' | null>(null)
  const [adminModal, setAdminModal] = useState<AdminMember | 'new' | null>(null)
  const [bulkOpen, setBulkOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [passwordTarget, setPasswordTarget] = useState<PasswordTarget | null>(null)
  const [newPassword, setNewPassword] = useState('')
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [actionBusy, setActionBusy] = useState(false)

  const remote = useRemote('hrms-team-access-e2e', async () => {
    const first = await employeeService.list({ page: 1, page_size: 100 })
    const allMembers = [...first.items]
    for (let p = 2; p <= Math.min(first.pages, 20); p += 1) {
      const next = await employeeService.list({ page: p, page_size: 100 })
      allMembers.push(...next.items)
    }
    const [depts, admins] = await Promise.all([
      departmentService.listAll().catch(() => [] as Department[]),
      isAdmin ? adminService.list().catch(() => [] as AdminMember[]) : Promise.resolve([] as AdminMember[]),
    ])
    return { members: allMembers, departments: depts, admins }
  })

  const members = useMemo(() => remote.data?.members ?? [], [remote.data])
  const departments = useMemo(() => remote.data?.departments ?? [], [remote.data])
  const admins = useMemo(() => remote.data?.admins ?? [], [remote.data])
  const loading = remote.loading
  const error = actionError ?? remote.error
  const fetchAll = remote.reload

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 5000)
    return () => window.clearTimeout(timer)
  }, [notice])

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return members
    return members.filter((m) =>
      [
        m.employee_code,
        fullName(m),
        m.user.email,
        m.department?.name ?? '',
        m.designation ?? '',
        m.user.role,
        m.reports_to_name ?? '',
      ].some((v) => v.toLowerCase().includes(q)),
    )
  }, [members, search])

  const filteredAdmins = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return admins
    return admins.filter((a) =>
      [a.full_name ?? '', a.email].some((v) => v.toLowerCase().includes(q)),
    )
  }, [admins, search])

  const totalMembers = members.length
  const activeMembers = members.filter((m) => m.employment_status === 'ACTIVE').length
  const deptsInUse = new Set(members.map((m) => m.department_id).filter(Boolean)).size
  const totalAdmins = admins.length
  const activeAdmins = admins.filter((a) => a.is_active).length

  const toggleMemberStatus = async (m: EmployeeRecord) => {
    if (!canEdit || actionBusy) return
    const nextStatus = m.employment_status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE'
    setActionBusy(true)
    setActionError(null)
    try {
      await employeeService.update(m.id, { employment_status: nextStatus })
      setNotice(`${fullName(m)} marked ${nextStatus === 'ACTIVE' ? 'Active' : 'Inactive'}.`)
      fetchAll()
    } catch (e) {
      setActionError(toUserMessage(e))
    } finally {
      setActionBusy(false)
    }
  }

  const toggleAdminStatus = async (a: AdminMember) => {
    if (!isAdmin || actionBusy || a.id === user?.id) return
    setActionBusy(true)
    setActionError(null)
    try {
      await adminService.update(a.id, { is_active: !a.is_active })
      setNotice(`${a.full_name || a.email} marked ${!a.is_active ? 'Active' : 'Inactive'}.`)
      fetchAll()
    } catch (e) {
      setActionError(toUserMessage(e))
    } finally {
      setActionBusy(false)
    }
  }

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return
    setActionBusy(true)
    setDeleteError(null)
    try {
      if (deleteTarget.kind === 'employee') {
        const label = fullName(deleteTarget.record)
        await employeeService.remove(deleteTarget.record.id)
        setNotice(`${label} deleted permanently.`)
      } else {
        const label = deleteTarget.record.full_name || deleteTarget.record.email
        await adminService.remove(deleteTarget.record.id)
        setNotice(`${label} deleted.`)
      }
      setDeleteTarget(null)
      fetchAll()
    } catch (e) {
      setDeleteError(toUserMessage(e))
    } finally {
      setActionBusy(false)
    }
  }

  const handleSetPassword = async () => {
    if (!passwordTarget) return
    if (newPassword.length < 8 || !/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      setPasswordError('Password must be 8+ characters and contain at least one letter and one digit.')
      return
    }
    setActionBusy(true)
    setPasswordError(null)
    try {
      if (passwordTarget.kind === 'employee') {
        await employeeService.setPassword(passwordTarget.record.id, newPassword)
        setNotice(`Password updated for ${fullName(passwordTarget.record)}.`)
      } else {
        await adminService.setPassword(passwordTarget.record.id, newPassword)
        setNotice(`Password updated for ${passwordTarget.record.full_name || passwordTarget.record.email}.`)
      }
      setPasswordTarget(null)
      setNewPassword('')
    } catch (e) {
      setPasswordError(toUserMessage(e))
    } finally {
      setActionBusy(false)
    }
  }

  const isEmployeeTab = activeTab === 'employee'

  return (
    <div className="space-y-5">
      {/* Top Action Buttons */}
      <div className="flex flex-wrap items-center justify-end gap-2.5">
        {isEmployeeTab && canCreate && (
          <button
            type="button"
            onClick={() => setBulkOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-[9px] border border-[#D14E9A] bg-transparent px-4 py-2 text-xs font-bold text-[#D14E9A] transition-colors hover:bg-[#FDF2F8]"
          >
            <Upload size={14} />
            Bulk Upload
          </button>
        )}
        {isEmployeeTab && canCreate && (
          <button
            type="button"
            onClick={() => setMemberModal('new')}
            className="inline-flex items-center gap-1.5 rounded-[9px] bg-[#D14E9A] px-4 py-2 text-xs font-bold text-white shadow-[0_2px_8px_rgba(209,78,154,0.28)] transition-colors hover:bg-[#B83681]"
          >
            <Plus size={14} />
            Add Team Member
          </button>
        )}
        {!isEmployeeTab && isAdmin && (
          <button
            type="button"
            onClick={() => setAdminModal('new')}
            className="inline-flex items-center gap-1.5 rounded-[9px] bg-[#D14E9A] px-4 py-2 text-xs font-bold text-white shadow-[0_2px_8px_rgba(209,78,154,0.28)] transition-colors hover:bg-[#B83681]"
          >
            <Plus size={14} />
            Add Admin
          </button>
        )}
      </div>

      {notice && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800"
        >
          <CheckCircle2 size={16} />
          {notice}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700"
        >
          {error}
        </div>
      )}

      {/* Stat Cards */}
      {isEmployeeTab ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <StatCard
            label="Total Team Members"
            value={totalMembers}
            changeLabel={`${activeMembers} active`}
            tone="up"
          />
          <StatCard
            label="Active Team Members"
            value={activeMembers}
            changeLabel="Currently enabled"
          />
          <StatCard
            label="Departments In Use"
            value={deptsInUse}
            changeLabel="Across all team members"
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <StatCard
            label="Total Admins"
            value={totalAdmins}
            changeLabel={`${activeAdmins} active`}
            tone="up"
          />
          <StatCard
            label="Active Admins"
            value={activeAdmins}
            changeLabel="Currently enabled"
          />
        </div>
      )}

      {/* Segmented Tabs + Search + Refresh */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-[9px] border border-[#EAECEF] bg-white p-[3px] shadow-[0_1px_3px_rgba(209,78,154,0.05)]">
          {(
            [
              { key: 'employee', label: 'Team Members' },
              ...(isAdmin ? [{ key: 'admin' as const, label: 'Admins' }] : []),
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={cn(
                'rounded-[7px] px-4 py-1.5 text-xs font-bold transition-all',
                activeTab === tab.key
                  ? 'bg-[#D14E9A] text-white shadow-[0_2px_8px_rgba(209,78,154,0.3)]'
                  : 'text-[#6B7280] hover:text-[#D14E9A]',
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative min-w-[220px] flex-1 max-w-[360px]">
          <Search
            size={14}
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#9CA3AF]"
          />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              isEmployeeTab
                ? 'Search team members by name, email, department, role…'
                : 'Search admins by name, email…'
            }
            className="h-[36px] w-full rounded-[9px] border border-[#D14E9A]/15 bg-[#F3F4F6] pl-9 pr-3 text-[13px] text-[#1F2937] outline-none placeholder:text-[#9CA3AF] focus:border-[#D14E9A] focus:bg-white"
          />
        </div>

        <button
          type="button"
          onClick={() => fetchAll()}
          className="inline-flex h-[36px] items-center gap-1.5 rounded-[7px] border border-black/10 bg-white px-3.5 text-xs font-semibold text-[#D14E9A] hover:bg-[#FDF2F8]"
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          Refresh
        </button>

        <span className="ml-auto text-xs text-[#9CA3AF]">
          {isEmployeeTab
            ? `${filteredMembers.length} of ${members.length} team members`
            : `${filteredAdmins.length} of ${admins.length} admins`}
        </span>
      </div>

      {/* Table Card */}
      <div className="overflow-hidden rounded-[14px] border border-[#EAECEF] bg-white shadow-[0_2px_10px_rgba(209,78,154,0.04)]">
        <div className="overflow-x-auto">
          {isEmployeeTab ? (
            <table className="w-full min-w-[1060px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[#EAECEF] bg-[#F3F4F6] text-[10px] font-bold uppercase tracking-[0.05em] text-[#9CA3AF]">
                  <th className="px-3.5 py-2.5">Member ID</th>
                  <th className="px-3.5 py-2.5">Name</th>
                  <th className="px-3.5 py-2.5">Email</th>
                  <th className="px-3.5 py-2.5">Department</th>
                  <th className="px-3.5 py-2.5">Role</th>
                  <th className="px-3.5 py-2.5">Reporting To</th>
                  <th className="px-3.5 py-2.5">Status</th>
                  <th className="px-3.5 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EAECEF]">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-12 text-center">
                      <HrmsSpinner tip="Loading team members..." />
                    </td>
                  </tr>
                ) : filteredMembers.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-12 text-center text-xs text-[#6B7280]">
                      No team members match your search.
                    </td>
                  </tr>
                ) : (
                  filteredMembers.map((m) => {
                    const isActive = m.employment_status === 'ACTIVE'
                    const reporterLabel = m.reports_to_name
                      ? m.reports_to_role === 'TEAM_LEAD'
                        ? `TL: ${m.reports_to_name}`
                        : m.reports_to_role === 'MANAGER'
                          ? `Manager: ${m.reports_to_name}`
                          : `Admin: ${m.reports_to_name}`
                      : null

                    return (
                      <tr key={m.id} className="transition-colors hover:bg-[#F9FAFB]">
                        <td className="px-3.5 py-3">
                          <span className="inline-block whitespace-nowrap rounded-md border border-[#F59E0B] bg-[#F59E0B]/10 px-2.5 py-0.5 text-[11.5px] font-bold text-[#D97706]">
                            {m.employee_code}
                          </span>
                        </td>
                        <td className="px-3.5 py-3 font-semibold text-[#1F2937]">
                          <Link to={`/employees/${m.id}`} className="hover:text-[#D14E9A] hover:underline">
                            {fullName(m)}
                          </Link>
                        </td>
                        <td className="px-3.5 py-3 text-xs text-[#6B7280]">{m.user.email}</td>
                        <td className="px-3.5 py-3">
                          {m.department?.name ? (
                            <span className="inline-block whitespace-nowrap rounded-md border border-[#0284C7] bg-[#0284C7]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#0284C7]">
                              {m.department.name}
                            </span>
                          ) : (
                            <span className="text-xs text-[#9CA3AF]">—</span>
                          )}
                        </td>
                        <td className="px-3.5 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-block whitespace-nowrap rounded-md bg-[#8B5CF6]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#8B5CF6]">
                              {m.user.role === 'TEAM_LEAD' ? 'Team Lead (TL)' : m.user.role === 'MANAGER' ? 'Manager' : 'Employee'}
                            </span>
                            {m.designation && (
                              <span className="text-xs text-[#6B7280]">{m.designation}</span>
                            )}
                          </div>
                        </td>
                        <td className="px-3.5 py-3">
                          {reporterLabel ? (
                            <span className="inline-block whitespace-nowrap rounded-md border border-[#8B5CF6]/30 bg-[#8B5CF6]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#8B5CF6]">
                              {reporterLabel}
                            </span>
                          ) : (
                            <span className="text-xs text-[#9CA3AF]">—</span>
                          )}
                        </td>
                        <td className="px-3.5 py-3">
                          <button
                            type="button"
                            onClick={() => void toggleMemberStatus(m)}
                            disabled={!canEdit}
                            title={canEdit ? 'Click to toggle Active / Inactive' : undefined}
                            className={cn(
                              'rounded-full px-2.5 py-0.5 text-[11px] font-bold transition-opacity',
                              isActive
                                ? 'bg-[#10B981]/15 text-[#10B981]'
                                : 'bg-[#D14E9A]/15 text-[#D14E9A]',
                              canEdit ? 'cursor-pointer hover:opacity-80' : 'cursor-default',
                            )}
                          >
                            {m.employment_status === 'ACTIVE'
                              ? 'Active'
                              : m.employment_status === 'ON_LEAVE'
                                ? 'On Leave'
                                : 'Inactive'}
                          </button>
                        </td>
                        <td className="px-3.5 py-3">
                          <div className="flex items-center gap-1.5">
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => setMemberModal(m)}
                                className="inline-flex items-center gap-1 rounded-md border border-[#0284C7] bg-[#0284C7]/10 px-2.5 py-1 text-[11px] font-semibold text-[#0284C7] hover:bg-[#0284C7]/20"
                              >
                                <Edit3 size={11} /> Edit
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => {
                                  setPasswordTarget({ kind: 'employee', record: m })
                                  setNewPassword('')
                                  setPasswordError(null)
                                }}
                                title="Set a new password"
                                className="inline-flex items-center gap-1 rounded-md border border-[#8B5CF6] bg-[#8B5CF6]/10 px-2.5 py-1 text-[11px] font-semibold text-[#8B5CF6] hover:bg-[#8B5CF6]/20"
                              >
                                <KeyRound size={11} /> Password
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => {
                                  setDeleteError(null)
                                  setDeleteTarget({ kind: 'employee', record: m })
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-[#D14E9A] bg-[#D14E9A]/10 px-2.5 py-1 text-[11px] font-semibold text-[#D14E9A] hover:bg-[#D14E9A]/20"
                              >
                                <Trash2 size={11} /> Delete
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full min-w-[700px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[#EAECEF] bg-[#F3F4F6] text-[10px] font-bold uppercase tracking-[0.05em] text-[#9CA3AF]">
                  <th className="px-4 py-2.5">Name</th>
                  <th className="px-4 py-2.5">Email</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EAECEF]">
                {loading ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-12 text-center">
                      <HrmsSpinner tip="Loading admins..." />
                    </td>
                  </tr>
                ) : filteredAdmins.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-12 text-center text-xs text-[#6B7280]">
                      No admins match your search.
                    </td>
                  </tr>
                ) : (
                  filteredAdmins.map((a) => {
                    const isSelf = a.id === user?.id
                    return (
                      <tr key={a.id} className="transition-colors hover:bg-[#F9FAFB]">
                        <td className="px-4 py-3 font-semibold text-[#1F2937]">
                          {a.full_name || '—'}
                          {isSelf && (
                            <span className="ml-2 rounded bg-[#FDF2F8] px-1.5 py-0.5 text-[10px] font-bold text-[#D14E9A]">
                              You
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-[#6B7280]">{a.email}</td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            disabled={isSelf}
                            onClick={() => void toggleAdminStatus(a)}
                            title={isSelf ? 'Cannot deactivate your own account' : 'Click to toggle'}
                            className={cn(
                              'rounded-full px-2.5 py-0.5 text-[11px] font-bold',
                              a.is_active
                                ? 'bg-[#10B981]/15 text-[#10B981]'
                                : 'bg-[#D14E9A]/15 text-[#D14E9A]',
                              isSelf ? 'cursor-default opacity-80' : 'cursor-pointer hover:opacity-80',
                            )}
                          >
                            {a.is_active ? 'Active' : 'Inactive'}
                          </button>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setAdminModal(a)}
                              className="inline-flex items-center gap-1 rounded-md border border-[#0284C7] bg-[#0284C7]/10 px-2.5 py-1 text-[11px] font-semibold text-[#0284C7] hover:bg-[#0284C7]/20"
                            >
                              <Edit3 size={11} /> Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPasswordTarget({ kind: 'admin', record: a })
                                setNewPassword('')
                                setPasswordError(null)
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-[#8B5CF6] bg-[#8B5CF6]/10 px-2.5 py-1 text-[11px] font-semibold text-[#8B5CF6] hover:bg-[#8B5CF6]/20"
                            >
                              <KeyRound size={11} /> Password
                            </button>
                            {!isSelf && (
                              <button
                                type="button"
                                onClick={() => {
                                  setDeleteError(null)
                                  setDeleteTarget({ kind: 'admin', record: a })
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-[#D14E9A] bg-[#D14E9A]/10 px-2.5 py-1 text-[11px] font-semibold text-[#D14E9A] hover:bg-[#D14E9A]/20"
                              >
                                <Trash2 size={11} /> Delete
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Team Member Add/Edit Modal */}
      {memberModal && (
        <TeamMemberModal
          member={memberModal === 'new' ? undefined : memberModal}
          departments={departments}
          admins={admins}
          allMembers={members}
          limitedEdit={memberModal !== 'new' && limitedEdit}
          onClose={() => setMemberModal(null)}
          onDepartmentAdded={() => fetchAll()}
          onSaved={(saved) => {
            setNotice(
              memberModal === 'new'
                ? `${fullName(saved)} added to Team Access.`
                : `${fullName(saved)} updated.`,
            )
            setMemberModal(null)
            fetchAll()
          }}
        />
      )}

      {/* Admin Add/Edit Modal */}
      {adminModal && (
        <AdminMemberModal
          admin={adminModal === 'new' ? undefined : adminModal}
          isSelf={adminModal !== 'new' && adminModal.id === user?.id}
          onClose={() => setAdminModal(null)}
          onSaved={(saved) => {
            setNotice(
              adminModal === 'new'
                ? `Admin ${saved.full_name || saved.email} added.`
                : `Admin ${saved.full_name || saved.email} updated.`,
            )
            setAdminModal(null)
            fetchAll()
          }}
        />
      )}

      {/* Delete Confirm */}
      {deleteTarget && (
        <ConfirmDialog
          title={deleteTarget.kind === 'employee' ? 'Delete team member?' : 'Delete admin?'}
          message={
            deleteTarget.kind === 'employee'
              ? `Permanently delete "${fullName(deleteTarget.record)}" and their login? If they have attendance history, set them Inactive instead.`
              : `Are you sure you want to delete admin "${deleteTarget.record.full_name || deleteTarget.record.email}"?`
          }
          confirmLabel="Yes, Delete"
          tone="danger"
          busy={actionBusy}
          error={deleteError}
          onClose={() => setDeleteTarget(null)}
          onConfirm={() => void handleConfirmDelete()}
        />
      )}

      {/* Set Password Modal */}
      {passwordTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-[#EAECEF] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#EAECEF] px-5 py-4">
              <div className="flex items-center gap-2">
                <KeyRound size={17} className="text-[#D14E9A]" />
                <h3 className="text-sm font-bold text-[#1F2937]">
                  Set Password —{' '}
                  {passwordTarget.kind === 'employee'
                    ? fullName(passwordTarget.record)
                    : passwordTarget.record.full_name || passwordTarget.record.email}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPasswordTarget(null)}
                className="rounded-lg p-1 text-[#6B7280] hover:bg-slate-100"
              >
                <X size={16} />
              </button>
            </div>
            <div className="space-y-3 p-5">
              <p className="text-xs text-[#6B7280]">
                Sets a new login password for{' '}
                <b>
                  {passwordTarget.kind === 'employee'
                    ? passwordTarget.record.user.email
                    : passwordTarget.record.email}
                </b>{' '}
                and ends their active sessions.
              </p>
              {passwordError && (
                <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                  {passwordError}
                </p>
              )}
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#1F2937]">
                  New Password (8+ chars, letter & digit)
                </label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Enter new password"
                  className="w-full rounded-lg border border-[#EAECEF] px-3 py-2 text-sm outline-none focus:border-[#D14E9A]"
                  autoFocus
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-[#EAECEF] bg-[#F8F9FA] px-5 py-3">
              <button
                type="button"
                onClick={() => setPasswordTarget(null)}
                className="rounded-lg border border-[#EAECEF] bg-white px-4 py-1.5 text-xs font-semibold text-[#4B5563]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleSetPassword()}
                className="rounded-lg bg-[#D14E9A] px-4 py-1.5 text-xs font-bold text-white hover:bg-[#B83681] disabled:opacity-50"
              >
                {actionBusy ? 'Saving…' : 'Update Password'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Upload Modal */}
      <BulkUploadTeamModal
        open={bulkOpen}
        departments={departments}
        existingMembers={members}
        admins={admins}
        onClose={() => setBulkOpen(false)}
        onSuccess={() => fetchAll()}
      />
    </div>
  )
}
