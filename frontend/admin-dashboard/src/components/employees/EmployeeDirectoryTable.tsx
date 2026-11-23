import { Eye, Pencil, Trash2, UserX } from 'lucide-react'
import { Link } from 'react-router-dom'
import { EmploymentBadge } from '@/components/employees/EmploymentBadge'
import type { EmployeeRecord } from '@/types/employee'
import { formatDate, fullName } from '@/utils/employee'

const HEADERS = ['Employee Code', 'Employee Name', 'Email', 'Department', 'Designation', 'Joining Date', 'Employment Status', 'Actions']

interface Props {
  employees: EmployeeRecord[]
  canEdit: boolean
  canDelete: boolean
  onEdit: (e: EmployeeRecord) => void
  onDeactivate: (e: EmployeeRecord) => void
  onDelete: (e: EmployeeRecord) => void
}

const iconBtn = 'rounded-lg p-1.5 text-ink-muted hover:bg-slate-100 hover:text-ink'

export function EmployeeDirectoryTable({ employees, canEdit, canDelete, onEdit, onDeactivate, onDelete }: Props) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[960px] text-left text-sm">
        <thead className="bg-slate-50 text-xs uppercase tracking-wide text-ink-muted">
          <tr>{HEADERS.map((h) => <th key={h} scope="col" className="whitespace-nowrap px-3 py-3 font-medium">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">
          {employees.map((e) => (
            <tr key={e.id} className="hover:bg-slate-50/60">
              <td className="whitespace-nowrap px-3 py-3.5 font-mono text-xs text-ink-muted">{e.employee_code}</td>
              <td className="whitespace-nowrap px-3 py-3.5 font-medium text-ink">
                <Link to={`/employees/${e.id}`} className="hover:text-brand-700 hover:underline">{fullName(e)}</Link>
              </td>
              <td className="max-w-[170px] truncate px-3 py-3.5 text-ink-muted" title={e.user.email}>{e.user.email}</td>
              <td className="whitespace-nowrap px-3 py-3.5 text-ink-muted">{e.department?.name ?? '—'}</td>
              <td className="max-w-[130px] truncate px-3 py-3.5 text-ink-muted" title={e.designation ?? undefined}>{e.designation ?? '—'}</td>
              <td className="whitespace-nowrap px-3 py-3.5 text-ink-muted">{formatDate(e.date_of_joining)}</td>
              <td className="whitespace-nowrap px-3 py-3.5"><EmploymentBadge status={e.employment_status} /></td>
              <td className="whitespace-nowrap px-1 py-2.5">
                <div className="flex items-center">
                  <Link to={`/employees/${e.id}`} className={iconBtn} aria-label={`View ${fullName(e)}`} title="View profile"><Eye size={16} aria-hidden /></Link>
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

