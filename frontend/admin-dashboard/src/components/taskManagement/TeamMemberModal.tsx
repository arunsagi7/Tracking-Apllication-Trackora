import { type FormEvent, useState } from 'react'
import { AlertCircle, Plus, UserCheck, X } from 'lucide-react'
import { DepartmentFormModal } from '@/components/departments/DepartmentFormModal'
import { employeeService } from '@/services/employeeService'
import type {
  AdminMember,
  Department,
  EmployeeRecord,
  EmploymentStatus,
} from '@/types/employee'
import { toUserMessage } from '@/utils/apiError'
import { fullName } from '@/utils/employee'

interface Props {
  member?: EmployeeRecord
  departments: Department[]
  admins: AdminMember[]
  allMembers: EmployeeRecord[]
  limitedEdit?: boolean
  onClose: () => void
  onDepartmentAdded: (dept: Department) => void
  onSaved: (saved: EmployeeRecord) => void
}

const CODE_RE = /^[A-Za-z0-9._-]+$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function TeamMemberModal({
  member,
  departments,
  admins,
  allMembers,
  limitedEdit = false,
  onClose,
  onDepartmentAdded,
  onSaved,
}: Props) {
  const isEdit = Boolean(member)
  const [employeeCode, setEmployeeCode] = useState(member?.employee_code ?? '')
  const [firstName, setFirstName] = useState(member?.first_name ?? '')
  const [lastName, setLastName] = useState(member?.last_name ?? '')
  const [email, setEmail] = useState(member?.user.email ?? '')
  const [departmentId, setDepartmentId] = useState(member?.department_id ?? '')
  const [role, setRole] = useState<'EMPLOYEE' | 'TEAM_LEAD' | 'MANAGER'>(
    member?.user.role === 'TEAM_LEAD' ? 'TEAM_LEAD' : member?.user.role === 'MANAGER' ? 'MANAGER' : 'EMPLOYEE',
  )
  const [designation, setDesignation] = useState(member?.designation ?? '')
  const [reportsToUserId, setReportsToUserId] = useState(
    member?.reports_to_user_id ?? (admins[0]?.id ?? ''),
  )
  const [password, setPassword] = useState('')
  const [employmentStatus, setEmploymentStatus] = useState<EmploymentStatus>(
    member?.employment_status ?? 'ACTIVE',
  )
  const [localDepts, setLocalDepts] = useState<Department[]>(departments)
  const [addDeptOpen, setAddDeptOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const teamLeads = allMembers.filter(
    (m) => (m.user.role === 'TEAM_LEAD' || m.user.role === 'MANAGER') && m.user_id !== member?.user_id,
  )

  const effectiveReportsTo =
    role !== 'EMPLOYEE' && teamLeads.some((tl) => tl.user_id === reportsToUserId)
      ? (admins[0]?.id ?? '')
      : reportsToUserId

  const handleRoleChange = (nextRole: 'EMPLOYEE' | 'TEAM_LEAD' | 'MANAGER') => {
    setRole(nextRole)
    if (nextRole !== 'EMPLOYEE' && teamLeads.some((tl) => tl.user_id === reportsToUserId)) {
      setReportsToUserId(admins[0]?.id ?? '')
    }
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (saving) return
    setError(null)

    const code = employeeCode.trim()
    const first = firstName.trim()
    const mail = email.trim()

    if (!code || !CODE_RE.test(code)) {
      setError('Valid Member ID is required (letters, numbers, ., _, -).')
      return
    }
    if (!first) {
      setError('First name is required.')
      return
    }
    if (!isEdit && (!mail || !EMAIL_RE.test(mail))) {
      setError('Valid email address is required.')
      return
    }
    if (!isEdit && password && (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password))) {
      setError('Password must be 8+ characters and contain at least one letter and one digit.')
      return
    }

    setSaving(true)
    try {
      let saved: EmployeeRecord
      if (isEdit && member) {
        const changes = limitedEdit
          ? {
              designation: designation.trim() || null,
              employment_status: employmentStatus,
            }
          : {
              employee_code: code,
              first_name: first,
              last_name: lastName.trim() || null,
              department_id: departmentId || null,
              reports_to_user_id: effectiveReportsTo || null,
              role,
              designation: designation.trim() || null,
              employment_status: employmentStatus,
            }
        saved = await employeeService.update(member.id, changes)
      } else {
        saved = await employeeService.create({
          employee_code: code,
          first_name: first,
          last_name: lastName.trim() || null,
          email: mail,
          department_id: departmentId || null,
          reports_to_user_id: effectiveReportsTo || null,
          role,
          designation: designation.trim() || null,
          employment_status: employmentStatus,
          ...(password ? { password } : {}),
        })
      }
      onSaved(saved)
    } catch (err) {
      setError(toUserMessage(err))
      setSaving(false)
    }
  }

  const inputCls =
    'h-[38px] w-full rounded-lg border border-[#EAECEF] bg-[#F3F4F6] px-3 text-[13px] text-[#1F2937] outline-none placeholder:text-[#9CA3AF] focus:border-[#D14E9A] focus:bg-white disabled:cursor-not-allowed disabled:opacity-60'
  const labelCls =
    'mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.06em] text-[#1F2937]'

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]">
        <div className="w-full max-w-[700px] overflow-hidden rounded-2xl border border-[#EAECEF] bg-white shadow-2xl">
          <div className="flex items-center justify-between border-b border-[#EAECEF] px-6 py-4">
            <div className="flex items-center gap-2">
              <UserCheck size={18} className="text-[#D14E9A]" />
              <h2 className="text-[16px] font-bold text-[#1F2937]">
                {isEdit ? 'Edit Team Member' : 'Add Team Member'}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded-lg p-1 text-[#6B7280] hover:bg-slate-100"
              aria-label="Close modal"
            >
              <X size={18} />
            </button>
          </div>

          <form onSubmit={handleSubmit} noValidate>
            <div className="max-h-[75vh] space-y-4 overflow-y-auto px-6 py-5">
              {error && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700"
                >
                  <AlertCircle size={15} className="shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>Member ID *</label>
                  <input
                    value={employeeCode}
                    onChange={(e) => setEmployeeCode(e.target.value)}
                    disabled={limitedEdit}
                    placeholder="e.g. TM-0142"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Email *</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={isEdit}
                    placeholder="name@company.com"
                    className={inputCls}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>First Name *</label>
                  <input
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    disabled={limitedEdit}
                    placeholder="e.g. Arun"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Last Name</label>
                  <input
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    disabled={limitedEdit}
                    placeholder="e.g. Kumar"
                    className={inputCls}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#1F2937]">
                      Department
                    </label>
                    {!limitedEdit && (
                      <button
                        type="button"
                        onClick={() => setAddDeptOpen(true)}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-[#D14E9A] hover:underline"
                      >
                        <Plus size={12} /> Add New Department
                      </button>
                    )}
                  </div>
                  <select
                    value={departmentId}
                    onChange={(e) => {
                      if (e.target.value === '__ADD_NEW__') {
                        setAddDeptOpen(true)
                        return
                      }
                      setDepartmentId(e.target.value)
                    }}
                    disabled={limitedEdit}
                    className={inputCls}
                  >
                    <option value="">No Department</option>
                    {localDepts.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                    {!limitedEdit && <option value="__ADD_NEW__">+ Add New Department</option>}
                  </select>
                </div>

                <div>
                  <label className={labelCls}>Access Role</label>
                  <select
                    value={role}
                    onChange={(e) => handleRoleChange(e.target.value as 'EMPLOYEE' | 'TEAM_LEAD' | 'MANAGER')}
                    disabled={limitedEdit}
                    className={inputCls}
                  >
                    <option value="EMPLOYEE">Employee</option>
                    <option value="TEAM_LEAD">Team Lead (TL)</option>
                    <option value="MANAGER">Manager</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>Designation</label>
                  <input
                    value={designation}
                    onChange={(e) => setDesignation(e.target.value)}
                    placeholder="e.g. Developer, Designer"
                    className={inputCls}
                  />
                </div>

                <div>
                  <label className={labelCls}>Reporting To</label>
                  <select
                    value={effectiveReportsTo}
                    onChange={(e) => setReportsToUserId(e.target.value)}
                    disabled={limitedEdit}
                    className={inputCls}
                  >
                    <option value="">Unassigned</option>
                    {admins.map((a) => (
                      <option key={a.id} value={a.id}>
                        Admin: {a.full_name || a.email}
                      </option>
                    ))}
                    {role === 'EMPLOYEE' &&
                      teamLeads.map((tl) => (
                        <option key={tl.user_id} value={tl.user_id}>
                          {tl.user.role === 'TEAM_LEAD' ? 'TL' : 'Manager'}: {fullName(tl)} ({tl.employee_code})
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {!isEdit ? (
                  <div>
                    <label className={labelCls}>Password (optional)</label>
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="8+ chars, letter & digit"
                      className={inputCls}
                    />
                  </div>
                ) : (
                  <div>
                    <label className={labelCls}>Password</label>
                    <div className="flex h-[38px] items-center rounded-lg border border-[#EAECEF] bg-[#F8F9FA] px-3 text-xs text-[#6B7280]">
                      Use the table &ldquo;Password&rdquo; button to reset password
                    </div>
                  </div>
                )}

                <div>
                  <label className={labelCls}>Status</label>
                  <div className="flex h-[38px] items-center gap-3">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={employmentStatus === 'ACTIVE'}
                      onClick={() =>
                        setEmploymentStatus((s) => (s === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE'))
                      }
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                        employmentStatus === 'ACTIVE' ? 'bg-[#D14E9A]' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                          employmentStatus === 'ACTIVE' ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                    <span className="text-xs font-semibold text-[#1F2937]">
                      {employmentStatus === 'ACTIVE' ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2.5 border-t border-[#EAECEF] bg-[#F8F9FA] px-6 py-3.5">
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className="rounded-lg border border-[#EAECEF] bg-white px-4 py-2 text-xs font-semibold text-[#4B5563] hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-[#D14E9A] px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#B83681] disabled:opacity-50"
              >
                {saving ? 'Saving…' : isEdit ? 'Save Changes' : 'Add Team Member'}
              </button>
            </div>
          </form>
        </div>
      </div>

      {addDeptOpen && (
        <DepartmentFormModal
          onClose={() => setAddDeptOpen(false)}
          onSaved={(created) => {
            setLocalDepts((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)))
            setDepartmentId(created.id)
            onDepartmentAdded(created)
            setAddDeptOpen(false)
          }}
        />
      )}
    </>
  )
}
