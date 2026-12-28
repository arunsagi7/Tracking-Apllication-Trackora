import { useMemo, useState, type FormEvent } from 'react'
import { ChevronDown, ChevronRight, Info, Pencil, Plus, RefreshCw, RotateCcw, Save } from 'lucide-react'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { useAuthStore } from '@/stores/authStore'
import { toUserMessage } from '@/utils/apiError'
import type { KpiEmployee, NormalKpiRow, NormalKpiWeek, RecurringKpiTarget } from '@/types/task'

const MANAGER_ROLES = new Set(['SUPER_ADMIN', 'ADMIN', 'MANAGER'])
const controlClass = 'h-10 rounded-lg border border-[#ead9e4] bg-white px-3 text-sm text-[#273247] outline-none focus:border-[#d14e9a] focus:ring-2 focus:ring-[#d14e9a]/10'
const actionClass = 'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[#ead9e4] bg-white px-3 text-xs font-semibold text-[#334155] transition hover:border-[#d14e9a] hover:text-[#c13f8b] disabled:cursor-not-allowed disabled:opacity-50'

function monthInputDefault() {
  const next = new Date()
  next.setDate(1)
  next.setMonth(next.getMonth() + 1)
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`
}

function displayDate(value: string) {
  return new Date(`${value}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

function percent(value: number | null | undefined) {
  return value == null ? '—' : `${Number(value).toFixed(value % 1 ? 1 : 0)}%`
}

function hours(value: number | null | undefined) {
  return `${Number(value ?? 0).toFixed(1)}h`
}

function outcomeClass(outcome: NormalKpiWeek['outcome'] | RecurringKpiTarget['months'][number]['outcome']) {
  if (outcome === 'met') return 'border-emerald-200 bg-emerald-50 text-emerald-700'
  if (outcome === 'missed') return 'border-rose-200 bg-rose-50 text-rose-700'
  if (outcome === 'paused') return 'border-slate-200 bg-slate-100 text-slate-600'
  if (outcome === 'upcoming') return 'border-violet-200 bg-violet-50 text-violet-700'
  if (outcome === 'no_data') return 'border-slate-200 bg-white text-slate-500'
  return 'border-blue-200 bg-blue-50 text-blue-700'
}

function ScoreBadge({ value }: { value: number | null }) {
  return <span className="inline-flex min-w-[58px] justify-center rounded-md border border-[#dce6f4] bg-[#f8fbff] px-2 py-1 text-xs font-bold text-[#0c66e4]">{percent(value)}</span>
}

function Stat({ label, value, detail, color = '#172b4d' }: { label: string; value: string; detail: string; color?: string }) {
  return (
    <div className="min-w-[145px] flex-1 rounded-xl border border-[#e7eaf0] bg-white px-3.5 py-3">
      <p className="text-[10px] font-bold uppercase tracking-wide text-[#8792a2]">{label}</p>
      <p className="mt-1 text-xl font-bold" style={{ color }}>{value}</p>
      <p className="mt-0.5 text-[11px] text-[#7b8797]">{detail}</p>
    </div>
  )
}

function WeekOverride({ employeeId, week, onSaved }: { employeeId: string; week: NormalKpiWeek; onSaved: () => void }) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(String(week.manual_percentage ?? week.calculated_percentage ?? 0))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const save = async () => {
    const percentageValue = Number(value)
    if (!Number.isFinite(percentageValue) || percentageValue < 0 || percentageValue > 100) {
      setError('Enter a percentage from 0 to 100.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await taskService.saveWeeklyKpi({ employee_id: employeeId, week_start: week.week_start, percentage: percentageValue })
      setEditing(false)
      onSaved()
    } catch (cause) {
      setError(toUserMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  const reset = async () => {
    setBusy(true)
    setError('')
    try {
      await taskService.resetWeeklyKpi({ employee_id: employeeId, week_start: week.week_start })
      setEditing(false)
      onSaved()
    } catch (cause) {
      setError(toUserMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  if (!editing) {
    return (
      <div className="flex items-center justify-center gap-1.5">
        <ScoreBadge value={week.percentage} />
        <button type="button" title={week.manual_percentage == null ? 'Override weekly KPI' : 'Edit weekly KPI override'} aria-label={`Override KPI for week of ${week.week_start}`} onClick={() => setEditing(true)} className="rounded p-1 text-[#64748b] hover:bg-slate-100 hover:text-[#c13f8b]"><Pencil size={13} aria-hidden /></button>
      </div>
    )
  }

  return (
    <div className="min-w-[190px]">
      <div className="flex items-center gap-1">
        <input aria-label="Weekly KPI percentage" type="number" min="0" max="100" step="0.1" value={value} onChange={(event) => setValue(event.target.value)} className={`${controlClass} h-8 w-20 px-2`} />
        <button type="button" disabled={busy} onClick={() => void save()} className="rounded p-1.5 text-emerald-700 hover:bg-emerald-50" title="Save override"><Save size={14} aria-hidden /></button>
        {week.manual_percentage != null && <button type="button" disabled={busy} onClick={() => void reset()} className="rounded p-1.5 text-amber-700 hover:bg-amber-50" title="Restore calculated KPI"><RotateCcw size={14} aria-hidden /></button>}
        <button type="button" disabled={busy} onClick={() => setEditing(false)} className="rounded px-1.5 py-1 text-xs text-slate-500 hover:bg-slate-100">Cancel</button>
      </div>
      {error && <p role="alert" className="mt-1 text-[10px] text-rose-600">{error}</p>}
    </div>
  )
}

function WeekTable({ row, weeks, admin, onSaved }: { row: NormalKpiRow; weeks: NormalKpiWeek[]; admin: boolean; onSaved: () => void }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-[#e7eaf0]">
      <table className="w-full min-w-[840px] text-left text-xs">
        <thead className="bg-[#f6f7f9] text-[10px] uppercase tracking-wide text-[#7b8797]">
          <tr><th className="px-3 py-2">Week</th><th className="px-3 py-2">Assigned</th><th className="px-3 py-2">Worked</th><th className="px-3 py-2">Completed</th><th className="px-3 py-2">Rating</th><th className="px-3 py-2">Hours</th><th className="px-3 py-2">Completion</th><th className="px-3 py-2">Quality</th><th className="px-3 py-2">Weekly KPI</th><th className="px-3 py-2">State</th></tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week.week_start} className="border-t border-[#edf0f4]">
              <td className="whitespace-nowrap px-3 py-2 font-semibold">{displayDate(week.week_start)} – {displayDate(week.week_end)}</td>
              <td className="px-3 py-2">{hours(week.assigned_hours)} · {week.assigned_tasks}</td>
              <td className="px-3 py-2">{hours(week.worked_hours)}</td>
              <td className="px-3 py-2">{week.completed_tasks}</td>
              <td className="px-3 py-2">{week.average_rating == null ? '—' : `${week.average_rating.toFixed(1)} / 5`}</td>
              <td className="px-3 py-2">{percent(week.hours_percentage)}</td>
              <td className="px-3 py-2">{percent(week.completion_percentage)}</td>
              <td className="px-3 py-2">{percent(week.quality_percentage)}</td>
              <td className="px-3 py-2">{admin ? <WeekOverride employeeId={row.employee.id} week={week} onSaved={onSaved} /> : <ScoreBadge value={week.percentage} />}</td>
              <td className="px-3 py-2"><span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${outcomeClass(week.outcome)}`}>{week.outcome.replace('_', ' ')}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function NormalKpiView({ rows, admin, onRefresh }: { rows: NormalKpiRow[]; admin: boolean; onRefresh: () => void }) {
  const [openEmployees, setOpenEmployees] = useState<Set<string>>(() => new Set())
  const [openMonths, setOpenMonths] = useState<Set<string>>(() => new Set())
  const toggle = (setValue: (value: Set<string>) => void, current: Set<string>, key: string) => {
    const next = new Set(current)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setValue(next)
  }

  if (!rows.length) return <div className="rounded-xl border border-dashed border-[#d8dee8] bg-white px-5 py-12 text-center text-sm text-[#687588]">No employees or KPI data are available for this year.</div>

  if (!admin) {
    const row = rows[0]
    return (
      <div className="space-y-4">
        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
          <Stat label="Assigned hours" value={hours(row.year_summary.assigned_hours)} detail={`${row.year_summary.assigned_tasks} tasks assigned`} color="#2563eb" />
          <Stat label="Worked hours" value={hours(row.year_summary.worked_hours)} detail={`${row.year_summary.completed_tasks} tasks completed`} color="#7c3aed" />
          <Stat label="Average rating" value={row.year_summary.average_rating == null ? '—' : `${row.year_summary.average_rating.toFixed(1)} / 5`} detail={`${row.year_summary.completed_tasks} completed tasks`} color="#059669" />
          <Stat label="Annual KPI" value={percent(row.year_summary.kpi_percentage)} detail={`${row.year_summary.recommended_hike_percentage}% recommended hike band`} color="#d14e9a" />
        </div>
        <div className="overflow-hidden rounded-xl border border-[#e7eaf0] bg-white">
          <div className="border-b border-[#e7eaf0] px-4 py-3"><h2 className="text-sm font-bold text-[#273247]">Monthly weekly KPI</h2><p className="mt-0.5 text-xs text-[#758195]">Expand a month to review the weekly score and its components.</p></div>
          {row.months.map((month) => {
            const key = `${row.employee.id}:${month.month}`
            const isOpen = openMonths.has(key)
            return <section key={key} className="border-b border-[#edf0f4] last:border-0">
              <button type="button" aria-expanded={isOpen} onClick={() => toggle(setOpenMonths, openMonths, key)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50">
                {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}<span className="min-w-32 font-semibold">{month.month_label}</span><span className="text-xs text-[#758195]">{month.weeks.length} weeks</span><span className="ml-auto text-xs text-[#758195]">Average</span><ScoreBadge value={month.average_percentage} />
              </button>
              {isOpen && <div className="px-3 pb-3"><WeekTable row={row} weeks={month.weeks} admin={false} onSaved={() => undefined} /></div>}
            </section>
          })}
        </div>
      </div>
    )
  }

  return (
    <div className="overflow-hidden rounded-xl border border-[#e7eaf0] bg-white">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1080px] text-left text-xs">
          <thead className="bg-[#f3f4f6] text-[10px] font-bold uppercase tracking-wide text-[#8792a2]"><tr><th className="w-10 px-3 py-3" /><th className="px-3 py-3">Employee tag ID</th><th className="px-3 py-3">Employee</th><th className="px-3 py-3">Department</th><th className="px-3 py-3">Role</th><th className="px-3 py-3">Total assigned hours</th><th className="px-3 py-3">Total worked hours</th><th className="px-3 py-3">Assigned tasks</th><th className="px-3 py-3">Completed tasks</th><th className="px-3 py-3">Annual KPI</th><th className="px-3 py-3">Recommended hike</th></tr></thead>
          <tbody>
            {rows.map((row) => {
              const isOpen = openEmployees.has(row.employee.id)
              return <FragmentEmployee key={row.employee.id} row={row} isOpen={isOpen} onToggle={() => toggle(setOpenEmployees, openEmployees, row.employee.id)} admin={admin} onRefresh={onRefresh} openMonths={openMonths} toggleMonth={(key) => toggle(setOpenMonths, openMonths, key)} />
            })}
          </tbody>
        </table>
      </div>
      {rows.length > 0 && <div className="border-t border-[#e7eaf0] bg-[#fbfcfd] px-4 py-2 text-right text-[11px] text-[#758195]">{rows.length} employee{rows.length === 1 ? '' : 's'} · weeks use Monday–Sunday</div>}
    </div>
  )
}

function FragmentEmployee({ row, isOpen, onToggle, admin, onRefresh, openMonths, toggleMonth }: {
  row: NormalKpiRow; isOpen: boolean; onToggle: () => void; admin: boolean; onRefresh: () => void; openMonths: Set<string>; toggleMonth: (key: string) => void
}) {
  return <>
    <tr className="border-t border-[#edf0f4] hover:bg-[#fcfcfd]">
      <td className="px-3 py-2"><button type="button" aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${row.employee.name}`} aria-expanded={isOpen} onClick={onToggle} className="rounded-full border border-[#e2e8f0] p-1 hover:bg-slate-50">{isOpen ? <ChevronDown size={13} /> : <Plus size={13} />}</button></td>
      <td className="px-3 py-3 font-semibold">{row.employee.employee_code || '—'}</td><td className="px-3 py-3 font-medium">{row.employee.name}</td><td className="px-3 py-3">{row.employee.department || '—'}</td><td className="px-3 py-3">{row.employee.role?.replaceAll('_', ' ') || '—'}</td>
      <td className="px-3 py-3">{hours(row.year_summary.assigned_hours)}</td><td className="px-3 py-3">{hours(row.year_summary.worked_hours)}</td><td className="px-3 py-3">{row.year_summary.assigned_tasks}</td><td className="px-3 py-3">{row.year_summary.completed_tasks}</td><td className="px-3 py-3"><ScoreBadge value={row.year_summary.kpi_percentage} /></td><td className="px-3 py-3">{row.year_summary.recommended_hike_percentage}%</td>
    </tr>
    {isOpen && <tr className="bg-[#fbfcfd]"><td colSpan={11} className="px-4 py-3"><div className="space-y-2">
      {row.months.map((month) => {
        const key = `${row.employee.id}:${month.month}`
        const expanded = openMonths.has(key)
        return <section key={key} className="overflow-hidden rounded-lg border border-[#e4e8ee] bg-white">
          <button type="button" aria-expanded={expanded} onClick={() => toggleMonth(key)} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-slate-50">{expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}<span className="font-semibold">{month.month_label}</span><span className="text-[11px] text-[#758195]">{month.weeks.length} weeks</span><span className="ml-auto text-[11px] text-[#758195]">Average KPI</span><ScoreBadge value={month.average_percentage} /></button>
          {expanded && <div className="p-2"><WeekTable row={row} weeks={month.weeks} admin={admin} onSaved={onRefresh} /></div>}
        </section>
      })}
    </div></td></tr>}
  </>
}

function RecurringKpiView({ targets, employees, admin, onChanged, loading }: { targets: RecurringKpiTarget[]; employees: KpiEmployee[]; admin: boolean; onChanged: () => void; loading: boolean }) {
  const [department, setDepartment] = useState('')
  const [employeeId, setEmployeeId] = useState('')
  const [projectName, setProjectName] = useState('')
  const [metricName, setMetricName] = useState('Approved recurring tasks')
  const [targetMonth, setTargetMonth] = useState(monthInputDefault)
  const [monthlyTarget, setMonthlyTarget] = useState('1')
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [incentives, setIncentives] = useState<Record<string, string>>({})
  const departments = useMemo(() => [...new Set(employees.map((employee) => employee.department).filter(Boolean) as string[])].sort(), [employees])
  const availableEmployees = department ? employees.filter((employee) => employee.department === department) : employees

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await taskService.createRecurringKpiTarget({
        project_name: projectName.trim(), metric_name: metricName.trim(), employee_id: employeeId,
        target_month: `${targetMonth}-01`, monthly_target: Number(monthlyTarget),
      })
      setNotice('Recurring KPI target created.')
      setProjectName('')
      onChanged()
    } catch (cause) {
      setError(toUserMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  const updateTarget = async (target: RecurringKpiTarget, active: boolean) => {
    setBusy(true)
    setError('')
    try {
      await Promise.all(target.target_ids.map((id) => taskService.updateRecurringKpiTarget(id, { is_active: active })))
      onChanged()
    } catch (cause) {
      setError(toUserMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  const updateIncentive = async (month: RecurringKpiTarget['months'][number], reset = false) => {
    const value = Number(incentives[month.target_id] ?? month.incentive_percentage)
    if (!reset && (!Number.isFinite(value) || value < 0 || value > 100)) {
      setError('Incentive must be between 0 and 100%.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await taskService.updateRecurringKpiTarget(month.target_id, reset ? { reset_incentive: true } : { incentive_percentage: value })
      setIncentives((current) => { const next = { ...current }; delete next[month.target_id]; return next })
      onChanged()
    } catch (cause) {
      setError(toUserMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  return <div className="space-y-4">
    {admin && <section className="rounded-xl border border-[#e7eaf0] bg-white p-4">
      <h2 className="text-sm font-bold text-[#273247]">Create recurring KPI target</h2>
      <p className="mt-1 text-xs text-[#758195]">Set an approved recurring task count for one employee and project for an upcoming month.</p>
      <form onSubmit={(event) => void create(event)} className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        <label className="grid gap-1 text-[10px] font-bold uppercase tracking-wide text-[#657286]">Department<select value={department} onChange={(event) => { setDepartment(event.target.value); setEmployeeId('') }} className={controlClass}><option value="">All departments</option>{departments.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
        <label className="grid gap-1 text-[10px] font-bold uppercase tracking-wide text-[#657286]">Project name<input required maxLength={255} value={projectName} onChange={(event) => setProjectName(event.target.value)} placeholder="Select or add a project" className={controlClass} /></label>
        <label className="grid gap-1 text-[10px] font-bold uppercase tracking-wide text-[#657286]">For employee<select required value={employeeId} onChange={(event) => setEmployeeId(event.target.value)} className={controlClass}><option value="">Select employee</option>{availableEmployees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name} {employee.employee_code ? `(${employee.employee_code})` : ''}</option>)}</select></label>
        <label className="grid gap-1 text-[10px] font-bold uppercase tracking-wide text-[#657286]">KPI metric<input required maxLength={150} value={metricName} onChange={(event) => setMetricName(event.target.value)} placeholder="Approved tasks" className={controlClass} /></label>
        <label className="grid gap-1 text-[10px] font-bold uppercase tracking-wide text-[#657286]">Target month<input required type="month" min={monthInputDefault()} value={targetMonth} onChange={(event) => setTargetMonth(event.target.value)} className={controlClass} /></label>
        <label className="grid gap-1 text-[10px] font-bold uppercase tracking-wide text-[#657286]">Monthly target<input required type="number" min="1" step="1" value={monthlyTarget} onChange={(event) => setMonthlyTarget(event.target.value)} className={controlClass} /></label>
        <div className="sm:col-span-2 xl:col-span-6"><button type="submit" disabled={busy || !employeeId || !projectName.trim() || !targetMonth} className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#d14e9a] px-4 text-sm font-semibold text-white shadow-sm hover:bg-[#b93f86] disabled:opacity-50"><Plus size={16} aria-hidden />{busy ? 'Saving…' : 'Create target'}</button></div>
      </form>
    </section>}

    <section className="overflow-hidden rounded-xl border border-[#e7eaf0] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e7eaf0] px-4 py-3"><div><h2 className="text-sm font-bold text-[#273247]">{admin ? 'Monthly progress by project' : 'Your recurring KPI progress'}</h2><p className="mt-0.5 text-xs text-[#758195]">Attainment is approved occurrences divided by the monthly target.</p></div>{loading && <RefreshCw size={15} className="animate-spin text-[#d14e9a]" aria-label="Loading" />}</div>
      {targets.length === 0 ? <div className="px-5 py-12 text-center text-sm text-[#758195]">{admin ? 'No recurring KPI targets have been created yet.' : 'No recurring KPI targets are assigned to you.'}</div> : <div className="divide-y divide-[#edf0f4]">
        {targets.map((target) => {
          const isOpen = expanded.has(target.id)
          return <div key={target.id}>
            <div className="flex flex-wrap items-center gap-3 px-4 py-3">
              <button type="button" aria-expanded={isOpen} onClick={() => setExpanded((current) => { const next = new Set(current); if (next.has(target.id)) next.delete(target.id); else next.add(target.id); return next })} className="rounded-full border border-[#e2e8f0] p-1 hover:bg-slate-50">{isOpen ? <ChevronDown size={14} /> : <Plus size={14} />}</button>
              <div className="min-w-[150px] flex-1"><p className="text-sm font-semibold text-[#273247]">{target.project_name}</p><p className="text-[11px] text-[#758195]">{target.metric_name} · {target.employee.name}{target.employee.department ? ` · ${target.employee.department}` : ''}</p></div>
              <div className="text-center"><p className="text-[10px] font-bold uppercase text-[#8792a2]">Completed / target</p><p className="mt-0.5 text-sm font-bold">{target.completed_count} / {target.target_count}</p></div>
              <div className="text-center"><p className="text-[10px] font-bold uppercase text-[#8792a2]">Attainment</p><p className="mt-0.5 text-sm font-bold text-[#0c66e4]">{percent(target.score_percentage)}</p></div>
              <span className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${target.is_active ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-slate-100 text-slate-600'}`}>{target.status}</span>
              {admin && <button type="button" disabled={busy} onClick={() => void updateTarget(target, !target.is_active)} className={actionClass}>{target.is_active ? 'Pause' : 'Resume'}</button>}
            </div>
            {isOpen && <div className="overflow-x-auto border-t border-[#edf0f4] bg-[#fbfcfd] px-3 py-2"><table className="w-full min-w-[700px] text-left text-xs"><thead className="text-[10px] uppercase tracking-wide text-[#8792a2]"><tr><th className="px-3 py-2">Month</th><th className="px-3 py-2">Completed / Target</th><th className="px-3 py-2">Attainment</th><th className="px-3 py-2">Incentive</th><th className="px-3 py-2">Status</th>{admin && <th className="px-3 py-2">Override</th>}</tr></thead><tbody>{target.months.map((month) => <tr key={month.target_id} className="border-t border-[#e7eaf0]"><td className="px-3 py-2 font-semibold">{month.month_label}</td><td className="px-3 py-2">{month.completed_count} / {month.monthly_target}</td><td className="px-3 py-2">{percent(month.score_percentage)}</td><td className="px-3 py-2">{month.incentive_percentage}% {month.incentive_is_manual && <span className="text-[#758195]">(manual)</span>}</td><td className="px-3 py-2"><span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${outcomeClass(month.outcome)}`}>{month.outcome.replace('_', ' ')}</span></td>{admin && <td className="px-3 py-2"><div className="flex items-center gap-1"><input aria-label={`Incentive override for ${month.month_label}`} type="number" min="0" max="100" step="0.1" value={incentives[month.target_id] ?? String(month.incentive_percentage)} onChange={(event) => setIncentives((current) => ({ ...current, [month.target_id]: event.target.value }))} className={`${controlClass} h-8 w-20 px-2`} /><button type="button" disabled={busy} title="Save incentive override" onClick={() => void updateIncentive(month)} className="rounded p-1.5 text-emerald-700 hover:bg-emerald-50"><Save size={14} /></button>{month.incentive_is_manual && <button type="button" disabled={busy} title="Reset calculated incentive" onClick={() => void updateIncentive(month, true)} className="rounded p-1.5 text-amber-700 hover:bg-amber-50"><RotateCcw size={14} /></button>}</div></td>}</tr>)}</tbody></table></div>}
          </div>
        })}
      </div>}
    </section>
    {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
    {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{notice}</p>}
  </div>
}

export default function KpiPage() {
  const user = useAuthStore((state) => state.user)
  const canManage = Boolean(user && MANAGER_ROLES.has(user.role))
  const [view, setView] = useState<'normal' | 'recurring'>('normal')
  const [year, setYear] = useState(new Date().getFullYear())
  const [employeeFilter, setEmployeeFilter] = useState('')
  const normal = useRemote(`normal-kpi-${year}`, () => taskService.normalKpi({ year }), true, { live: false })
  const recurring = useRemote('recurring-kpi-targets', () => taskService.recurringKpiTargets(), true, { live: false })
  const rows = normal.data?.data ?? []
  const employees = useMemo(() => rows.map((row) => row.employee), [rows])
  const departments = useMemo(() => [...new Set(employees.map((employee) => employee.department).filter(Boolean) as string[])].sort(), [employees])
  const [departmentFilter, setDepartmentFilter] = useState('')
  const filteredRows = useMemo(() => rows.filter((row) => (!employeeFilter || row.employee.id === employeeFilter) && (!departmentFilter || row.employee.department === departmentFilter)), [rows, employeeFilter, departmentFilter])

  const reload = () => { normal.reload(); recurring.reload() }
  const failure = view === 'normal' ? normal.error : recurring.error
  const loading = view === 'normal' ? normal.loading : recurring.loading

  return <div className="mx-auto max-w-[1500px] space-y-4" aria-busy={loading}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#d14e9a]">KPI</p><h1 className="text-xl font-bold text-[#172b4d]">{canManage ? 'Employee KPI' : 'My KPI Progress'}</h1><p className="mt-0.5 text-xs text-[#758195]">Normal work is scored weekly. Recurring work is measured against approved monthly targets.</p></div>
      <button type="button" onClick={reload} disabled={loading} className={actionClass}><RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden />Refresh</button>
    </div>

    <div className="flex border-b border-[#e7eaf0] bg-white px-2">
      <button type="button" onClick={() => setView('normal')} className={`border-b-2 px-5 py-3 text-sm font-semibold ${view === 'normal' ? 'border-[#d14e9a] text-[#d14e9a]' : 'border-transparent text-[#6b7280] hover:text-[#172b4d]'}`}>Normal Task</button>
      <button type="button" onClick={() => setView('recurring')} className={`border-b-2 px-5 py-3 text-sm font-semibold ${view === 'recurring' ? 'border-[#d14e9a] text-[#d14e9a]' : 'border-transparent text-[#6b7280] hover:text-[#172b4d]'}`}>Recurring Task</button>
    </div>

    {view === 'normal' ? <section className="overflow-hidden rounded-xl border border-[#e7eaf0] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e7eaf0] px-4 py-3"><h2 className="text-sm font-bold text-[#273247]">Normal Task Weekly KPI</h2><div className="flex flex-wrap items-center gap-2"><label className="flex items-center gap-1.5 text-xs font-semibold text-[#687588]">Year<select value={year} onChange={(event) => setYear(Number(event.target.value))} className={controlClass}>{(normal.data?.available_years ?? [year, year - 1, year - 2, year - 3]).map((option) => <option key={option} value={option}>{option}</option>)}</select></label>{canManage && <><label className="flex items-center gap-1.5 text-xs font-semibold text-[#687588]">Department<select value={departmentFilter} onChange={(event) => { setDepartmentFilter(event.target.value); setEmployeeFilter('') }} className={controlClass}><option value="">All departments</option>{departments.map((name) => <option key={name} value={name}>{name}</option>)}</select></label><label className="flex items-center gap-1.5 text-xs font-semibold text-[#687588]">Employee<select value={employeeFilter} onChange={(event) => setEmployeeFilter(event.target.value)} className={`${controlClass} min-w-[190px]`}><option value="">All employees</option>{employees.filter((employee) => !departmentFilter || employee.department === departmentFilter).map((employee) => <option key={employee.id} value={employee.id}>{employee.name}{employee.employee_code ? ` (${employee.employee_code})` : ''}</option>)}</select></label></>}</div></div>
      <div className="m-4 flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-3 text-xs leading-relaxed text-[#334155]"><Info size={16} className="mt-0.5 shrink-0 text-sky-600" aria-hidden /><p>Normal, inter-team, and AdOps tasks only. Weekly KPI combines worked hours versus assigned hours (40%), completed tasks (30%), and review quality (30%). Missing components are excluded and remaining weights are scaled. Expand an employee and month for weekly details; managers can override a weekly score.</p></div>
      {failure ? <div role="alert" className="mx-4 mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{failure}</div> : loading && !normal.data ? <div className="px-5 py-12 text-center text-sm text-[#687588]">Loading weekly KPI…</div> : <div className="px-4 pb-4"><NormalKpiView rows={canManage ? filteredRows : rows} admin={canManage} onRefresh={normal.reload} /></div>}
    </section> : <>
      <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs leading-relaxed text-[#334155]"><Info size={15} className="mr-2 inline text-sky-600" aria-hidden />Monthly attainment uses approved recurring occurrences only. Incentive bands: below 80% = 0%, 80–89.9% = 2%, 90–99.9% = 4%, and 100% or more = 5%. Managers can set future monthly targets and override an incentive.</div>
      {failure ? <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{failure}</div> : <RecurringKpiView targets={recurring.data ?? []} employees={employees} admin={canManage} onChanged={recurring.reload} loading={recurring.loading} />}
    </>}
  </div>
}
