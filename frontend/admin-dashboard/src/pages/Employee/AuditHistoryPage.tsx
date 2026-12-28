import { useMemo, useState } from 'react'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { Card } from '@/components/common/Card'
import { Button } from '@/components/common/Button'
import { useAuthStore } from '@/stores/authStore'
import type { TaskActivityAction } from '@/types/task'
import { HrmsStatCard } from '@/components/taskManagement/HrmsStatCard'
import { DateRangeCalendarInput, FilterSelectDropdown } from '@/components/taskManagement/AllocationControls'
import { employeeService } from '@/services/employeeService'
import { RefreshCw, Search, History } from 'lucide-react'

const ACTIONS: TaskActivityAction[] = [
  'CREATED', 'ASSIGNED', 'EDITED', 'STARTED', 'PAUSED', 'RESUMED', 'SUBMITTED', 'APPROVED', 'REJECTED',
  'REWORK_REQUESTED', 'HOLD', 'RELEASED_HOLD', 'CANCELLED', 'ATTACHMENT_ADDED',
  'ATTACHMENT_REMOVED', 'CORRECTION_REQUESTED', 'CORRECTION_DECIDED', 'COMMENT',
  'REQUEST_SENT', 'REQUEST_RESPONDED', 'REQUEST_REWORK_REQUESTED', 'REQUEST_ACCEPTED', 'REQUEST_CLOSED',
  'DEPARTMENT_REQUEST_APPROVED', 'DEPARTMENT_REQUEST_REJECTED',
  'DEPARTMENT_REQUEST_SENT',
]

function label(value: string) {
  return value.toLowerCase().replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
}

function actionTone(action: TaskActivityAction) {
  if (action === 'APPROVED' || action === 'REQUEST_ACCEPTED' || action === 'DEPARTMENT_REQUEST_APPROVED') return 'bg-emerald-50 text-emerald-600'
  if (action === 'REWORK_REQUESTED' || action === 'REQUEST_REWORK_REQUESTED') return 'bg-[#FCE7F3] text-[#D9469B]'
  if (action === 'CANCELLED' || action === 'REJECTED' || action === 'REQUEST_CLOSED' || action === 'DEPARTMENT_REQUEST_REJECTED') return 'bg-rose-50 text-rose-600'
  return 'bg-blue-50 text-blue-600'
}

function auditDate(value: string) {
  const date = new Date(value)
  return `${new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short' }).format(date)}, ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }).format(date)}`
}

export default function AuditHistoryPage({ adminMode = false }: { adminMode?: boolean }) {
  const user = useAuthStore((s) => s.user)
  const [search, setSearch] = useState('')
  const [action, setAction] = useState<TaskActivityAction | ''>('')
  const [employeeId, setEmployeeId] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [page, setPage] = useState(1)
  const employees = useRemote('task-audit-employee-options', async () => {
    const first = await employeeService.list({ page: 1, page_size: 100 })
    const records = [...first.items]
    for (let next = 2; next <= first.pages; next += 1) records.push(...(await employeeService.list({ page: next, page_size: 100 })).items)
    return records.map((employee) => ({ value: employee.user_id, label: `${employee.first_name} ${employee.last_name ?? ''}`.trim() })).sort((a, b) => a.label.localeCompare(b.label))
  }, adminMode)
  const query = { search: search.trim(), action, dateFrom, dateTo, employeeId }
  const history = useRemote(
    `${adminMode ? 'admin' : 'my'}-task-audit-${query.search}-${query.action}-${query.dateFrom}-${query.dateTo}-${query.employeeId}-${page}`,
    () => {
      const filters = {
        page,
        page_size: 25,
        ...(query.search ? { search: query.search } : {}),
        ...(query.action ? { action: query.action } : {}),
        ...(query.dateFrom ? { date_from: query.dateFrom } : {}),
        ...(query.dateTo ? { date_to: query.dateTo } : {}),
      }
      return adminMode
        ? taskService.auditHistoryAdmin({ ...filters, ...(query.employeeId ? { actor_user_id: query.employeeId } : {}) })
        : taskService.auditHistory(filters)
    },
  )
  const rows = history.data?.items ?? []
  const ownActions = rows.filter((row) => row.actor_user_id === user?.id).length
  const employeeOptions = useMemo(() => employees.data ?? [], [employees.data])
  const actionOptions = useMemo(() => ACTIONS.map((item) => ({ value: item, label: label(item) })), [])

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <History size={19} className="text-[#D14E9A]" aria-hidden />
          <div>
            <h1 className="text-lg font-bold text-[#D14E9A]">{adminMode ? 'Audit History' : 'Audit History'}</h1>
            <p className="text-[10px] font-semibold uppercase tracking-wide text-[#6B7280]">Every recorded task action and system event in your scope</p>
          </div>
        </div>
        <button type="button" onClick={history.reload} className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#EAECEF] bg-white px-3.5 text-xs font-semibold text-[#D14E9A] shadow-sm transition-colors hover:border-[#D14E9A] hover:bg-[#FDF2F8]"><RefreshCw size={13} className={history.loading ? 'animate-spin' : ''} />Refresh</button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <HrmsStatCard label="Total Events" value={history.data?.total ?? 0} changeLabel="Across tasks visible in your workspace" />
        <HrmsStatCard label="Your Actions" value={ownActions} changeLabel="Events you personally performed on this page" tone="up" />
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative min-w-[250px] flex-1">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#9CA3AF]" aria-hidden />
          <input value={search} onChange={(event) => { setPage(1); setSearch(event.target.value) }} placeholder="Search by task, actor, or action..." className="h-9 w-full rounded-[10px] border border-[#F3C4DF] bg-white pl-9 pr-3 text-xs text-[#374151] outline-none placeholder:text-[#9CA3AF] focus:border-[#D14E9A] focus:ring-2 focus:ring-[#D14E9A]/10" />
        </div>
        {adminMode && <FilterSelectDropdown value={employeeId} placeholder="Employee" options={employeeOptions} onChange={(value) => { setPage(1); setEmployeeId(value) }} ariaLabel="Filter by employee" widthClassName="w-[185px]" />}
        <DateRangeCalendarInput startDate={dateFrom} endDate={dateTo} onChange={(start, end) => { setPage(1); setDateFrom(start); setDateTo(end) }} />
        <FilterSelectDropdown value={action} placeholder="Action" options={actionOptions} onChange={(value) => { setPage(1); setAction(value as TaskActivityAction | '') }} ariaLabel="Filter by action" widthClassName="w-[165px]" />
        <button type="button" onClick={history.reload} className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#EAECEF] bg-white px-3.5 text-xs font-semibold text-[#D14E9A] shadow-sm hover:border-[#D14E9A] hover:bg-[#FDF2F8]"><RefreshCw size={13} className={history.loading ? 'animate-spin' : ''} />Refresh</button>
        <span className="ml-auto text-[11px] font-medium text-[#9CA3AF]">{history.data?.total ?? 0} events</span>
      </div>

      <Card className="overflow-hidden rounded-[14px] border-[#EAECEF] shadow-[0_2px_10px_rgba(209,78,154,0.04)]">

        {history.loading && !history.data ? <p className="p-8 text-center text-xs text-[#6B7280]">Loading audit history…</p>
          : history.error ? <p role="alert" className="p-8 text-center text-xs text-rose-600">{history.error}</p>
            : <div className="overflow-x-auto">
              <table className="w-full min-w-[1040px] text-left text-xs" style={{ zoom: 0.9 }}>
                <thead className="border-b border-[#F1F5F9] bg-[#F8FAFC] text-[10.5px] font-bold uppercase tracking-wide text-[#64748B]"><tr>
                  <th className="px-3 py-2.5">When</th><th className="px-3 py-2.5">Task ID</th><th className="px-3 py-2.5">Sub Task ID</th><th className="px-3 py-2.5">Actor</th><th className="px-3 py-2.5">Action</th><th className="px-3 py-2.5">Status Change</th><th className="px-3 py-2.5">Details</th>
                </tr></thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {rows.map((row, index) => <tr key={row.id} className={index % 2 ? 'bg-[#F8F9FA]' : 'bg-white'}>
                    <td className="whitespace-nowrap px-3 py-2.5 text-[11px] text-[#64748B]">{auditDate(row.created_at)}</td>
                    <td className="whitespace-nowrap px-3 py-2.5"><span className="inline-flex rounded-md border border-[#60A5FA] bg-[#EFF6FF] px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#0284C7]">{row.task_code}</span></td>
                    <td className="min-w-[210px] px-3 py-2.5"><span className="inline-flex rounded-md border border-[#6EE7B7] bg-[#ECFDF5] px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#059669]">{row.sub_task_code || '—'}</span><p className="mt-1 max-w-[260px] text-xs font-semibold leading-5 text-[#1F2937]" title={row.task_name}>{row.task_name}</p></td>
                    <td className="px-3 py-2.5"><p className="text-xs font-semibold text-[#1F2937]">{row.actor_name || 'System'}</p><p className="text-[10px] text-[#94A3B8]">{row.actor_role ? label(row.actor_role) : 'System'}</p></td>
                    <td className="whitespace-nowrap px-3 py-2.5"><span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${actionTone(row.action)}`}>{label(row.action)}</span></td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-[11px] text-[#6B7280]">{row.from_status || row.to_status ? `${row.from_status ? label(row.from_status) : '—'} → ${row.to_status ? label(row.to_status) : '—'}` : '—'}</td>
                    <td className="max-w-sm px-3 py-2.5 text-[11px] text-[#6B7280]">{row.note || '—'}</td>
                  </tr>)}
                  {rows.length === 0 && <tr><td colSpan={7} className="px-4 py-10 text-center text-xs text-[#9CA3AF]">No task activity matches these filters.</td></tr>}
                </tbody>
              </table>
              <div className="flex items-center justify-end gap-3 border-t border-[#F1F5F9] px-4 py-3 text-xs text-[#6B7280]">
                <span>Page {history.data?.page ?? page} of {history.data?.pages ?? 0}</span>
                <Button variant="secondary" disabled={page <= 1 || history.loading} onClick={() => setPage((current) => current - 1)}>Previous</Button>
                <Button variant="secondary" disabled={page >= (history.data?.pages ?? 0) || history.loading} onClick={() => setPage((current) => current + 1)}>Next</Button>
              </div>
            </div>}
      </Card>
    </div>
  )
}
