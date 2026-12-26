import { AlertCircle, BriefcaseBusiness, Building2, Download, GraduationCap, HeartPulse, Loader2, Plus, ShieldCheck, Trash2, Wallet } from 'lucide-react'
import { type FormEvent, type ReactNode, useEffect, useMemo, useState } from 'react'
import { Modal } from '@/components/common/Modal'
import { EmployeeCtcShortcut } from '@/components/employees/EmployeeCtcModal'
import { adminService, employeeCtcService, employeeService, organizationStructureService } from '@/services/employeeService'
import { useAuthStore } from '@/stores/authStore'
import { useRemote } from '@/hooks/useRemote'
import type { Department, EmployeeCtcInputs, EmployeeEducationEntry, EmployeeExperienceEntry, EmployeeProfileData, EmployeeRecord, EmployeeUpdateInput, EmploymentStatus } from '@/types/employee'
import { toFieldErrors, toUserMessage } from '@/utils/apiError'
import { cn } from '@/utils/cn'
import { STATUS_LABELS, STATUS_OPTIONS } from '@/utils/employee'

interface Props {
  employee?: EmployeeRecord
  departments: Department[]
  departmentsLoading: boolean
  limitedEdit?: boolean
  onClose: () => void
  onSaved: (saved: EmployeeRecord) => void
}

interface FormState {
  first_name: string; last_name: string; email: string; employee_code: string; department_id: string
  designation: string; phone: string; date_of_joining: string; employment_status: EmploymentStatus
  role: 'EMPLOYEE' | 'CONSULTANT' | 'ACCOUNTANT' | 'TEAM_LEAD' | 'MANAGER'; reports_to_user_id: string; team_lead_order: string; password: string
}
type Errors = Partial<Record<keyof FormState, string>>
type P = keyof EmployeeProfileData
type InputKind = 'text' | 'date' | 'number' | 'email' | 'textarea' | 'select' | 'boolean'
interface ProfileField { key: P; label: string; kind?: InputKind; options?: [string, string][]; wide?: boolean; hint?: string }

const CODE_PATTERN = /^[A-Za-z0-9._-]+$/
const PHONE_PATTERN = /^\+?[0-9 ()-]{6,32}$/
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const initial = (e?: EmployeeRecord): FormState => ({
  first_name: e?.first_name ?? '', last_name: e?.last_name ?? '', email: e?.user.email ?? '', employee_code: e?.employee_code ?? '',
  department_id: e?.department_id ?? '', designation: e?.designation ?? '', phone: e?.phone ?? '', date_of_joining: e?.date_of_joining ?? '',
  employment_status: e?.employment_status ?? 'ACTIVE',
  role: e?.user.role === 'MANAGER' ? 'MANAGER' : e?.user.role === 'TEAM_LEAD' ? 'TEAM_LEAD' : e?.user.role === 'ACCOUNTANT' ? 'ACCOUNTANT' : e?.user.role === 'CONSULTANT' ? 'CONSULTANT' : 'EMPLOYEE',
  reports_to_user_id: e?.reports_to_user_id ?? '', team_lead_order: e?.team_lead_order ? String(e.team_lead_order) : '', password: '',
})
function validate(f: FormState, creating: boolean, hierarchy: boolean): Errors {
  const e: Errors = {}
  if (!f.first_name.trim()) e.first_name = 'First name is required.'
  if (f.last_name.trim().length > 100) e.last_name = 'Use 100 characters or fewer.'
  if (creating && (!f.email.trim() || !EMAIL_PATTERN.test(f.email.trim()))) e.email = 'Enter a valid email address.'
  if (!f.employee_code.trim()) e.employee_code = 'Employee code is required.'
  else if (!CODE_PATTERN.test(f.employee_code.trim())) e.employee_code = 'Use letters, numbers, dots, dashes and underscores only.'
  if (f.designation.trim().length > 120) e.designation = 'Use 120 characters or fewer.'
  if (f.phone.trim() && !PHONE_PATTERN.test(f.phone.trim())) e.phone = 'Enter a valid phone number.'
  if (hierarchy && !f.reports_to_user_id) e.reports_to_user_id = 'Choose who this person reports to.'
  if (hierarchy && f.role === 'TEAM_LEAD' && !f.department_id) e.department_id = 'A department is required for a team lead.'
  if (hierarchy && f.role === 'TEAM_LEAD' && !f.team_lead_order) e.team_lead_order = 'Select a team lead order.'
  return e
}
const blankToNull = (v: string) => v.trim() || null
const fieldClass = (invalid = false) => cn('w-full rounded-lg border bg-white px-3 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-ink-muted', invalid ? 'border-red-400 focus:ring-red-200' : 'border-line focus:border-brand-500 focus:ring-brand-100')
function Field({ id, label, error, hint, children, wide = false }: { id: string; label: string; error?: string; hint?: string; children: ReactNode; wide?: boolean }) {
  return <div className={wide ? 'sm:col-span-2 lg:col-span-3' : ''}><label htmlFor={id} className="mb-1.5 block text-sm font-medium text-ink">{label}</label>{children}{error ? <p className="mt-1 text-xs text-red-600">{error}</p> : hint ? <p className="mt-1 text-xs text-ink-faint">{hint}</p> : null}</div>
}

const sections: { title: string; subtitle: string; icon: typeof Building2; fields: ProfileField[] }[] = [
  { title: 'Organization & employment', subtitle: 'Business unit, engagement and current employment details', icon: Building2, fields: [
    { key: 'business_unit', label: 'Business unit', kind: 'select' },
    { key: 'organization_role', label: 'Organization role', kind: 'select' },
    { key: 'business_function', label: 'Function', kind: 'select' },
    { key: 'engagement', label: 'Engagement', kind: 'select', options: [['CONTRACT', 'Contract'], ['FULL_TIME', 'Full time'], ['PART_TIME', 'Part time']] },
    { key: 'level', label: 'Level' }, { key: 'bt_tenure', label: 'BT tenure' }, { key: 'laptop_details', label: 'Laptop details' }, { key: 'work_location', label: 'Work location' },
    { key: 'designation_at_joining', label: 'Designation at joining' }, { key: 'date_of_exit', label: 'Date of exit', kind: 'date' },
  ] },
  { title: 'Probation & confirmation', subtitle: 'Probation completion is calculated from joining date', icon: BriefcaseBusiness, fields: [
    { key: 'probation_period_days', label: 'Probation period (days)', kind: 'number' },
    { key: 'probation_end_date', label: 'Probation end date', kind: 'date', hint: 'Automatically calculated from date of joining and probation days.' },
    { key: 'confirmation_date', label: 'Date of confirmation', kind: 'date' },
    { key: 'confirmation_status', label: 'Confirmation status', kind: 'select', options: [['PENDING', 'Pending'], ['CONFIRMED', 'Confirmed'], ['NOT_REQUIRED', 'Not required']] },
    { key: 'training_period_days', label: 'Training period (days)', kind: 'number' },
  ] },
  { title: 'Experience summary', subtitle: 'Overall and relevant professional experience', icon: BriefcaseBusiness, fields: [
    { key: 'total_experience_years', label: 'Total experience (years)', kind: 'number' }, { key: 'relevant_experience_years', label: 'Relevant experience (years)', kind: 'number' },
    { key: 'referred_by', label: 'Referred by' },
  ] },
  { title: 'Identity & statutory details', subtitle: 'Government identification and statutory enrollment', icon: ShieldCheck, fields: [
    { key: 'driving_license_number', label: 'Driving licence number' }, { key: 'passport_number', label: 'Passport number' },
    { key: 'pf_eligible', label: 'PF eligibility', kind: 'select', options: [['true', 'Eligible'], ['false', 'Not eligible']] },
    { key: 'pf_number', label: 'PF number' }, { key: 'uan_number', label: 'UAN number' }, { key: 'esi_number', label: 'ESI number' },
  ] },
  { title: 'Compensation & bank', subtitle: 'Compensation and payroll account information', icon: Wallet, fields: [
    { key: 'ctc', label: 'CTC', kind: 'number', hint: 'Annual CTC amount.' },
    { key: 'bank_account_name', label: 'Bank account name' }, { key: 'bank_account_number', label: 'Bank account number' }, { key: 'bank_ifsc', label: 'Bank IFSC' },
  ] },
  { title: 'Personal & emergency information', subtitle: 'Personal details and emergency contact', icon: HeartPulse, fields: [
    { key: 'personal_email', label: 'Personal email', kind: 'email' },
    { key: 'actual_date_of_birth', label: 'Actual date of birth', kind: 'date' }, { key: 'certified_date_of_birth', label: 'Certified date of birth', kind: 'date' },
    { key: 'gender', label: 'Gender', kind: 'select', options: [['FEMALE', 'Female'], ['MALE', 'Male'], ['NON_BINARY', 'Non-binary'], ['OTHER', 'Other'], ['PREFER_NOT_TO_SAY', 'Prefer not to say']] },
    { key: 'blood_group', label: 'Blood group', kind: 'select', options: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((x) => [x, x] as [string, string]) },
    { key: 'marital_status', label: 'Marital status', kind: 'select', options: [['SINGLE', 'Single'], ['MARRIED', 'Married'], ['DIVORCED', 'Divorced'], ['WIDOWED', 'Widowed'], ['OTHER', 'Other']] },
    { key: 'fathers_name', label: "Father's name" }, { key: 'fathers_occupation', label: "Father's occupation" },
    { key: 'spouse_name', label: 'Spouse name' }, { key: 'spouse_occupation', label: 'Spouse occupation' },
    { key: 'nationality', label: 'Nationality' }, { key: 'religion', label: 'Religion' }, { key: 'community', label: 'Community' },
    { key: 'emergency_contact', label: 'Emergency contact', kind: 'text' }, { key: 'emergency_contact_relationship', label: 'Emergency contact relationship' },
    { key: 'food_preference', label: 'Food preference', kind: 'select', options: [['VEG', 'Vegetarian'], ['NON_VEG', 'Non-vegetarian']] },
    { key: 'present_address', label: 'Present address', kind: 'textarea', wide: true }, { key: 'permanent_address', label: 'Permanent address', kind: 'textarea', wide: true },
  ] },
]
const emptyProfile = (): EmployeeProfileData => ({})
function ageFrom(date: string) {
  if (!date) return ''
  const dob = new Date(`${date}T00:00:00`); const now = new Date()
  let years = now.getFullYear() - dob.getFullYear()
  if (now.getMonth() < dob.getMonth() || (now.getMonth() === dob.getMonth() && now.getDate() < dob.getDate())) years--
  return years >= 0 ? String(years) : ''
}
function plusDays(date: string, days: number | null | undefined) {
  if (!date || days == null || days < 0) return ''
  const d = new Date(`${date}T00:00:00`); d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function EmployeeFormModal({ employee, departments, departmentsLoading, limitedEdit = false, onClose, onSaved }: Props) {
  const [pendingEmployee, setPendingEmployee] = useState<EmployeeRecord | null>(null)
  const creating = !employee && !pendingEmployee
  const [form, setForm] = useState<FormState>(() => initial(employee))
  const [profile, setProfile] = useState<EmployeeProfileData>(emptyProfile)
  const [draftCtcInputs, setDraftCtcInputs] = useState<EmployeeCtcInputs | null>(null)
  const [aadharFiles, setAadharFiles] = useState<File[]>([])
  const [panFiles, setPanFiles] = useState<File[]>([])
  const [errors, setErrors] = useState<Errors>({})
  const [apiError, setApiError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const currentUser = useAuthStore((s) => s.user)
  const isAccountant = currentUser?.role === 'ACCOUNTANT'
  const canManageCtc = currentUser?.role === 'ADMIN' || currentUser?.role === 'SUPER_ADMIN' || isAccountant
  const admins = useRemote('employee-reporting-admin-options', () => adminService.list(), !limitedEdit && !isAccountant)
  const members = useRemote('employee-reporting-team-options', () => employeeService.list({ page: 1, page_size: 100 }), !limitedEdit)
  const orgRoles = useRemote('employee-organization-role-options', () => organizationStructureService.list('ROLE'), !limitedEdit)
  const businessUnits = useRemote('employee-business-unit-options', () => organizationStructureService.list('BUSINESS_UNIT'), !limitedEdit)
  const orgFunctions = useRemote('employee-business-function-options', () => organizationStructureService.list('FUNCTION'), !limitedEdit)
  const adminProfile = useRemote(`employee-admin-profile-${employee?.id ?? 'new'}`, () => employee ? employeeService.adminProfile(employee.id) : Promise.resolve(null), !!employee && !limitedEdit, { live: false })
  useEffect(() => { if (adminProfile.data?.profile_data) setProfile(adminProfile.data.profile_data) }, [adminProfile.data])
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }))
  const setP = (key: P, value: unknown) => setProfile((p) => ({ ...p, [key]: value } as EmployeeProfileData))
  const locked = (field: keyof FormState) => !creating && limitedEdit && !['designation', 'phone', 'employment_status'].includes(field)
  const teamLeads = (members.data?.items ?? []).filter((c) => c.user.role === 'TEAM_LEAD' && c.id !== employee?.id && c.employment_status === 'ACTIVE')
  const reporters = [...(isAccountant && currentUser ? [{ id: currentUser.id, label: `Accountant: ${currentUser.email}` }] : (admins.data ?? []).filter((a) => a.is_active).map((a) => ({ id: a.id, label: `Admin: ${a.full_name || a.email}` }))), ...(!isAccountant && ['EMPLOYEE', 'CONSULTANT'].includes(form.role) ? teamLeads.map((tl) => ({ id: tl.user_id, label: `TL${tl.team_lead_order ? `-${tl.team_lead_order}` : ''}: ${tl.first_name} ${tl.last_name ?? ''}` })) : [])]
  const occupiedOrders = useMemo(() => new Set((members.data?.items ?? []).filter((c) => c.department_id === form.department_id && c.id !== employee?.id && c.user.role === 'TEAM_LEAD').map((c) => c.team_lead_order).filter((n): n is number => n != null)), [members.data?.items, form.department_id, employee?.id])
  const probationEnd = plusDays(form.date_of_joining, profile.probation_period_days)
  const fillSampleData = () => {
    setForm((current) => ({ ...current, first_name: 'Arjun', last_name: 'Kumar', email: 'arjun.kumar@example.com', employee_code: 'EMP-DEMO-01', department_id: departments[0]?.id ?? current.department_id, designation: 'Software Engineer', phone: '+91 90000 00001', date_of_joining: '2026-04-15', employment_status: 'ACTIVE', role: 'EMPLOYEE', reports_to_user_id: reporters[0]?.id ?? current.reports_to_user_id, password: 'DemoPass123' }))
    setProfile({
      business_unit: 'Billiontag', organization_role: 'Employee', personal_email: 'arjun.personal@example.com', business_function: 'Production', level: 'L2', ctc: 900000, bt_tenure: '1 year',
      aadhar_name: 'Arjun Kumar (Sample)', aadhar_number: '1234 5678 9012', pan_name: 'Arjun Kumar (Sample)', pan_number: 'SAMPLE1234X',
      engagement: 'FULL_TIME', laptop_details: 'Sample laptop — Dell Latitude', work_location: 'Chennai', designation_at_joining: 'Junior Developer',
      probation_period_days: 180, confirmation_date: '2026-10-12', confirmation_status: 'CONFIRMED', training_period_days: 30,
      actual_date_of_birth: '1998-06-15', certified_date_of_birth: '1998-06-15', gender: 'MALE', blood_group: 'O+', marital_status: 'SINGLE', nationality: 'Indian',
      emergency_contact: '+91 90000 00002', emergency_contact_relationship: 'Parent', present_address: '12 Example Street, Chennai', permanent_address: '12 Example Street, Chennai',
      education_ug: "Bachelor's degree — Computer Science", education_pg: "Master's degree — Information Technology",
      fathers_name: 'Ravi Kumar (Sample)', fathers_occupation: 'Example occupation', spouse_name: 'Sample spouse', spouse_occupation: 'Example occupation',
      religion: 'Sample', community: 'Sample', driving_license_number: 'SAMPLE-DL-001', passport_number: 'SAMPLE-PASS-001',
      pf_eligible: true, pf_number: 'SAMPLE-PF-001', uan_number: 'SAMPLE-UAN-001', esi_number: 'SAMPLE-ESI-001',
      bank_account_name: 'Arjun Kumar (Sample)', bank_account_number: '000000000001', bank_ifsc: 'SAMP0000001',
      education_history: [{ school: 'Example University', degree: "Bachelor's degree", field_of_study: 'Computer Science', start_date: '2016-06-01', end_date: '2020-05-31', grade: 'Sample grade', activities: 'Sample education entry — replace before saving.' }, { school: 'Example Institute', degree: "Master's degree", field_of_study: 'Information Technology', start_date: '2020-06-01', end_date: '2022-05-31', grade: 'Sample grade' }],
      experience_history: [{ title: 'Software Engineer', company_name: 'Example Technologies', employment_type: 'FULL_TIME', location: 'Chennai', start_date: '2023-06-01', end_date: '2026-04-14', currently_working: false, description: 'Sample work history. Replace these values before saving.' }],
      total_experience_years: 3, relevant_experience_years: 3, referred_by: 'Sample referral', food_preference: 'VEG', date_of_exit: null,
    })
    const demoPdf = '%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 0/Kids[]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF'
    setAadharFiles([new File([demoPdf], 'sample-aadhaar-document.pdf', { type: 'application/pdf' })])
    setPanFiles([new File([demoPdf], 'sample-pan-document.pdf', { type: 'application/pdf' })])
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault(); if (saving) return
    const found = validate(form, creating, !limitedEdit); setErrors(found); setApiError(null)
    if (Object.keys(found).length) return
    if (!limitedEdit && profile.experience_history?.some((item) => !item.title.trim() || !item.company_name.trim())) {
      setApiError('Each experience entry needs a job title and company name.')
      return
    }
    if (!limitedEdit && profile.education_history?.some((item) => !item.school.trim())) {
      setApiError('Each education entry needs a school or institution name.')
      return
    }
    setSaving(true)
    try {
      let saved: EmployeeRecord
      const profilePayload = { ...profile, probation_end_date: probationEnd || null }
      if (creating) {
        saved = await employeeService.create({
        email: form.email.trim().toLowerCase(), employee_code: form.employee_code.trim(), first_name: form.first_name.trim(), last_name: blankToNull(form.last_name),
        department_id: form.department_id || null, reports_to_user_id: form.reports_to_user_id || null,
        team_lead_order: form.role === 'TEAM_LEAD' ? Number(form.team_lead_order) : null, designation: blankToNull(form.designation), phone: blankToNull(form.phone),
        date_of_joining: form.date_of_joining || null, employment_status: form.employment_status, role: form.role,
        ...(form.password ? { password: form.password } : {}), profile_data: profilePayload,
        })
        setPendingEmployee(saved)
      } else {
        const targetEmployee = employee ?? pendingEmployee!
        const before = initial(targetEmployee); const changes: EmployeeUpdateInput = {}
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
        if (adminProfile.data) changes.profile_data = profilePayload
        saved = await employeeService.update(targetEmployee.id, changes)
      }
      if (draftCtcInputs) await employeeCtcService.save(saved.id, draftCtcInputs)
      await Promise.all(aadharFiles.map((file) => employeeService.uploadDocument(saved.id, 'AADHAR', file)))
      await Promise.all(panFiles.map((file) => employeeService.uploadDocument(saved.id, 'PAN', file)))
      onSaved(saved)
    } catch (error) {
      const fieldErrors = toFieldErrors(error) as Errors
      if (Object.keys(fieldErrors).length) { setErrors(fieldErrors); setApiError('Please fix the highlighted fields.') }
      else setApiError(toUserMessage(error))
      setSaving(false)
    }
  }
  const err = (k: keyof FormState) => !!errors[k]
  const setRole = (role: FormState['role']) => setForm((f) => ({ ...f, role, team_lead_order: role === 'TEAM_LEAD' ? f.team_lead_order : '', reports_to_user_id: role === 'EMPLOYEE' || role === 'CONSULTANT' || role === 'ACCOUNTANT' ? f.reports_to_user_id : (admins.data?.find((a) => a.is_active)?.id ?? f.reports_to_user_id) }))
  const renderProfileField = (field: ProfileField) => {
    if (field.key === 'ctc' && canManageCtc) {
      return <Field key={field.key} id="profile_ctc" label="CTC" hint="Use the employee payroll calculator to add or edit this annual CTC."><EmployeeCtcShortcut employee={employee ?? pendingEmployee ?? undefined} draftInputs={draftCtcInputs} onDraftInputsChange={setDraftCtcInputs} /></Field>
    }
    const id = `profile_${field.key}`; const value = field.key === 'probation_end_date' ? probationEnd : profile[field.key]
    const dynamicOptions = field.key === 'organization_role' ? orgRoles.data?.map((option) => [option.name, option.name] as [string, string]) : field.key === 'business_unit' ? businessUnits.data?.map((option) => [option.name, option.name] as [string, string]) : field.key === 'business_function' ? orgFunctions.data?.map((option) => [option.name, option.name] as [string, string]) : undefined
    const common = { id, className: fieldClass(), value: value == null ? '' : String(value), onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setP(field.key, field.key === 'pf_eligible' ? (e.target.value === '' ? null : e.target.value === 'true') : (e.target.value || null)) }
    let control: ReactNode
    if (field.kind === 'select') control = <select {...common}><option value="">Select…</option>{(dynamicOptions ?? field.options ?? []).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select>
    else if (field.kind === 'textarea') control = <textarea {...common} rows={3} className={cn(fieldClass(), 'resize-y')} />
    else if (field.kind === 'boolean') control = <input type="checkbox" checked={!!value} onChange={(e) => setP(field.key, e.target.checked)} />
    else control = <input {...common} type={field.kind ?? 'text'} min={field.kind === 'number' ? '0' : undefined} step={['ctc', 'total_experience_years', 'relevant_experience_years'].includes(field.key) ? '0.01' : '1'} disabled={field.key === 'probation_end_date'} />
    return <Field key={field.key} id={id} label={field.label} hint={field.hint} wide={field.wide}>{control}</Field>
  }
  const documentRows = adminProfile.data?.documents ?? []
  async function download(documentId: string, filename: string) {
    if (!employee) return
    try { const blob = await employeeService.downloadDocument(employee.id, documentId); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = filename; a.click(); URL.revokeObjectURL(url) }
    catch (error) { setApiError(toUserMessage(error)) }
  }

  return <Modal title={creating ? 'Add employee' : 'Edit employee'} description={creating ? 'Create a complete employee profile and login.' : limitedEdit ? 'As a manager you can change designation, phone and employment status.' : employee?.employee_code ?? pendingEmployee?.employee_code} onClose={onClose} busy={saving} panelClassName="max-w-6xl max-h-[calc(100vh-2rem)] flex flex-col overflow-hidden">
    <form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto bg-slate-50/70 px-5 py-5 sm:px-6">
        {apiError && <div role="alert" className="flex gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"><AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden /><p>{apiError}</p></div>}
        {creating && !limitedEdit && <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-100 bg-blue-50 px-4 py-3"><p className="text-sm text-blue-900">Loads dummy values into every field except date of exit, including sample PDF uploads. Review and replace them before saving.</p><button type="button" onClick={fillSampleData} className="shrink-0 rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-100">Fill all sample data</button></div>}
        <section className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-5"><SectionHead icon={Building2} title="Employee & account" subtitle="Basic identity and access details" /><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field id="first_name" label="First name *" error={errors.first_name}><input id="first_name" value={form.first_name} onChange={(e) => set('first_name', e.target.value)} disabled={locked('first_name')} className={fieldClass(err('first_name'))} autoComplete="off" /></Field>
          <Field id="last_name" label="Last name" error={errors.last_name}><input id="last_name" value={form.last_name} onChange={(e) => set('last_name', e.target.value)} disabled={locked('last_name')} className={fieldClass(err('last_name'))} /></Field>
          <Field id="email" label={creating ? 'Official email *' : 'Official email'} error={errors.email} hint={!creating ? 'Login email cannot be changed here.' : undefined}><input id="email" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} disabled={!creating} className={fieldClass(err('email'))} /></Field>
          <Field id="employee_code" label="Employee code *" error={errors.employee_code}><input id="employee_code" value={form.employee_code} onChange={(e) => set('employee_code', e.target.value)} disabled={locked('employee_code')} className={fieldClass(err('employee_code'))} placeholder="EMP-001" /></Field>
          <Field id="department_id" label="Department" error={errors.department_id}><select id="department_id" value={form.department_id} onChange={(e) => { set('department_id', e.target.value); if (form.role === 'TEAM_LEAD') set('team_lead_order', '') }} disabled={locked('department_id') || departmentsLoading} className={fieldClass(err('department_id'))}><option value="">{departmentsLoading ? 'Loading departments…' : 'No department'}</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
          <Field id="designation" label="Current designation"><input id="designation" value={form.designation} onChange={(e) => set('designation', e.target.value)} className={fieldClass(err('designation'))} placeholder="Software Engineer" /></Field>
          <Field id="phone" label="Contact number"><input id="phone" type="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)} className={fieldClass(err('phone'))} placeholder="+91 98765 43210" /></Field>
          <Field id="date_of_joining" label="Date of joining"><input id="date_of_joining" type="date" value={form.date_of_joining} onChange={(e) => set('date_of_joining', e.target.value)} disabled={locked('date_of_joining')} className={fieldClass()} /></Field>
          <Field id="employment_status" label="Employment status"><select id="employment_status" value={form.employment_status} onChange={(e) => set('employment_status', e.target.value as EmploymentStatus)} className={fieldClass()}>{STATUS_OPTIONS.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}</select></Field>
          {!limitedEdit && <><Field id="role" label="Access role *" hint="Controls Trackora permissions."><select id="role" value={form.role} onChange={(e) => setRole(e.target.value as FormState['role'])} className={fieldClass()}><option value="EMPLOYEE">Employee</option>{!isAccountant && <><option value="CONSULTANT">Consultant</option><option value="ACCOUNTANT">Accountant</option><option value="TEAM_LEAD">Team Lead</option><option value="MANAGER">Manager</option></>}</select></Field>
          {form.role === 'TEAM_LEAD' && <Field id="team_lead_order" label="Team lead order *"><select id="team_lead_order" value={form.team_lead_order} onChange={(e) => set('team_lead_order', e.target.value)} disabled={!form.department_id} className={fieldClass()}><option value="">Select order</option>{[1, 2, 3].filter((n) => !occupiedOrders.has(n)).map((n) => <option key={n} value={n}>TL-{n}</option>)}</select></Field>}
          <Field id="reports_to_user_id" label="Reporting to *" error={errors.reports_to_user_id}><select id="reports_to_user_id" value={form.reports_to_user_id} onChange={(e) => set('reports_to_user_id', e.target.value)} className={fieldClass(err('reports_to_user_id'))}><option value="">Choose a reporting person</option>{reporters.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select></Field></>}
          {creating && !limitedEdit && <Field id="password" label="Initial password" hint="Optional. Leave empty to create the profile without login access."><input id="password" type="password" value={form.password} onChange={(e) => set('password', e.target.value)} maxLength={128} className={fieldClass()} autoComplete="new-password" /></Field>}
        </div></section>
        {!limitedEdit && <ExperienceEducationSection experience={profile.experience_history ?? []} education={profile.education_history ?? []} onExperienceChange={(rows) => setP('experience_history', rows)} onEducationChange={(rows) => setP('education_history', rows)} />}
        {!limitedEdit && sections.map((section) => <section key={section.title} className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-5"><SectionHead icon={section.icon} title={section.title} subtitle={section.subtitle} /><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {section.title === 'Identity & statutory details' && <IdentityDocumentRows profile={profile} setProfile={setP} aadharFiles={aadharFiles} setAadharFiles={setAadharFiles} panFiles={panFiles} setPanFiles={setPanFiles} aadharDocs={documentRows.filter((d) => d.document_type === 'AADHAR')} panDocs={documentRows.filter((d) => d.document_type === 'PAN')} download={download} />}
          {section.fields.map(renderProfileField)}
          {section.title === 'Personal & emergency information' && <Field id="derived_age" label="Age" hint="Calculated from actual date of birth"><input id="derived_age" value={ageFrom(String(profile.actual_date_of_birth ?? ''))} readOnly className={fieldClass() + ' bg-slate-50'} /></Field>}
        </div></section>)}
        {adminProfile.loading && <p className="text-center text-xs text-ink-muted">Loading saved HR profile…</p>}
        {employee && !limitedEdit && adminProfile.error && <div role="alert" className="flex items-center justify-between gap-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800"><span>Saved profile details could not be loaded. {adminProfile.error}</span><button type="button" onClick={adminProfile.reload} className="shrink-0 font-semibold underline">Retry</button></div>}
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-line bg-white px-5 py-4 sm:px-6"><button type="button" onClick={onClose} disabled={saving} className="rounded-lg border border-line bg-white px-4 py-2 text-sm font-medium text-ink hover:bg-slate-50 disabled:opacity-50">Cancel</button><button type="submit" disabled={saving || (!!employee && !limitedEdit && (adminProfile.loading || !adminProfile.data))} className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-70">{saving && <Loader2 size={16} className="animate-spin" aria-hidden />}{creating ? 'Add employee' : 'Save changes'}</button></div>
    </form>
  </Modal>
}

function SectionHead({ icon: Icon, title, subtitle }: { icon: typeof Building2; title: string; subtitle: string }) {
  return <div className="mb-4 flex items-start gap-3 border-b border-slate-100 pb-3"><span className="rounded-lg bg-brand-50 p-2 text-brand-600"><Icon size={18} /></span><div><h3 className="text-sm font-semibold text-ink">{title}</h3><p className="mt-0.5 text-xs text-ink-muted">{subtitle}</p></div></div>
}

function ExperienceEducationSection({ experience, education, onExperienceChange, onEducationChange }: {
  experience: EmployeeExperienceEntry[]
  education: EmployeeEducationEntry[]
  onExperienceChange: (rows: EmployeeExperienceEntry[]) => void
  onEducationChange: (rows: EmployeeEducationEntry[]) => void
}) {
  const updateExperience = (index: number, changes: Partial<EmployeeExperienceEntry>) => onExperienceChange(experience.map((row, i) => i === index ? { ...row, ...changes } : row))
  const updateEducation = (index: number, changes: Partial<EmployeeEducationEntry>) => onEducationChange(education.map((row, i) => i === index ? { ...row, ...changes } : row))
  return <section className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-5">
    <SectionHead icon={BriefcaseBusiness} title="Experience" subtitle="Add roles in reverse chronological order, like a LinkedIn profile." />
    <div className="space-y-3">
      {experience.map((item, index) => <div key={`experience-${index}`} className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
        <div className="mb-3 flex items-center justify-between"><p className="text-sm font-semibold text-ink">Experience {index + 1}</p><button type="button" onClick={() => onExperienceChange(experience.filter((_, i) => i !== index))} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50"><Trash2 size={14} /> Remove</button></div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field id={`experience_title_${index}`} label="Job title *"><input id={`experience_title_${index}`} value={item.title} onChange={(e) => updateExperience(index, { title: e.target.value })} className={fieldClass()} placeholder="e.g. Product Designer" /></Field>
          <Field id={`experience_company_${index}`} label="Company *"><input id={`experience_company_${index}`} value={item.company_name} onChange={(e) => updateExperience(index, { company_name: e.target.value })} className={fieldClass()} /></Field>
          <Field id={`experience_type_${index}`} label="Employment type"><select id={`experience_type_${index}`} value={item.employment_type ?? ''} onChange={(e) => updateExperience(index, { employment_type: (e.target.value || null) as EmployeeExperienceEntry['employment_type'] })} className={fieldClass()}><option value="">Select type</option><option value="FULL_TIME">Full time</option><option value="PART_TIME">Part time</option><option value="CONTRACT">Contract</option><option value="TEMPORARY">Temporary</option><option value="INTERNSHIP">Internship</option><option value="OTHER">Other</option></select></Field>
          <Field id={`experience_location_${index}`} label="Location"><input id={`experience_location_${index}`} value={item.location ?? ''} onChange={(e) => updateExperience(index, { location: e.target.value || null })} className={fieldClass()} placeholder="City, country" /></Field>
          <Field id={`experience_start_${index}`} label="Start date"><input id={`experience_start_${index}`} type="date" value={item.start_date ?? ''} onChange={(e) => updateExperience(index, { start_date: e.target.value || null })} className={fieldClass()} /></Field>
          <Field id={`experience_end_${index}`} label="End date"><input id={`experience_end_${index}`} type="date" value={item.end_date ?? ''} disabled={item.currently_working} onChange={(e) => updateExperience(index, { end_date: e.target.value || null })} className={fieldClass()} /></Field>
          <label className="flex items-center gap-2 self-end pb-3 text-sm text-ink"><input type="checkbox" checked={item.currently_working} onChange={(e) => updateExperience(index, { currently_working: e.target.checked, end_date: e.target.checked ? null : item.end_date })} className="h-4 w-4 rounded border-line text-brand-600 focus:ring-brand-500" /> I currently work here</label>
          <Field id={`experience_description_${index}`} label="Description" wide><textarea id={`experience_description_${index}`} value={item.description ?? ''} onChange={(e) => updateExperience(index, { description: e.target.value || null })} rows={3} maxLength={2000} className={cn(fieldClass(), 'resize-y')} placeholder="Key responsibilities and achievements" /></Field>
        </div>
      </div>)}
      <button type="button" onClick={() => onExperienceChange([...experience, { title: '', company_name: '', currently_working: false }])} className="inline-flex items-center gap-2 rounded-lg border border-brand-200 px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50"><Plus size={16} /> Add experience</button>
    </div>

    <div className="mt-7 border-t border-slate-100 pt-5">
      <SectionHead icon={GraduationCap} title="Education" subtitle="Add each school, college or university as a separate entry." />
      <div className="space-y-3">
        {education.map((item, index) => <div key={`education-${index}`} className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
          <div className="mb-3 flex items-center justify-between"><p className="text-sm font-semibold text-ink">Education {index + 1}</p><button type="button" onClick={() => onEducationChange(education.filter((_, i) => i !== index))} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50"><Trash2 size={14} /> Remove</button></div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field id={`education_school_${index}`} label="School or institution *"><input id={`education_school_${index}`} value={item.school} onChange={(e) => updateEducation(index, { school: e.target.value })} className={fieldClass()} placeholder="College or university" /></Field>
            <Field id={`education_degree_${index}`} label="Degree"><input id={`education_degree_${index}`} value={item.degree ?? ''} onChange={(e) => updateEducation(index, { degree: e.target.value || null })} className={fieldClass()} placeholder="e.g. Bachelor's degree" /></Field>
            <Field id={`education_field_${index}`} label="Field of study"><input id={`education_field_${index}`} value={item.field_of_study ?? ''} onChange={(e) => updateEducation(index, { field_of_study: e.target.value || null })} className={fieldClass()} /></Field>
            <Field id={`education_start_${index}`} label="Start date"><input id={`education_start_${index}`} type="date" value={item.start_date ?? ''} onChange={(e) => updateEducation(index, { start_date: e.target.value || null })} className={fieldClass()} /></Field>
            <Field id={`education_end_${index}`} label="End date"><input id={`education_end_${index}`} type="date" value={item.end_date ?? ''} onChange={(e) => updateEducation(index, { end_date: e.target.value || null })} className={fieldClass()} /></Field>
            <Field id={`education_grade_${index}`} label="Grade"><input id={`education_grade_${index}`} value={item.grade ?? ''} onChange={(e) => updateEducation(index, { grade: e.target.value || null })} className={fieldClass()} /></Field>
            <Field id={`education_activities_${index}`} label="Activities and notes" wide><textarea id={`education_activities_${index}`} value={item.activities ?? ''} onChange={(e) => updateEducation(index, { activities: e.target.value || null })} rows={2} maxLength={1000} className={cn(fieldClass(), 'resize-y')} /></Field>
          </div>
        </div>)}
        <button type="button" onClick={() => onEducationChange([...education, { school: '' }])} className="inline-flex items-center gap-2 rounded-lg border border-brand-200 px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50"><Plus size={16} /> Add education</button>
      </div>
    </div>
  </section>
}

function IdentityDocumentRows({ profile, setProfile, aadharFiles, setAadharFiles, panFiles, setPanFiles, aadharDocs, panDocs, download }: {
  profile: EmployeeProfileData
  setProfile: (key: P, value: unknown) => void
  aadharFiles: File[]
  setAadharFiles: (files: File[]) => void
  panFiles: File[]
  setPanFiles: (files: File[]) => void
  aadharDocs: { id: string; filename: string }[]
  panDocs: { id: string; filename: string }[]
  download: (id: string, filename: string) => void
}) {
  return <div className="space-y-3 sm:col-span-2 lg:col-span-3">
    <IdentityRow title="Aadhaar" nameId="aadhar_name" nameLabel="Name as per Aadhaar" numberId="aadhar_number" numberLabel="Aadhaar number" name={profile.aadhar_name ?? ''} number={profile.aadhar_number ?? ''} onName={(value) => setProfile('aadhar_name', value || null)} onNumber={(value) => setProfile('aadhar_number', value || null)} upload={<DocumentPicker id="aadhar_document" label="Aadhaar upload" files={aadharFiles} setFiles={setAadharFiles} existing={aadharDocs} download={download} />} />
    <IdentityRow title="PAN card" nameId="pan_name" nameLabel="Name as per PAN" numberId="pan_number" numberLabel="PAN number" name={profile.pan_name ?? ''} number={profile.pan_number ?? ''} onName={(value) => setProfile('pan_name', value || null)} onNumber={(value) => setProfile('pan_number', value || null)} upload={<DocumentPicker id="pan_document" label="PAN upload" files={panFiles} setFiles={setPanFiles} existing={panDocs} download={download} />} />
  </div>
}

function IdentityRow({ title, nameId, nameLabel, numberId, numberLabel, name, number, onName, onNumber, upload }: {
  title: string; nameId: string; nameLabel: string; numberId: string; numberLabel: string; name: string; number: string
  onName: (value: string) => void; onNumber: (value: string) => void; upload: ReactNode
}) {
  return <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3"><h4 className="mb-3 text-xs font-semibold uppercase tracking-wide text-ink-muted">{title}</h4><div className="grid gap-3 lg:grid-cols-3"><Field id={nameId} label={nameLabel}><input id={nameId} value={name} onChange={(e) => onName(e.target.value)} className={fieldClass()} /></Field><Field id={numberId} label={numberLabel}><input id={numberId} value={number} onChange={(e) => onNumber(e.target.value)} className={fieldClass()} /></Field>{upload}</div></div>
}

function DocumentPicker({ id, label, files, setFiles, existing, download }: { id: string; label: string; files: File[]; setFiles: (f: File[]) => void; existing: { id: string; filename: string }[]; download: (id: string, filename: string) => void }) {
  return <Field id={id} label={label} hint={existing.length ? `${existing.length} saved file${existing.length === 1 ? '' : 's'}.` : 'Choose one or more PDF, JPG or PNG files.'}><div className="space-y-2"><input id={id} type="file" multiple accept="application/pdf,image/jpeg,image/png" onChange={(e) => setFiles(Array.from(e.target.files ?? []))} className={cn(fieldClass(), 'file:mr-3 file:rounded-md file:border-0 file:bg-brand-50 file:px-2.5 file:py-1.5 file:text-xs file:font-medium file:text-brand-700')} />{files.length > 0 && <p className="text-xs text-ink-muted">Selected: {files.map((f) => f.name).join(', ')}</p>}{existing.map((doc) => <button key={doc.id} type="button" onClick={() => download(doc.id, doc.filename)} className="mr-3 inline-flex items-center gap-1.5 text-xs font-medium text-brand-700 hover:underline"><Download size={14} /> {doc.filename}</button>)}</div></Field>
}
