import { AlertCircle, Loader2 } from 'lucide-react'
import { type FormEvent, type ReactNode, useMemo, useState } from 'react'
import { Modal } from '@/components/common/Modal'
import { adminService, employeeService } from '@/services/employeeService'
import { useRemote } from '@/hooks/useRemote'
import type { Department, EmployeeRecord, EmployeeUpdateInput, EmploymentStatus } from '@/types/employee'
import { toFieldErrors, toUserMessage } from '@/utils/apiError'
import { cn } from '@/utils/cn'
import { STATUS_LABELS, STATUS_OPTIONS } from '@/utils/employee'

interface Props {
  /** Present = edit this employee; absent = create. */
  employee?: EmployeeRecord
  departments: Department[]
  departmentsLoading: boolean
  /** Managers may only change designation, phone and employment status. */
  limitedEdit?: boolean
  onClose: () => void
  onSaved: (saved: EmployeeRecord) => void
}

interface FormState {
  first_name: string
  last_name: string
  email: string
  employee_code: string
  department_id: string
  designation: string
  phone: string
  date_of_joining: string
  employment_status: EmploymentStatus
  role: 'EMPLOYEE' | 'TEAM_LEAD' | 'MANAGER'
  reports_to_user_id: string
  team_lead_order: string
  password: string
}

type Errors = Partial<Record<keyof FormState, string>>

const CODE_PATTERN = /^[A-Za-z0-9._-]+$/
const PHONE_PATTERN = /^\+?[0-9 ()-]{6,32}$/
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function initial(e?: EmployeeRecord): FormState {
  return {
    first_name: e?.first_name ?? '',
    last_name: e?.last_name ?? '',
    email: e?.user.email ?? '',
    employee_code: e?.employee_code ?? '',
    department_id: e?.department_id ?? '',
    designation: e?.designation ?? '',
    phone: e?.phone ?? '',
    date_of_joining: e?.date_of_joining ?? '',
    employment_status: e?.employment_status ?? 'ACTIVE',
    role: e?.user.role === 'MANAGER' ? 'MANAGER' : e?.user.role === 'TEAM_LEAD' ? 'TEAM_LEAD' : 'EMPLOYEE',
    reports_to_user_id: e?.reports_to_user_id ?? '',
    team_lead_order: e?.team_lead_order ? String(e.team_lead_order) : '',
    password: '',
  }
}

function validate(f: FormState, creating: boolean, manageHierarchy: boolean, before: FormState): Errors {
  const e: Errors = {}
  const first = f.first_name.trim()
  if (!first) e.first_name = 'First name is required.'
  else if (first.length > 100) e.first_name = 'Use 100 characters or fewer.'
  if (f.last_name.trim().length > 100) e.last_name = 'Use 100 characters or fewer.'
  if (creating) {
    if (!f.email.trim()) e.email = 'Email is required.'
    else if (!EMAIL_PATTERN.test(f.email.trim())) e.email = 'Enter a valid email address.'
  }
  const code = f.employee_code.trim()
  if (!code) e.employee_code = 'Employee code is required.'
  else if (code.length > 50) e.employee_code = 'Use 50 characters or fewer.'
  else if (!CODE_PATTERN.test(code)) e.employee_code = 'Use letters, numbers, dots, dashes and underscores only.'
  if (f.designation.trim().length > 120) e.designation = 'Use 120 characters or fewer.'
  if (f.phone.trim() && !PHONE_PATTERN.test(f.phone.trim())) e.phone = 'Use 6–32 digits; spaces, brackets, dashes and a leading + are allowed.'
  // People added before reporting lines existed have none: only ask when adding someone or changing their role.
  if (manageHierarchy && !f.reports_to_user_id && (creating || before.reports_to_user_id || f.role !== before.role)) e.reports_to_user_id = 'Choose who this person reports to.'
  if (manageHierarchy && f.role === 'TEAM_LEAD') {
    if (!f.department_id) e.department_id = 'A department is required for a team lead.'
    if (!f.team_lead_order) e.team_lead_order = 'Select TL-1, TL-2, or TL-3.'
  }
  return e
}

const blankToNull = (v: string) => (v.trim() === '' ? null : v.trim())

const fieldClass = (invalid: boolean) =>
  cn(
    'w-full rounded-lg border bg-white px-3 py-2 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-ink-muted',
    invalid ? 'border-red-400 focus:ring-red-200' : 'border-line focus:border-brand-500 focus:ring-brand-100',
  )

function Field({ id, label, error, hint, children }: { id: string; label: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-ink">{label}</label>
      {children}
      {error ? <p id={`${id}-error`} className="mt-1 text-xs text-red-600">{error}</p> : hint ? <p className="mt-1 text-xs text-ink-faint">{hint}</p> : null}
    </div>
  )
}

export function EmployeeFormModal({ employee, departments, departmentsLoading, limitedEdit = false, onClose, onSaved }: Props) {
  const creating = !employee
  const [form, setForm] = useState<FormState>(() => initial(employee))
  const [errors, setErrors] = useState<Errors>({})
  const [apiError, setApiError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const admins = useRemote('employee-reporting-admin-options', () => adminService.list(), !limitedEdit)
  const members = useRemote('employee-reporting-team-options', () => employeeService.list({ page: 1, page_size: 100 }), !limitedEdit)

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }))
  const locked = (field: keyof FormState) => !creating && limitedEdit && !['designation', 'phone', 'employment_status'].includes(field)
  const teamLeads = (members.data?.items ?? []).filter((candidate) =>
    candidate.user.role === 'TEAM_LEAD' && candidate.id !== employee?.id && candidate.employment_status === 'ACTIVE',
  )
  const reporters = [
    ...(admins.data ?? []).filter((a) => a.is_active).map((a) => ({ id: a.id, label: `Admin: ${a.full_name || a.email}` })),
    ...(form.role === 'EMPLOYEE' ? teamLeads.map((tl) => ({ id: tl.user_id, label: `TL${tl.team_lead_order ? `-${tl.team_lead_order}` : ''}: ${tl.first_name} ${tl.last_name ?? ''}` })) : []),
  ]
  const occupiedOrders = useMemo(() => new Set((members.data?.items ?? [])
    .filter((candidate) => candidate.department_id === form.department_id && candidate.id !== employee?.id && candidate.user.role === 'TEAM_LEAD')
    .map((candidate) => candidate.team_lead_order).filter((order): order is number => order != null)), [members.data?.items, form.department_id, employee?.id])

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    const found = validate(form, creating, !limitedEdit, initial(employee))
    setErrors(found)
    setApiError(null)
    if (Object.keys(found).length > 0) return

    setSaving(true)
    try {
      let saved: EmployeeRecord
      if (creating) {
        saved = await employeeService.create({
          email: form.email.trim().toLowerCase(),
          employee_code: form.employee_code.trim(),
          first_name: form.first_name.trim(),
          last_name: blankToNull(form.last_name),
          department_id: form.department_id || null,
          reports_to_user_id: form.reports_to_user_id || null,
          team_lead_order: form.role === 'TEAM_LEAD' ? Number(form.team_lead_order) : null,
          designation: blankToNull(form.designation),
          phone: blankToNull(form.phone),
          date_of_joining: form.date_of_joining || null,
          employment_status: form.employment_status,
          role: form.role,
          ...(form.password ? { password: form.password } : {}),
        })
      } else {
        const before = initial(employee)
        const changes: EmployeeUpdateInput = {}
        if (form.first_name.trim() !== before.first_name) changes.first_name = form.first_name.trim()
        if (form.last_name.trim() !== before.last_name) changes.last_name = blankToNull(form.last_name)
        if (form.employee_code.trim() !== before.employee_code) changes.employee_code = form.employee_code.trim()
        if (form.department_id !== before.department_id) changes.department_id = form.department_id || null
        if (form.reports_to_user_id !== before.reports_to_user_id) changes.reports_to_user_id = form.reports_to_user_id || null
        if (form.role !== before.role) changes.role = form.role
        if (form.team_lead_order !== before.team_lead_order) changes.team_lead_order = form.team_lead_order ? Number(form.team_lead_order) : null
        if (form.designation.trim() !== before.designation) changes.designation = blankToNull(form.designation)
        if (form.phone.trim() !== before.phone) changes.phone = blankToNull(form.phone)
        if (form.date_of_joining !== before.date_of_joining) changes.date_of_joining = form.date_of_joining || null
        if (form.employment_status !== before.employment_status) changes.employment_status = form.employment_status
        if (Object.keys(changes).length === 0) {
          setApiError('Nothing was changed.')
          setSaving(false)
          return
        }
        saved = await employeeService.update(employee.id, changes)
      }
      onSaved(saved)
    } catch (error) {
      const fieldErrors = toFieldErrors(error) as Errors
      if (Object.keys(fieldErrors).length > 0) {
        setErrors(fieldErrors)
        setApiError('Please fix the highlighted fields.')
      } else {
        setApiError(toUserMessage(error))
      }
      setSaving(false)
    }
  }

  const err = (k: keyof FormState) => !!errors[k]
  const describe = (k: keyof FormState) => (errors[k] ? `${k}-error` : undefined)

  const setRole = (role: FormState['role']) => {
    setForm((current) => ({
      ...current,
      role,
      team_lead_order: role === 'TEAM_LEAD' ? current.team_lead_order : '',
      reports_to_user_id: role === 'EMPLOYEE' ? current.reports_to_user_id : (admins.data?.find((admin) => admin.is_active)?.id ?? current.reports_to_user_id),
    }))
  }

  return (
    <Modal
      title={creating ? 'Add employee' : 'Edit employee'}
      description={creating ? 'Creates the employee profile and, optionally, their login.' : limitedEdit ? 'As a manager you can change designation, phone and employment status.' : employee.employee_code}
      onClose={onClose}
      busy={saving}
    >
      <form onSubmit={handleSubmit} noValidate>
        <div className="space-y-5 px-6 py-5">
          {apiError && (
            <div role="alert" className="flex gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800">
              <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden />
              <p>{apiError}</p>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="first_name" label="First name *" error={errors.first_name}>
              <input id="first_name" value={form.first_name} onChange={(e) => set('first_name', e.target.value)} disabled={locked('first_name')} aria-invalid={err('first_name')} aria-describedby={describe('first_name')} className={fieldClass(err('first_name'))} autoComplete="off" />
            </Field>
            <Field id="last_name" label="Last name" error={errors.last_name}>
              <input id="last_name" value={form.last_name} onChange={(e) => set('last_name', e.target.value)} disabled={locked('last_name')} aria-invalid={err('last_name')} aria-describedby={describe('last_name')} className={fieldClass(err('last_name'))} autoComplete="off" />
            </Field>
            <Field id="email" label={creating ? 'Email *' : 'Email'} error={errors.email} hint={creating ? undefined : 'The login email cannot be changed here.'}>
              <input id="email" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} disabled={!creating} aria-invalid={err('email')} aria-describedby={describe('email')} className={fieldClass(err('email'))} autoComplete="off" />
            </Field>
            <Field id="employee_code" label="Employee code *" error={errors.employee_code}>
              <input id="employee_code" value={form.employee_code} onChange={(e) => set('employee_code', e.target.value)} disabled={locked('employee_code')} aria-invalid={err('employee_code')} aria-describedby={describe('employee_code')} className={fieldClass(err('employee_code'))} placeholder="EMP-001" autoComplete="off" />
            </Field>
            <Field id="department_id" label="Department" error={errors.department_id} hint={!departmentsLoading && departments.length === 0 ? 'No departments exist yet. The employee can be saved without one.' : undefined}>
              <select id="department_id" value={form.department_id} onChange={(e) => { set('department_id', e.target.value); if (form.role === 'TEAM_LEAD') set('team_lead_order', '') }} disabled={locked('department_id') || departmentsLoading} className={fieldClass(err('department_id'))}>
                <option value="">{departmentsLoading ? 'Loading departments…' : 'No department'}</option>
                {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </Field>
            <Field id="designation" label="Designation" error={errors.designation}>
              <input id="designation" value={form.designation} onChange={(e) => set('designation', e.target.value)} aria-invalid={err('designation')} aria-describedby={describe('designation')} className={fieldClass(err('designation'))} placeholder="Software Engineer" autoComplete="off" />
            </Field>
            <Field id="phone" label="Phone number" error={errors.phone}>
              <input id="phone" type="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)} aria-invalid={err('phone')} aria-describedby={describe('phone')} className={fieldClass(err('phone'))} placeholder="+91 98765 43210" autoComplete="off" />
            </Field>
            <Field id="date_of_joining" label="Date of joining" error={errors.date_of_joining}>
              <input id="date_of_joining" type="date" value={form.date_of_joining} onChange={(e) => set('date_of_joining', e.target.value)} disabled={locked('date_of_joining')} className={fieldClass(err('date_of_joining'))} />
            </Field>
            <Field id="employment_status" label={creating ? 'Initial employment status' : 'Employment status'} error={errors.employment_status}>
              <select id="employment_status" value={form.employment_status} onChange={(e) => set('employment_status', e.target.value as EmploymentStatus)} className={fieldClass(err('employment_status'))}>
                {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
              </select>
            </Field>
          </div>

          {!limitedEdit && <div className="grid gap-4 sm:grid-cols-2">
            <Field id="role" label="Role *" error={errors.role}>
              <select id="role" value={form.role} onChange={(e) => setRole(e.target.value as FormState['role'])} className={fieldClass(err('role'))}>
                <option value="EMPLOYEE">Employee</option><option value="TEAM_LEAD">Team Lead (TL)</option><option value="MANAGER">Manager</option>
              </select>
            </Field>
            {form.role === 'TEAM_LEAD' ? <Field id="team_lead_order" label="Team lead order in department *" error={errors.team_lead_order} hint="Each department can have one TL-1, TL-2, and TL-3.">
              <select id="team_lead_order" value={form.team_lead_order} onChange={(e) => set('team_lead_order', e.target.value)} disabled={!form.department_id} className={fieldClass(err('team_lead_order'))}>
                <option value="">{form.department_id ? 'Select TL-1, TL-2, or TL-3' : 'Select a department first'}</option>
                {[1, 2, 3].filter((order) => !occupiedOrders.has(order)).map((order) => <option key={order} value={order}>TL-{order}</option>)}
              </select>
            </Field> : null}
            <Field id="reports_to_user_id" label="Reporting to *" error={errors.reports_to_user_id} hint={form.role === 'TEAM_LEAD' ? 'Team leads report to an admin.' : 'Employees can report to an admin or a team lead.'}>
              <select id="reports_to_user_id" value={form.reports_to_user_id} onChange={(e) => set('reports_to_user_id', e.target.value)} className={fieldClass(err('reports_to_user_id'))}>
                <option value="">Choose a reporting person</option>{reporters.map((reporter) => <option key={reporter.id} value={reporter.id}>{reporter.label}</option>)}
              </select>
              {(admins.error || members.error) && <p className="mt-1 text-xs text-rose-600">Could not load all reporting options. {admins.error || members.error}</p>}
            </Field>
          </div>}

          {creating && (
            <fieldset className="rounded-xl border border-line bg-slate-50/60 p-4">
              <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-ink-faint">Login access (optional)</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="password" label="Initial password" error={errors.password} hint="Leave empty to create the profile without a login. Min 8 characters with at least one letter and one number.">
                  <input id="password" type="password" value={form.password} onChange={(e) => set('password', e.target.value)} maxLength={128} aria-invalid={err('password')} aria-describedby={describe('password')} className={fieldClass(err('password'))} autoComplete="new-password" />
                </Field>
              </div>
            </fieldset>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-line px-6 py-4">
          <button type="button" onClick={onClose} disabled={saving} className="rounded-lg border border-line bg-white px-4 py-2 text-sm font-medium text-ink hover:bg-slate-50 disabled:opacity-50">Cancel</button>
          <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-70">
            {saving && <Loader2 size={16} className="animate-spin" aria-hidden />}
            {creating ? 'Add employee' : 'Save changes'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
