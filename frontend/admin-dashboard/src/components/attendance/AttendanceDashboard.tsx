import { AlertCircle, CalendarCheck, ChevronLeft, ChevronRight, Clock, Coffee, RefreshCw, Search, UserCheck, UserMinus, UserX, Users } from 'lucide-react'
import { useEffect, useState } from 'react'
import { AttendanceStatusBadge } from '@/components/attendance/AttendanceStatusBadge'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { StatCard } from '@/components/common/StatCard'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { useDepartments } from '@/hooks/useDepartments'
import { attendanceService } from '@/services/attendanceService'
import { useAuthStore } from '@/stores/authStore'
import type { AttendancePage, AttendanceStatus, AttendanceSummary } from '@/types/attendance'
import { attendancePermissions, ATTENDANCE_LABELS, formatDuration, formatTime, STATUS_FILTERS } from '@/utils/attendance'
import { toUserMessage } from '@/utils/apiError'
import { formatDate } from '@/utils/employee'

const PAGE_SIZE = 10
const AUTO_REFRESH_MS = 60_000
const HEADERS = ['Employee', 'Department', 'Date', 'Status', 'Clock in', 'Clock out', 'Worked', 'Breaks']
const selectClass = 'rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink focus:border-brand-500 focus:outline-none'

/** Organization attendance for ADMIN (everyone) and MANAGER (their department only; the backend decides). */
export function AttendanceDashboard() {
  const user = useAuthStore((s) => s.user)
  const { isManager } = attendancePermissions(user)
  const { departments } = useDepartments(!isManager)

  const [date, setDate] = useState('') // '' = today in the organization's time zone (the server resolves it)
  const [departmentId, setDepartmentId] = useState('')
  const [status, setStatus] = useState<AttendanceStatus | ''>('')
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search.trim())
  const [pageNumber, setPageNumber] = useState(1)
  const [reloadTick, setReloadTick] = useState(0)

  const [summaryResult, setSummaryResult] = useState<{ key: string; data: AttendanceSummary | null; error: string | null } | null>(null)
  const [listResult, setListResult] = useState<{ key: string; data: AttendancePage | null; error: string | null } | null>(null)

  const summaryKey = JSON.stringify([date, departmentId, reloadTick])
  const listKey = JSON.stringify([date, departmentId, status, debouncedSearch, pageNumber, reloadTick])

  useEffect(() => {
    let cancelled = false
    attendanceService
      .summary({ date, department_id: departmentId })
      .then((data) => { if (!cancelled) setSummaryResult({ key: summaryKey, data, error: null }) })
      .catch((e: unknown) => { if (!cancelled) setSummaryResult({ key: summaryKey, data: null, error: toUserMessage(e) }) })
    return () => { cancelled = true }
  }, [date, departmentId, summaryKey])

  useEffect(() => {
    let cancelled = false
    attendanceService
      .list({ page: pageNumber, page_size: PAGE_SIZE, date_from: date, date_to: date, status, department_id: departmentId, search: debouncedSearch })
      .then((data) => {
        if (cancelled) return
        if (data.items.length === 0 && pageNumber > 1 && data.pages > 0) { setPageNumber(data.pages); return }
        setListResult({ key: listKey, data, error: null })
      })
      .catch((e: unknown) => { if (!cancelled) setListResult({ key: listKey, data: null, error: toUserMessage(e) }) })
    return () => { cancelled = true }
  }, [date, departmentId, status, debouncedSearch, pageNumber, listKey])

  useEffect(() => {
    const id = setInterval(() => setReloadTick((t) => t + 1), AUTO_REFRESH_MS)
    return () => clearInterval(id)
  }, [])

  const summary = summaryResult?.data ?? null
  const summaryError = summaryResult && summaryResult.key === summaryKey ? summaryResult.error : null
  const data = listResult?.data ?? null
  const loading = listResult?.key !== listKey
  const error = listResult && listResult.key === listKey ? listResult.error : null
  const items = data?.items ?? []
  const zone = summary?.timezone ?? 'UTC'
  const shownDate = date || summary?.date || ''
  const refresh = () => setReloadTick((t) => t + 1)
  const reset = <T,>(setter: (v: T) => void) => (v: T) => { setter(v); setPageNumber(1) }
  const from = data && data.total > 0 ? (data.page - 1) * data.page_size + 1 : 0
  const to = data ? (data.page - 1) * data.page_size + items.length : 0
  const filtered = !!(status || debouncedSearch || departmentId)

  const hint = (value: string) => (summaryError ? 'Unavailable' : value)
  const num = (v: number | undefined) => (summary ? String(v ?? 0) : '…')

  return (
    <div className="space-y-4" data-testid="org-attendance">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-ink">{isManager ? 'Department attendance' : 'Organization attendance'}</h2>
          <p className="text-sm text-ink-muted">
            {summary ? `${formatDate(shownDate)} · ${zone} time` : 'Loading…'}
            {summary && !summary.is_working_day && ' · Not a working day'}
          </p>
        </div>
        <Button onClick={refresh}><RefreshCw size={16} aria-hidden /> Refresh</Button>
      </div>

      {summaryError && (
        <div role="alert" className="flex items-center gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <AlertCircle size={18} aria-hidden /> Today's counts could not be loaded: {summaryError}
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-6" data-testid="summary-cards">
        <StatCard demo={false} label="Present" value={num(summary?.present)} icon={UserCheck} hint={hint(summary ? `of ${summary.total_employees} employees` : '')} />
        <StatCard demo={false} label="Absent" value={num(summary?.absent)} icon={UserX} hint={hint(summary && !summary.absence_counted ? `Counted after ${summary.cutoff_time.slice(0, 5)}` : 'No record, working day over')} />
        <StatCard demo={false} label="Late" value={num(summary?.late)} icon={Clock} hint={hint('After start + grace')} />
        <StatCard demo={false} label="Working now" value={num(summary?.working_now)} icon={Users} hint={hint('Clocked in right now')} />
        <StatCard demo={false} label="On break" value={num(summary?.on_break)} icon={Coffee} hint={hint('Right now')} />
        <StatCard demo={false} label="Total working hours" value={summary ? formatDuration(summary.total_work_seconds) : '…'} icon={CalendarCheck} hint={hint('Net of breaks')} />
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-medium text-ink-muted">
          Date
          <input type="date" value={shownDate} onChange={(e) => reset(setDate)(e.target.value)} aria-label="Date" className={`${selectClass} mt-1 block`} />
        </label>
        {!isManager && (
          <label className="text-xs font-medium text-ink-muted">
            Department
            <select value={departmentId} onChange={(e) => reset(setDepartmentId)(e.target.value)} aria-label="Department" className={`${selectClass} mt-1 block`}>
              <option value="">All departments</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
        )}
        <label className="text-xs font-medium text-ink-muted">
          Status
          <select value={status} onChange={(e) => reset(setStatus)(e.target.value as AttendanceStatus | '')} aria-label="Status" className={`${selectClass} mt-1 block`}>
            <option value="">All statuses</option>
            {STATUS_FILTERS.map((s) => <option key={s} value={s}>{ATTENDANCE_LABELS[s]}</option>)}
          </select>
        </label>
        <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint" aria-hidden />
          <input value={search} onChange={(e) => reset(setSearch)(e.target.value)} placeholder="Search employee name or ID" aria-label="Search employees" maxLength={100} className="w-full rounded-lg border border-line bg-white py-2 pl-9 pr-3 text-sm placeholder:text-ink-faint focus:border-brand-500 focus:outline-none" />
        </div>
      </div>

      <Card className="overflow-hidden">
        {loading && !data ? (
          <div className="overflow-x-auto" aria-busy="true" aria-label="Loading attendance">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-ink-muted"><tr>{HEADERS.map((h) => <th key={h} scope="col" className="px-4 py-3 font-medium">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-line">
                {Array.from({ length: 5 }, (_, i) => <tr key={i} data-testid="skeleton-row">{HEADERS.map((h) => <td key={h} className="px-4 py-4"><div className="h-3.5 w-full max-w-[110px] animate-pulse rounded bg-slate-100" /></td>)}</tr>)}
              </tbody>
            </table>
          </div>
        ) : error ? (
          <div role="alert" className="flex flex-col items-center px-6 py-14 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-red-50 text-red-500"><AlertCircle size={22} aria-hidden /></div>
            <p className="mt-4 text-sm font-semibold text-ink">Attendance could not be loaded</p>
            <p className="mt-1 max-w-sm text-sm text-ink-muted">{error}</p>
            <Button className="mt-4" onClick={refresh}><RefreshCw size={16} aria-hidden /> Try again</Button>
          </div>
        ) : items.length === 0 ? (
          <EmptyState icon={UserMinus} title={filtered ? 'No attendance matches your filters' : 'No attendance for this day'} description={filtered ? 'Try different filters.' : 'Nobody has clocked in on this day, and absences are only counted after the working day ends.'} />
        ) : (
          <div className={loading ? 'opacity-60 transition-opacity' : undefined}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wide text-ink-muted"><tr>{HEADERS.map((h) => <th key={h} scope="col" className="whitespace-nowrap px-4 py-3 font-medium">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-line" data-testid="attendance-rows">
                  {items.map((r) => (
                    <tr key={r.id ?? `${r.employee_id}-${r.attendance_date}`} className="hover:bg-slate-50/60">
                      <td className="whitespace-nowrap px-4 py-3.5">
                        <p className="font-medium text-ink">{r.employee_name}</p>
                        <p className="font-mono text-xs text-ink-muted">{r.employee_code}</p>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-ink-muted">{r.department_name ?? '—'}</td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-ink-muted">{formatDate(r.attendance_date)}</td>
                      <td className="whitespace-nowrap px-4 py-3.5">
                        <div className="flex items-center gap-2">
                          <AttendanceStatusBadge status={r.status} />
                          {r.live_state && <span className="text-xs font-medium text-emerald-700" data-testid="live-state">{r.live_state === 'ON_BREAK' ? 'On break' : 'Working now'}</span>}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-ink-muted">{formatTime(r.first_clock_in, zone)}</td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-ink-muted">{r.live_state ? '—' : formatTime(r.last_clock_out, zone)}</td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-ink">{r.is_recorded ? formatDuration(r.total_work_seconds + r.live_work_seconds) : '—'}</td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-ink-muted">{r.is_recorded ? formatDuration(r.total_break_seconds) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-col items-center justify-between gap-3 border-t border-line px-5 py-3 text-sm text-ink-muted sm:flex-row">
              <p data-testid="range">Showing {from}–{to} of {data?.total ?? 0}</p>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setPageNumber((p) => Math.max(1, p - 1))} disabled={!data || data.page <= 1 || loading} className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-3 py-1.5 font-medium text-ink hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"><ChevronLeft size={16} aria-hidden /> Previous</button>
                <span>Page {data?.page ?? 1} of {Math.max(data?.pages ?? 1, 1)}</span>
                <button type="button" onClick={() => setPageNumber((p) => p + 1)} disabled={!data || data.page >= data.pages || loading} className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-3 py-1.5 font-medium text-ink hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50">Next <ChevronRight size={16} aria-hidden /></button>
              </div>
            </div>
          </div>
        )}
      </Card>
    </div>
  )
}
