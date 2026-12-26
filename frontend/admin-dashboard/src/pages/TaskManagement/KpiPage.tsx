import { useState, type ReactNode } from 'react'
import { AlertCircle, Calculator, CheckCircle2, Download, Info, RefreshCw, Star, UserRound, XCircle, type LucideIcon } from 'lucide-react'
import { AnnualPerformancePanel, BandTag } from '@/components/taskManagement/AnnualPerformancePanel'
import { HrmsSpinner } from '@/components/taskManagement/HrmsSpinner'
import { HrmsStatCard } from '@/components/taskManagement/HrmsStatCard'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { formatDisplayDate } from '@/utils/allocationDates'
import type { PerformanceMonth, PerformanceReport, TargetMetCode } from '@/types/task'

const ROLE_NAMES: Record<string, string> = {
  SUPER_ADMIN: 'Super Admin', ADMIN: 'Admin', MANAGER: 'Manager', TEAM_LEAD: 'Team Lead', EMPLOYEE: 'Employee', CONSULTANT: 'Consultant', ACCOUNTANT: 'Accountant',
}

const TARGET_BADGES: Record<TargetMetCode, { label: string; className: string; icon: LucideIcon }> = {
  fully_met: { label: 'YES (Fully Met)', className: 'border-[#a7f3d0] bg-[#ecfdf5] text-[#059669]', icon: CheckCircle2 },
  partially_met: { label: 'YES (Partially Met)', className: 'border-[#bfdbfe] bg-[#eff6ff] text-[#2563eb]', icon: CheckCircle2 },
  below_average: { label: 'Below Average', className: 'border-[#fde68a] bg-[#fffbeb] text-[#d97706]', icon: AlertCircle },
  not_met: { label: 'NO (Not Met)', className: 'border-[#fecaca] bg-[#fef2f2] text-[#dc2626]', icon: XCircle },
}

const orDash = (value: number | null, suffix: string) => (value === null ? '—' : `${value}${suffix}`)

function csvCell(value: string | number): string {
  const raw = String(value)
  // A leading =, +, - or @ would run as a formula in a spreadsheet.
  const text = /^[=+\-@]/.test(raw) ? `'${raw}` : raw
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function exportCsv(report: PerformanceReport) {
  const header = ['Month', 'Target Hours', 'Work Assigned Hours', 'Completed Hours', 'Working Hours', 'Avg Rating', 'Reworks', 'On-Time %', 'Monthly Target Met?']
  const rows = report.closed_months.map((m) => [
    m.month_name, `${m.target_hours}h`, `${m.assigned_hours}h`, `${m.completed_hours}h`, `${m.working_hours}h`,
    orDash(m.avg_rating, ' / 5.0'), m.rework_count, orDash(m.on_time_pct, '%'), m.target_met_status,
  ])
  const csv = [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\n')
  // The byte order mark makes Excel read the file as UTF-8.
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `Performance_${report.target_employee.name.replace(/\s+/g, '_')}_${report.year}.csv`
  link.click()
  URL.revokeObjectURL(url)
}

function KpiMetric({ label, value, detail, color }: { label: string; value: string; detail: string; color: string }) {
  return (
    <div className="min-w-[145px] flex-1 rounded-[9px] border border-[#EAECEF] bg-white px-3.5 py-3">
      <div className="text-[11px] font-bold uppercase tracking-[0.04em] text-[#6B7280]">{label}</div>
      <div className="mt-1 text-[23px] font-bold" style={{ color }}>{value}</div>
      <div className="mt-0.5 text-[11px] text-[#6B7280]">{detail}</div>
    </div>
  )
}

function Section({ title, subtitle, aside, children }: { title: string; subtitle: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="mb-[18px] rounded-[14px] border border-[#EAECEF] bg-white px-5 py-4 shadow-[0_2px_10px_rgba(209,78,154,0.04)]">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#1F2937]">{title}</h2>
          <p className="mt-0.5 text-xs text-[#6B7280]">{subtitle}</p>
        </div>
        {aside}
      </div>
      {children}
    </section>
  )
}

function MonthRow({ month }: { month: PerformanceMonth }) {
  const badge = TARGET_BADGES[month.target_met_code]
  const rating = month.avg_rating
  const onTime = month.on_time_pct
  return (
    <tr className="border-t border-[#F1F5F9] text-[12.5px] text-[#1F2937]">
      <td className="px-3 py-3 text-[13px] font-bold">{month.month_name}</td>
      <td className="px-3 py-3"><span className="rounded bg-[#f3f4f6] px-2 py-0.5 font-semibold text-[#6B7280]">{month.target_hours}h</span></td>
      <td className="px-3 py-3 font-semibold" title={`${month.assigned_tasks_count} tasks assigned in this month`}>{month.assigned_hours}h</td>
      <td className="px-3 py-3">
        <span className={`text-[13px] font-bold ${month.target_met_code === 'fully_met' ? 'text-[#16a34a]' : ''}`}>{month.effective_hours}h</span>
        {month.working_hours > 0 && month.working_hours !== month.completed_hours && (
          <span className="block text-[10.5px] text-[#6B7280]">Worked: {month.working_hours}h</span>
        )}
      </td>
      <td className="px-3 py-3 font-semibold">
        {rating === null ? '—' : (
          <span className={`inline-flex items-center gap-1 ${rating >= 4.5 ? 'text-[#059669]' : rating >= 3.5 ? 'text-[#2563eb]' : 'text-[#d97706]'}`}>
            <Star size={12} className="fill-[#f59e0b] text-[#f59e0b]" aria-hidden /> {rating} / 5.0
          </span>
        )}
      </td>
      <td className={`px-3 py-3 font-semibold ${month.rework_count > 0 ? 'text-[#ef4444]' : 'text-[#6B7280]'}`}>{month.rework_count}</td>
      <td className={`px-3 py-3 font-bold ${onTime === null ? '' : onTime >= 95 ? 'text-[#059669]' : onTime >= 80 ? 'text-[#2563eb]' : 'text-[#ef4444]'}`}>{orDash(onTime, '%')}</td>
      <td className="px-3 py-3">
        <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 py-0.5 text-[11.5px] font-bold ${badge.className}`}>
          <badge.icon size={13} aria-hidden /> {badge.label}
        </span>
      </td>
    </tr>
  )
}

const controlCls = 'h-9 rounded-lg border border-[#dfe1e6] bg-white px-2.5 text-sm text-[#1F2937] outline-none focus:border-[#D14E9A]'
const buttonCls = 'inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold disabled:opacity-60'

/** HRMS KPI page: admins can open anyone; team leads and employees see their own report. */
export default function KpiPage() {
  const [year, setYear] = useState(() => new Date().getFullYear())
  const [employeeId, setEmployeeId] = useState('')
  const [showAnnual, setShowAnnual] = useState(false)
  const state = useRemote(
    `kpi-${year}-${employeeId}`,
    () => taskService.performanceReport({ year, employee_id: employeeId || undefined }),
    true,
    { live: false },
  )
  const report = state.data

  if (!report) {
    return state.error
      ? (
        <div role="alert" className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          <span>{state.error}</span><button type="button" onClick={state.reload} className="rounded-lg border border-rose-300 bg-white px-3 py-1 text-xs font-semibold">Retry</button>
        </div>
      )
      : <div className="flex h-64 items-center justify-center"><HrmsSpinner tip="Loading performance report..." /></div>
  }

  const { annual_performance: annual, current_month: month, summary, target_employee: person } = report
  const calculateAnnual = () => {
    state.reload()
    setShowAnnual(true)
  }

  return (
    <div className="task-form-typography mx-auto max-w-[1300px]" aria-busy={state.loading}>
      <div className="mb-4 flex flex-wrap items-center justify-end gap-2.5">
        <label className="flex items-center gap-1.5 text-xs font-semibold text-[#6B7280]">
          Year:
          <select value={year} onChange={(e) => setYear(Number(e.target.value))} className={controlCls}>
            {report.available_years.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
        </label>
        {report.employees.length > 0 && (
          <label className="flex items-center gap-1.5 text-xs font-semibold text-[#6B7280]">
            Employee:
            <select value={employeeId || person.id} onChange={(e) => setEmployeeId(e.target.value)} className={`${controlCls} min-w-[200px]`}>
              {report.employees.map((option) => (
                <option key={option.id} value={option.id}>{option.name}{option.employee_code ? ` (${option.employee_code})` : ''}</option>
              ))}
            </select>
          </label>
        )}
        <button type="button" disabled={state.loading} onClick={state.reload} className={`${buttonCls} border border-[#dfe1e6] bg-white text-[#1F2937] hover:border-[#D14E9A]`}>
          <RefreshCw size={13} className={state.loading ? 'animate-spin' : ''} aria-hidden /> Refresh
        </button>
        <button type="button" disabled={state.loading || report.closed_months.length === 0} onClick={() => exportCsv(report)} className={`${buttonCls} bg-[#D14E9A] text-white hover:bg-[#b93f86]`}>
          <Download size={13} aria-hidden /> Export CSV
        </button>
        {report.is_admin && (
          <button type="button" disabled={state.loading} onClick={calculateAnnual} className={`${buttonCls} bg-gradient-to-br from-[#4f46e5] to-[#7c3aed] font-bold text-white shadow-[0_2px_6px_rgba(79,70,229,0.3)]`}>
            <Calculator size={13} aria-hidden /> Calculate Annual Performance
          </button>
        )}
      </div>

      <div className={state.loading ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#EAECEF] bg-white px-4 py-2.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-[34px] w-[34px] items-center justify-center rounded-full bg-[#eff6ff] text-[#2563eb]"><UserRound size={16} aria-hidden /></span>
            <div>
              <span className="text-sm font-bold text-[#1F2937]">{person.name}</span>
              {person.employee_code && <span className="ml-2 rounded bg-[#f3f4f6] px-1.5 py-px text-[11px] font-semibold text-[#6B7280]">{person.employee_code}</span>}
              <p className="text-[11.5px] text-[#6B7280]">{[person.department, person.role && ROLE_NAMES[person.role]].filter(Boolean).join(' • ')}</p>
            </div>
          </div>
          <p className="text-xs text-[#6B7280]">Evaluation Year: <strong className="text-[#1F2937]">{report.year}</strong></p>
        </div>

        <Section title="KPI scorecard" subtitle={`${annual.evaluated_period_label} · ${annual.evaluated_months_count} closed months`} aside={<BandTag annual={annual} />}>
          <div className="flex flex-wrap gap-2.5">
            <KpiMetric label="Overall KPI" value={`${annual.final_score}%`} detail="Capacity 50% + quality 50%" color={annual.band_color} />
            <KpiMetric label="Capacity" value={`${annual.capacity_percentage}%`} detail={`${annual.total_completed_hours}h / ${annual.presented_target_hours}h target`} color="#2563eb" />
            <KpiMetric label="Quality" value={orDash(annual.overall_avg_rating, ' / 5')} detail={`${annual.quality_percentage}% of quality points`} color="#059669" />
            <KpiMetric label="On-time tasks" value={orDash(annual.overall_on_time_pct, '%')} detail="Supporting metric; not in score" color="#7c3aed" />
            <KpiMetric label="Rework rounds" value={String(annual.total_reworks)} detail="Supporting metric; not in score" color="#d97706" />
          </div>
          <p className="mt-3 rounded-[7px] bg-[#f8fafc] px-3 py-2.5 text-[11.5px] leading-relaxed text-[#6B7280]">
            <strong>Calculation:</strong> capacity points = min(completed workload hours ÷ total scheduled target hours, 100%) × 50. The scheduled target uses {summary.daily_target_hours} hours on each configured working day. Quality points = average reviewed task rating ÷ 5 × 50. The two point values are added for the score out of 100. On-time completion and rework are shown for context and do not change this score. This month is shown separately until the month closes.
          </p>
        </Section>

        <Section title={`This month · ${month.month_label}`} subtitle={`Month-to-date through ${formatDisplayDate(month.as_of_date)} · shown separately from the closed-month annual score`}>
          <div className="flex flex-wrap gap-2.5">
            <KpiMetric label="Tasks completed" value={String(month.completed_tasks_count)} detail={`${month.incomplete_tasks_count} still open`} color="#059669" />
            <KpiMetric label="Workload assigned" value={`${month.assigned_hours}h`} detail={`${month.assigned_tasks_count} tasks assigned this month`} color="#2563eb" />
            <KpiMetric label="Completed workload" value={`${month.completed_hours}h`} detail={`${month.target_hours_to_date}h target MTD · ${month.working_days_elapsed} workdays × ${summary.daily_target_hours}h`} color="#7c3aed" />
            <KpiMetric label="Review rating" value={orDash(month.avg_rating, ' / 5')} detail="Reviewed tasks only" color="#059669" />
            <KpiMetric label="Rework rounds" value={String(month.rework_count)} detail="Completed tasks this month" color="#d97706" />
          </div>
        </Section>

        {showAnnual && report.is_admin && (
          <AnnualPerformancePanel annual={annual} employeeName={person.name} loading={state.loading} onRecalculate={calculateAnnual} onHide={() => setShowAnnual(false)} />
        )}

        <div className="mb-[18px] grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <HrmsStatCard label="Average Monthly Target" value={`${summary.target_hours_per_month} hrs`} changeLabel={`${summary.daily_target_hours} hrs per configured working day`} />
          <HrmsStatCard label="Closed Months Evaluated" value={`${summary.total_closed_months} Months`} changeLabel={`Total target: ${summary.total_target_hours} hrs`} />
          <HrmsStatCard
            label="Total Completed Hours" value={`${summary.total_completed_hours} hrs`}
            changeLabel={`${summary.total_target_hours ? Math.round((summary.total_completed_hours / summary.total_target_hours) * 100) : 0}% of target hours`}
            tone={summary.total_target_hours > 0 && summary.total_completed_hours >= summary.total_target_hours ? 'up' : 'neutral'}
          />
          <HrmsStatCard
            label="Target Consistency" value={`${summary.met_target_months} / ${summary.total_closed_months}`}
            changeLabel={`${summary.consistency_percentage}% Consistency Rate`} tone={summary.consistency_percentage >= 80 ? 'up' : 'neutral'}
          />
        </div>

        <div className="mb-[18px] flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#0f172a] px-5 py-3.5 font-mono">
          <div>
            <p className="text-[13px] font-bold tracking-[0.03em] text-[#38bdf8]">12-MONTH CONSISTENCY TRACKER (Target: {summary.daily_target_hours}h per working day):</p>
            <p className="mt-1 text-xs text-[#94a3b8]">Consistency: <strong className="text-[#4ade80]">{summary.consistency_text}</strong></p>
          </div>
          <div className="flex flex-wrap items-center gap-3.5 text-[11.5px] text-[#cbd5e1]">
            {([
              ['Fully Met', summary.fully_met_count, '#4ade80'],
              ['Partially Met', summary.partially_met_count, '#60a5fa'],
              ['Below Average', summary.below_avg_count, '#fbbf24'],
              ['Not Met', summary.not_met_count, '#f87171'],
            ] as const).map(([label, count, color]) => (
              <span key={label} className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full" style={{ background: color }} aria-hidden /> {label}: <strong>{count}</strong>
              </span>
            ))}
          </div>
        </div>

        <div className="rounded-[14px] border border-[#EAECEF] bg-white px-5 py-4 shadow-[0_2px_10px_rgba(209,78,154,0.04)]">
          {report.closed_months.length === 0 ? (
            <div className="px-5 py-8 text-center text-sm text-[#6B7280]">
              <Info size={26} className="mx-auto mb-2" aria-hidden />
              <p>No closed months available for {report.year} yet.</p>
              <p className="mt-1 text-[11.5px]">Performance tracking evaluates only concluded months. The current month will appear once closed.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] text-left">
                <thead>
                  <tr className="bg-[#F8FAFC] text-xs font-semibold text-[#6B7280]">
                    {['Month', 'Monthly Target', 'Work Assigned Hours', 'Working / Completed Hours', 'Avg Rating', 'Reworks', 'On-Time %', 'Monthly Target Met?'].map((title) => (
                      <th key={title} scope="col" className="whitespace-nowrap px-3 py-2.5">{title}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>{report.closed_months.map((row) => <MonthRow key={row.month_num} month={row} />)}</tbody>
              </table>
            </div>
          )}
          <p className="mt-4 flex items-start gap-2 rounded-md border border-[#EAECEF] bg-[#f9fafb] px-3.5 py-2.5 text-[11.5px] text-[#6B7280]">
            <Info size={14} className="mt-0.5 shrink-0 text-[#2563eb]" aria-hidden />
            <span>
              <strong>Closed Month Rule:</strong> In accordance with company appraisal policy, monthly performance hours and target achievements are locked and calculated only after the respective month has completed. The current in-progress month will be updated at month-end.
            </span>
          </p>
        </div>
      </div>
    </div>
  )
}
