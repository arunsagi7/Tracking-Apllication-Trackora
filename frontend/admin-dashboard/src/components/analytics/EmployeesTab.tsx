import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Search, Table2, TreeDeciduous, Users } from 'lucide-react'
import { useState } from 'react'
import { AppTree } from '@/components/analytics/AppTree'
import { DataState } from '@/components/analytics/DataState'
import { EmployeeDetailModal } from '@/components/analytics/EmployeeDetailModal'
import { ExportButton } from '@/components/analytics/ExportButton'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import type { AnalyticsFilters } from '@/hooks/useAnalyticsFilters'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { useRemote } from '@/hooks/useRemote'
import { analyticsService } from '@/services/analyticsService'
import type { EmployeeSort } from '@/types/analytics'
import { formatDuration, formatStamp } from '@/utils/analytics'

const PAGE_SIZE = 10
const COLUMNS: { label: string; sort: EmployeeSort | null; hint?: string }[] = [
  { label: 'Employee', sort: 'name' },
  { label: 'Employee ID', sort: 'code' },
  { label: 'Department', sort: 'department' },
  { label: 'Attendance', sort: 'attendance', hint: 'Clocked-in time minus breaks' },
  { label: 'Active', sort: 'active', hint: 'Keyboard or mouse in use' },
  { label: 'Idle', sort: 'idle', hint: 'No input past the idle threshold' },
  { label: 'Break', sort: 'break' },
  { label: 'Top application', sort: null },
  { label: 'Last activity', sort: 'last_activity' },
]

export function EmployeesTab({ filters }: { filters: AnalyticsFilters }) {
  const [search, setSearch] = useState('')
  const debounced = useDebouncedValue(search.trim())
  const [sort, setSort] = useState<EmployeeSort>('name')
  const [dir, setDir] = useState<'asc' | 'desc'>('asc')
  const [page, setPage] = useState(1)
  const [openId, setOpenId] = useState<string | null>(null)
  const [view, setView] = useState<'tree' | 'table'>('tree')
  const [pickedId, setPickedId] = useState<string | null>(null)

  const query = { ...filters.params, employee_id: undefined, search: debounced || undefined, sort_by: sort, sort_dir: dir }
  const key = JSON.stringify([query, page])
  const { data, loading, error, reload } = useRemote(`emp:${key}`, () => analyticsService.employees({ ...query, page, page_size: PAGE_SIZE }), !filters.customIncomplete)

  const items = data?.items ?? []
  const zone = data?.timezone ?? 'UTC'
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1
  const from = data && data.total > 0 ? (data.page - 1) * data.page_size + 1 : 0

  const toggleSort = (s: EmployeeSort) => {
    if (s === sort) setDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else { setSort(s); setDir(s === 'name' || s === 'code' || s === 'department' ? 'asc' : 'desc') }
    setPage(1)
  }

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="relative block w-full max-w-xs">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint" aria-hidden />
            <input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1) }} placeholder="Search name or employee ID"
              aria-label="Search employees" className="w-full rounded-lg border border-line bg-white py-2 pl-9 pr-3 text-sm text-ink focus:border-brand-500 focus:outline-none" />
          </label>
          <div className="flex items-center gap-2">
            <div role="group" aria-label="Employee view" className="inline-flex rounded-lg border border-line bg-white p-0.5 text-sm">
              {([['tree', 'Tree', TreeDeciduous], ['table', 'Table', Table2]] as const).map(([v, label, Icon]) => (
                <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${view === v ? 'bg-brand-50 text-brand-700' : 'text-ink-muted hover:text-ink'}`}>
                  <Icon size={15} aria-hidden />{label}
                </button>
              ))}
            </div>
            <ExportButton kind="employees" query={query} disabled={filters.customIncomplete} />
          </div>
        </div>
      </Card>

      <DataState loading={loading} error={error} hasData={data !== null} onRetry={reload} empty={data !== null && data.total === 0}
        emptyIcon={Users} emptyTitle="No employees match" emptyDescription="Try a different search, department or date range.">
        {view === 'tree' && (
          <AppTree items={items} zone={zone} filters={filters} selectedId={pickedId} onSelect={setPickedId} onOpen={setOpenId} />
        )}
        <Card className={view === 'tree' ? 'mt-3' : undefined}>
          {view === 'table' && <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left text-sm">
              <thead className="border-b border-line bg-slate-50 text-xs uppercase tracking-wide text-ink-muted">
                <tr>
                  {COLUMNS.map((c) => (
                    <th key={c.label} scope="col" className="px-4 py-3 font-medium" title={c.hint}
                      aria-sort={c.sort === sort ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                      {c.sort ? (
                        <button type="button" onClick={() => toggleSort(c.sort as EmployeeSort)} className="inline-flex items-center gap-1 uppercase hover:text-ink">
                          {c.label}
                          {c.sort === sort && (dir === 'asc' ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden />)}
                        </button>
                      ) : c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {items.map((r) => (
                  <tr key={r.employee_id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <button type="button" onClick={() => setOpenId(r.employee_id)} className="font-medium text-brand-700 hover:underline">{r.employee_name}</button>
                    </td>
                    <td className="px-4 py-3 text-ink-muted">{r.employee_code}</td>
                    <td className="px-4 py-3 text-ink-muted">{r.department_name ?? '—'}</td>
                    <td className="px-4 py-3 tabular-nums">{formatDuration(r.attendance_seconds)}</td>
                    <td className="px-4 py-3 tabular-nums">{r.has_activity ? formatDuration(r.active_seconds) : '—'}</td>
                    <td className="px-4 py-3 tabular-nums">{r.has_activity ? formatDuration(r.idle_seconds) : '—'}</td>
                    <td className="px-4 py-3 tabular-nums">{formatDuration(r.break_seconds)}</td>
                    <td className="px-4 py-3 text-ink-muted">{r.top_app ?? '—'}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-ink-muted">{formatStamp(r.last_activity_at, zone)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-sm text-ink-muted">
            <span>{data ? `${from}–${from + items.length - (items.length ? 1 : 0)} of ${data.total}` : ''}</span>
            <div className="flex items-center gap-2">
              <Button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page"><ChevronLeft size={16} aria-hidden /></Button>
              <span>Page {page} of {pages}</span>
              <Button disabled={page >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page"><ChevronRight size={16} aria-hidden /></Button>
            </div>
          </div>
        </Card>
        <p className="mt-2 text-xs text-ink-muted">A dash means the desktop app has recorded nothing for that employee in this period. It does not mean zero activity.</p>
      </DataState>

      {openId && <EmployeeDetailModal employeeId={openId} filters={filters} onClose={() => setOpenId(null)} />}
    </div>
  )
}
