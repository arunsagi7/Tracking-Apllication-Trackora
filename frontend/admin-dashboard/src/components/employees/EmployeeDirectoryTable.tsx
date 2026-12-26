import { Eye, Pencil, Trash2, UserX, KeyRound, Check, X } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { EmploymentBadge } from '@/components/employees/EmploymentBadge'
import { employeeService } from '@/services/employeeService'
import { EmployeeCtcShortcut } from '@/components/employees/EmployeeCtcModal'
import type { EmployeeRecord } from '@/types/employee'
import { toUserMessage } from '@/utils/apiError'
import { fullName } from '@/utils/employee'

const HEADERS = ['Member ID', 'Name', 'Email', 'Department', 'Role', 'Reporting To', 'Password', 'Status', 'CTC', 'Actions']

interface Props {
  employees: EmployeeRecord[]
  canEdit: boolean
  canDelete: boolean
  canResetPassword?: boolean
  detailBasePath?: string
  canManageCtc?: boolean
  onEdit: (e: EmployeeRecord) => void
  onDeactivate: (e: EmployeeRecord) => void
  onDelete: (e: EmployeeRecord) => void
}

const iconBtn = 'rounded-lg p-1.5 text-ink-muted hover:bg-slate-100 hover:text-ink'

export function EmployeeDirectoryTable({ employees, canEdit, canDelete, canResetPassword = false, detailBasePath = '/employees', canManageCtc = false, onEdit, onDeactivate, onDelete }: Props) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1060px] text-left text-sm">
        <thead className="bg-slate-50 text-xs uppercase tracking-wide text-ink-muted">
          <tr>{HEADERS.map((h) => <th key={h} scope="col" className="whitespace-nowrap px-3 py-3 font-medium">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">
          {employees.map((e) => (
            <tr key={e.id} className="hover:bg-slate-50/60">
              <td className="whitespace-nowrap px-3 py-3.5 font-mono text-xs text-ink-muted">{e.employee_code}</td>
              <td className="whitespace-nowrap px-3 py-3.5 font-medium text-ink">
                <Link to={`${detailBasePath}/${e.id}`} className="hover:text-brand-700 hover:underline">{fullName(e)}</Link>
              </td>
              <td className="max-w-[170px] truncate px-3 py-3.5 text-ink-muted" title={e.user.email}>{e.user.email}</td>
              <td className="whitespace-nowrap px-3 py-3.5 text-ink-muted">{e.department?.name ?? '—'}</td>
              <td className="whitespace-nowrap px-3 py-3.5 text-ink-muted"><span className="rounded-full bg-[#FDF2F8] px-2 py-1 text-xs font-semibold text-[#B83681]">{e.user.role === 'TEAM_LEAD' ? `TL${e.team_lead_order ? `-${e.team_lead_order}` : ''}` : e.user.role === 'MANAGER' ? 'Manager' : e.user.role === 'CONSULTANT' ? 'Consultant' : 'Employee'}</span></td>
              <td className="whitespace-nowrap px-3 py-3.5 text-ink-muted">{e.reports_to_name ? `${e.reports_to_role === 'TEAM_LEAD' ? `TL${e.reports_to_team_lead_order ? `-${e.reports_to_team_lead_order}` : ''}` : e.reports_to_role === 'MANAGER' ? 'Manager' : 'Admin'}: ${e.reports_to_name}` : '—'}</td>
              <td className="whitespace-nowrap px-3 py-3.5"><PasswordResetCell employee={e} canReset={canResetPassword} /></td>
              <td className="whitespace-nowrap px-3 py-3.5"><EmploymentBadge status={e.employment_status} /></td>
              <td className="whitespace-nowrap px-2 py-2.5">{canManageCtc && e.user.role !== 'CONSULTANT' ? <EmployeeCtcAction employee={e} /> : <span className="text-xs text-ink-faint">—</span>}</td>
              <td className="whitespace-nowrap px-1 py-2.5">
                <div className="flex items-center">
                  <Link to={detailBasePath + '/' + e.id} className={iconBtn} aria-label={`View ${fullName(e)}`} title="View profile"><Eye size={16} aria-hidden /></Link>
                  {canEdit && <button type="button" onClick={() => onEdit(e)} className={iconBtn} aria-label={`Edit ${fullName(e)}`} title="Edit"><Pencil size={16} aria-hidden /></button>}
                  {canEdit && e.employment_status !== 'INACTIVE' && (
                    <button type="button" onClick={() => onDeactivate(e)} className={iconBtn} aria-label={`Deactivate ${fullName(e)}`} title="Mark inactive"><UserX size={16} aria-hidden /></button>
                  )}
                  {canDelete && <button type="button" onClick={() => onDelete(e)} className={`${iconBtn} hover:!text-red-600`} aria-label={`Delete ${fullName(e)}`} title="Delete permanently"><Trash2 size={16} aria-hidden /></button>}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function EmployeeCtcAction({ employee }: { employee: EmployeeRecord }) {
  return <EmployeeCtcShortcut employee={employee} />
}

function PasswordResetCell({ employee, canReset }: { employee: EmployeeRecord; canReset: boolean }) {
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  if (!canReset) return <span className="text-xs text-ink-faint">Protected</span>
  if (saved) return <button type="button" onClick={() => setSaved(false)} className="text-xs font-medium text-emerald-700 hover:underline">Reset complete · Reset again</button>
  if (!open) return <button type="button" onClick={() => { setOpen(true); setSaved(false) }} className="inline-flex items-center gap-1 text-xs font-semibold text-[#B83681] hover:underline"><KeyRound size={13} />Reset</button>
  const submit = async () => {
    setError(null)
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) { setError('Use 8+ characters with a letter and a number.'); return }
    setBusy(true)
    try { await employeeService.setPassword(employee.id, password); setPassword(''); setOpen(false); setSaved(true) }
    catch (err) { setError(toUserMessage(err)) }
    finally { setBusy(false) }
  }
  return <div className="min-w-44 space-y-1.5">
    <div className="flex items-center gap-1"><input aria-label={`New password for ${employee.first_name}`} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="New password" className="w-32 rounded-md border border-line px-2 py-1 text-xs focus:border-[#D14E9A] focus:outline-none" /><button type="button" aria-label="Save new password" onClick={() => void submit()} disabled={busy} className="rounded-md p-1 text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"><Check size={14} /></button><button type="button" aria-label="Cancel password reset" onClick={() => { setOpen(false); setError(null); setPassword('') }} className="rounded-md p-1 text-ink-muted hover:bg-slate-100"><X size={14} /></button></div>
    {error && <p role="alert" className="text-[10px] text-rose-600">{error}</p>}
  </div>
}

export function EmployeeTableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="overflow-x-auto" aria-busy="true" aria-label="Loading employees">
      <table className="w-full min-w-[960px] text-left text-sm">
        <thead className="bg-slate-50 text-xs uppercase tracking-wide text-ink-muted">
          <tr>{HEADERS.map((h) => <th key={h} scope="col" className="whitespace-nowrap px-3 py-3 font-medium">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">
          {Array.from({ length: rows }, (_, i) => (
            <tr key={i} data-testid="skeleton-row">
              {HEADERS.map((h) => <td key={h} className="px-3 py-4"><div className="h-3.5 w-full max-w-[120px] animate-pulse rounded bg-slate-100" /></td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

