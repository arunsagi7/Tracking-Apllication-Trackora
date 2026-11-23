import { CalendarDays } from 'lucide-react'
import { Card } from '@/components/common/Card'
import type { AnalyticsFilters } from '@/hooks/useAnalyticsFilters'
import type { Department } from '@/types/employee'
import { PRESET_LABELS, type Preset } from '@/utils/analytics'

const field = 'rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink focus:border-brand-500 focus:outline-none'

interface Props {
  filters: AnalyticsFilters
  departments?: Department[]
  employees?: { id: string; label: string }[]
  /** Managers are limited to their own department by the server, so they get no department filter. */
  showDepartment: boolean
  showEmployee: boolean
  timezone?: string
}

export function FilterBar({ filters: f, departments = [], employees = [], showDepartment, showEmployee, timezone }: Props) {
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs font-medium text-ink-muted">
          Date range
          <select className={field} value={f.preset} onChange={(e) => f.setPreset(e.target.value as Preset)} aria-label="Date range">
            {(Object.keys(PRESET_LABELS) as Preset[]).map((p) => <option key={p} value={p}>{PRESET_LABELS[p]}</option>)}
          </select>
        </label>
        {f.preset === 'custom' && (
          <>
            <label className="flex flex-col gap-1 text-xs font-medium text-ink-muted">
              From
              <input type="date" className={field} value={f.from} max={f.to || undefined} onChange={(e) => f.setFrom(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-ink-muted">
              To
              <input type="date" className={field} value={f.to} min={f.from || undefined} onChange={(e) => f.setTo(e.target.value)} />
            </label>
          </>
        )}
        {showDepartment && (
          <label className="flex flex-col gap-1 text-xs font-medium text-ink-muted">
            Department
            <select className={field} value={f.departmentId} onChange={(e) => f.setDepartmentId(e.target.value)} aria-label="Department">
              <option value="">All departments</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
        )}
        {showEmployee && (
          <label className="flex flex-col gap-1 text-xs font-medium text-ink-muted">
            Employee
            <select className={`${field} max-w-56`} value={f.employeeId} onChange={(e) => f.setEmployeeId(e.target.value)} aria-label="Employee">
              <option value="">All employees</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}
            </select>
          </label>
        )}
        <p className="ml-auto flex items-center gap-1.5 text-xs text-ink-muted">
          <CalendarDays size={14} aria-hidden />
          {f.preset === 'today' ? 'Today' : 'Selected dates'}{timezone ? ` · ${timezone}` : ''}
        </p>
      </div>
      {f.customIncomplete && (
        <p role="alert" className="mt-2 text-xs text-red-600">Choose a start and end date, with the start on or before the end.</p>
      )}
    </Card>
  )
}
