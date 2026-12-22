import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  RefreshCw,
  TriangleAlert,
} from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { HrmsSpinner } from '@/components/taskManagement/HrmsSpinner'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { useAuthStore } from '@/stores/authStore'
import type { WeeklyAllocationTask } from '@/types/task'
import { formatDisplayDate, localIso, moveDate } from '@/utils/allocationDates'
import { DEFAULT_DAILY_TARGET_HOURS, DEFAULT_WORKING_DAYS, describeWorkingDays, formatDays } from '@/utils/workSchedule'
import { DateCalendarInput, EmployeeScopeDropdown } from './AllocationControls'

const BAR_PALETTE = ['#D14E9A', '#6366F1', '#16A34A']

function hours(value: number) {
  return `${Number(value.toFixed(1))}h`
}

function WeekDatePopover({
  value,
  stepLabel,
  onChange,
  onPrev,
  onNext,
  onToday,
  onRefresh,
  loading,
}: {
  value: string
  stepLabel: 'day' | 'week'
  onChange: (nextIso: string) => void
  onPrev: () => void
  onNext: () => void
  onToday: () => void
  onRefresh: () => void
  loading: boolean
}) {
  return (
    <div className="flex items-center gap-1.5">
      <div className="flex items-center gap-0.5 rounded-[10px] border border-[#EAECEF] bg-[#F8FAFC] p-0.5">
        <button
          type="button"
          aria-label={`Previous ${stepLabel}`}
          onClick={onPrev}
          className="flex h-7 w-7 items-center justify-center rounded-lg text-[#D14E9A] transition-colors hover:bg-white"
        >
          <ChevronLeft size={15} />
        </button>
        <DateCalendarInput value={value} onChange={onChange} ariaLabel="Choose a date in the week" />
        <button
          type="button"
          aria-label={`Next ${stepLabel}`}
          onClick={onNext}
          className="flex h-7 w-7 items-center justify-center rounded-lg text-[#4B5563] transition-colors hover:bg-white hover:text-[#D14E9A]"
        >
          <ChevronRight size={15} />
        </button>
      </div>

      <button
        type="button"
        onClick={onToday}
        className="h-8 rounded-[10px] border border-[#F3C4DF] bg-white px-3 text-xs font-semibold text-[#1F2937] transition-colors hover:border-[#D14E9A] hover:text-[#D14E9A]"
      >
        Today
      </button>

      <button
        type="button"
        aria-label="Refresh weekly allocation"
        onClick={onRefresh}
        className="flex h-8 w-8 items-center justify-center rounded-[10px] border border-[#F3C4DF] bg-white text-[#1F2937] transition-colors hover:border-[#D14E9A] hover:text-[#D14E9A]"
      >
        <RefreshCw size={14} className={loading ? 'animate-spin text-[#D14E9A]' : ''} />
      </button>
    </div>
  )
}

interface ChartBarRow {
  chartKey: string
  label: string
  tooltipTitle: string
  date: string
  is_working_day: boolean
  assigned: number
  assigned_hours: number
  target_hours: number
  task_count: number
  tasks: WeeklyAllocationTask[]
  color: string
  barLabel: string
}

export function WeeklyTaskAllocationChart() {
  const role = useAuthStore((state) => state.user?.role)
  const canSelectEmployee = role !== 'EMPLOYEE' && role !== 'CONSULTANT'
  const [viewMode, setViewMode] = useState<'daily' | 'weekly'>(() => (canSelectEmployee ? 'daily' : 'weekly'))
  const [weekDate, setWeekDate] = useState(() => localIso(new Date()))
  const [employeeId, setEmployeeId] = useState('')
  const state = useRemote(`weekly-task-allocation-${weekDate}-${employeeId}`, () =>
    taskService.weeklyAllocation({ week_date: weekDate, employee_id: employeeId || undefined }),
  )
  const report = state.data
  const dailyTarget = report?.daily_target_hours ?? DEFAULT_DAILY_TARGET_HOURS
  const workingDays = report?.working_day_indices ?? DEFAULT_WORKING_DAYS
  const scheduleLabel = describeWorkingDays(workingDays)

  const allScopeLabel = role === 'TEAM_LEAD'
    ? 'My Team'
    : role === 'MANAGER'
      ? 'My Department'
      : 'All Employees'

  const chartRows = useMemo<ChartBarRow[]>(() => {
    if (!report) return []

    if (viewMode === 'daily') {
      return report.employee_days
        .filter((day) => day.date === weekDate)
        .map((day, index) => {
          const assigned = Number(day.assigned_hours.toFixed(2))
          const target = day.is_working_day ? dailyTarget : 0
          return {
            chartKey: `${day.employee_id}-${day.date}`,
            label: day.employee_name,
            tooltipTitle: `${day.employee_name} · ${day.full_day_name}, ${formatDisplayDate(day.date)}`,
            date: day.date,
            is_working_day: day.is_working_day,
            assigned,
            assigned_hours: assigned,
            target_hours: target,
            task_count: day.task_count,
            tasks: day.tasks,
            color: !day.is_working_day
              ? '#A1A1AA'
              : assigned > target
                ? '#EF4444'
                : BAR_PALETTE[index % BAR_PALETTE.length],
            barLabel: day.is_working_day ? `${assigned}/${dailyTarget}h` : 'Off',
          }
        })
    }

    if (report.is_aggregate) {
      return report.days.map((day, index) => {
        const assigned = Number(day.average_assigned_hours.toFixed(2))
        const target = day.is_working_day ? dailyTarget : 0
        return {
          chartKey: `team-${day.date}`,
          label: day.day_name,
          tooltipTitle: `Team Avg (${report.active_employee_count} staff) · ${day.full_day_name}, ${formatDisplayDate(day.date)}`,
          date: day.date,
          is_working_day: day.is_working_day,
          assigned,
          assigned_hours: assigned,
          target_hours: target,
          task_count: day.task_count,
          tasks: day.tasks,
          color: !day.is_working_day
            ? '#A1A1AA'
            : assigned > target
              ? '#EF4444'
              : BAR_PALETTE[index % BAR_PALETTE.length],
          barLabel: day.is_working_day ? `${assigned}/${dailyTarget}h` : 'Off',
        }
      })
    }

    return report.employee_days.map((day, index) => {
      const assigned = Number(day.assigned_hours.toFixed(2))
      const target = day.is_working_day ? dailyTarget : 0
      return {
        chartKey: `${day.employee_id}-${day.date}`,
        label: day.day_name,
        tooltipTitle: `${day.employee_name} · ${day.full_day_name}, ${formatDisplayDate(day.date)}`,
        date: day.date,
        is_working_day: day.is_working_day,
        assigned,
        assigned_hours: assigned,
        target_hours: target,
        task_count: day.task_count,
        tasks: day.tasks,
        color: !day.is_working_day
          ? '#A1A1AA'
          : assigned > target
            ? '#EF4444'
            : BAR_PALETTE[index % BAR_PALETTE.length],
        barLabel: day.is_working_day ? `${assigned}/${dailyTarget}h` : 'Off',
      }
    })
  }, [report, viewMode, weekDate, dailyTarget])

  const selectedDayInfo = report?.days.find((d) => d.date === weekDate)
  const dayTotalAssigned = selectedDayInfo?.assigned_hours ?? 0
  const dayAvgAssigned = selectedDayInfo?.average_assigned_hours ?? 0
  const dayDisplayAssigned = report?.is_aggregate ? dayAvgAssigned : dayTotalAssigned
  const dayTarget = selectedDayInfo?.is_working_day === false ? 0 : dailyTarget
  const dayCapacityPct = dayTarget > 0 ? Math.round((dayDisplayAssigned / dayTarget) * 1000) / 10 : 0
  const overCapacityCount = viewMode === 'daily'
    ? chartRows.filter((row) => row.is_working_day && row.assigned_hours > row.target_hours).length
    : report?.is_aggregate
      ? report.days.filter((day) => day.is_working_day && day.average_assigned_hours > dailyTarget).length
      : chartRows.filter((row) => row.is_working_day && row.assigned_hours > row.target_hours).length

  const monthAssigned = report?.is_aggregate
    ? report.month_assigned_hours / Math.max(report.active_employee_count, 1)
    : report?.month_assigned_hours ?? 0
  const monthCapacity = report?.is_aggregate
    ? report.month_capacity_hours / Math.max(report.active_employee_count, 1)
    : report?.month_capacity_hours ?? 0
  const targetCapacity = report
    ? (report.is_aggregate ? report.total_week_capacity_hours : report.total_week_capacity_hours / Math.max(report.active_employee_count, 1))
    : 0
  const weeklyAssigned = report?.is_aggregate
    ? report.average_week_assigned_hours
    : report?.total_week_assigned_hours ?? 0
  const weeklyCapacity = report?.is_aggregate
    ? targetCapacity / Math.max(report.active_employee_count, 1)
    : targetCapacity

  const isDaily = viewMode === 'daily'
  const showDailyRefLine = chartRows.some((row) => row.is_working_day)

  return (
    <section className="rounded-[14px] border border-[#EAECEF] bg-white p-5 shadow-[0_2px_10px_rgba(209,78,154,0.04)]">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#D14E9A]/10 text-[#D14E9A]"><CalendarDays size={16} /></span>
            <h2 className="text-sm font-bold text-[#1F2937]">
              {isDaily ? 'Daily Task Allocation Chart' : 'Weekly Task Allocation Chart'}
            </h2>
            <span className="rounded-md bg-cyan-50 px-2 py-1 text-[10px] font-semibold text-cyan-700">
              {isDaily ? `${dailyTarget}h/day · ${scheduleLabel}` : `${workingDays.length} Workdays · ${dailyTarget}h/day · ${scheduleLabel}`}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-[#6B7280]">
            Assigned task hours by due date compared with {dailyTarget}h daily production capacity · Viewing: <strong>{report?.actor_name ?? 'Team'}</strong>
            {report?.is_aggregate ? ` (${report.active_employee_count} active team members)` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Allocation chart view"
            className="flex items-center rounded-[10px] border border-[#EAECEF] bg-[#F8FAFC] p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={isDaily}
              onClick={() => setViewMode('daily')}
              className={`h-7 rounded-lg px-2.5 text-xs font-semibold transition-all ${
                isDaily ? 'bg-[#D14E9A] text-white shadow-sm' : 'text-[#6B7280] hover:text-[#1F2937]'
              }`}
            >
              Daily
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={!isDaily}
              onClick={() => setViewMode('weekly')}
              className={`h-7 rounded-lg px-2.5 text-xs font-semibold transition-all ${
                !isDaily ? 'bg-[#D14E9A] text-white shadow-sm' : 'text-[#6B7280] hover:text-[#1F2937]'
              }`}
            >
              Weekly
            </button>
          </div>
          {report && canSelectEmployee && (
            <EmployeeScopeDropdown
              value={employeeId}
              allLabel={allScopeLabel}
              employees={report.employees}
              onChange={setEmployeeId}
            />
          )}
          <WeekDatePopover
            value={weekDate}
            stepLabel={isDaily ? 'day' : 'week'}
            onChange={setWeekDate}
            onPrev={() => setWeekDate((date) => moveDate(date, isDaily ? -1 : -7))}
            onNext={() => setWeekDate((date) => moveDate(date, isDaily ? 1 : 7))}
            onToday={() => setWeekDate(localIso(new Date()))}
            onRefresh={() => void state.reload()}
            loading={state.loading}
          />
        </div>
      </div>

      {state.error && <p role="alert" className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{state.error}</p>}
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        {isDaily ? (
          <>
            <Metric
              icon={<Clock3 size={14} />}
              label={report?.is_aggregate ? 'Day Assigned (Avg / Person)' : 'Day Assigned Hours'}
              value={report ? `${hours(dayDisplayAssigned)} / ${hours(dayTarget)}` : '—'}
              detail={selectedDayInfo?.is_working_day === false
                ? `${selectedDayInfo.full_day_name} · Day off`
                : report?.is_aggregate
                  ? `Team total: ${hours(dayTotalAssigned)} · ${formatDisplayDate(weekDate)}`
                  : formatDisplayDate(weekDate)}
              tone="pink"
            />
            <Metric
              icon={<CalendarDays size={14} />}
              label={`Month Assigned · ${report?.month_name ?? ''}`}
              value={report ? `${hours(monthAssigned)} / ${hours(monthCapacity)}` : '—'}
              detail={report?.is_aggregate
                ? `Team total: ${hours(report.month_assigned_hours)} · ${report.month_capacity_percentage}% capacity`
                : `${report?.month_capacity_percentage ?? 0}% capacity · ${report?.month_working_days ?? 0} workdays @ ${dailyTarget}h`}
              tone="blue"
            />
            <Metric
              icon={<Clock3 size={14} />}
              label="Daily Capacity Used"
              value={report ? (selectedDayInfo?.is_working_day === false ? 'Holiday' : `${dayCapacityPct}%`) : '—'}
              detail={selectedDayInfo?.is_working_day === false ? `${selectedDayInfo.full_day_name} is a day off` : `${formatDisplayDate(weekDate)} · ${dailyTarget}h target`}
              tone="green"
            />
            <Metric
              icon={<TriangleAlert size={14} />}
              label="Over-Capacity"
              value={state.loading && !report ? '—' : overCapacityCount}
              detail={`Assigned hours exceed ${dailyTarget}h/day`}
              tone="amber"
            />
            <Metric
              icon={<CalendarDays size={14} />}
              label="Work Policy & Schedule"
              value={`${formatDays(workingDays)} (${workingDays.length} Days)`}
              detail={`${dailyTarget}h/day · company work schedule`}
              tone="violet"
            />
          </>
        ) : (
          <>
            <Metric
              icon={<Clock3 size={14} />}
              label={report?.is_aggregate ? 'Week Assigned (Avg / Person)' : 'Week Assigned Hours'}
              value={report ? `${hours(weeklyAssigned)} / ${hours(weeklyCapacity)}` : '—'}
              detail={report?.is_aggregate ? `Team total: ${hours(report.total_week_assigned_hours)}` : report?.week_label ?? 'Loading week'}
              tone="pink"
            />
            <Metric
              icon={<CalendarDays size={14} />}
              label={`Month Assigned · ${report?.month_name ?? ''}`}
              value={report ? `${hours(monthAssigned)} / ${hours(monthCapacity)}` : '—'}
              detail={report?.is_aggregate
                ? `Team total: ${hours(report.month_assigned_hours)} · ${report.month_capacity_percentage}% capacity`
                : `${report?.month_capacity_percentage ?? 0}% capacity · ${report?.month_working_days ?? 0} workdays @ ${dailyTarget}h`}
              tone="blue"
            />
            <Metric
              icon={<Clock3 size={14} />}
              label="Weekly Capacity Used"
              value={report ? `${report.week_capacity_percentage}%` : '—'}
              detail={report?.week_label ?? 'Loading week'}
              tone="green"
            />
            <Metric
              icon={<TriangleAlert size={14} />}
              label="Over-Capacity Days"
              value={state.loading && !report ? '—' : overCapacityCount}
              detail={`Assigned hours exceed ${dailyTarget}h daily capacity`}
              tone="amber"
            />
            <Metric
              icon={<CalendarDays size={14} />}
              label="Days Meeting Target"
              value={report ? `${report.days_meeting_target} / ${report.total_working_days}` : '—'}
              detail={`${formatDays(workingDays)}, at least ${dailyTarget}h/day`}
              tone="violet"
            />
          </>
        )}
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-bold text-[#1F2937]">
            {isDaily
              ? `${formatDisplayDate(weekDate)}${selectedDayInfo ? ` (${selectedDayInfo.full_day_name})` : ''}`
              : report?.week_label ?? 'Weekly allocation'}
          </h3>
          <p className="text-[10px] text-[#6B7280]">
            {isDaily
              ? `Daily assigned task hours per employee out of ${dailyTarget}h production capacity`
              : `Daily assigned hours vs ${dailyTarget}h capacity · ${scheduleLabel}`}
          </p>
        </div>
        <div className="flex items-center gap-3 text-[10px] text-[#6B7280]">
          <span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-[#D14E9A]" /> Assigned hours</span>
          <span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-[#EF4444]" /> Over capacity</span>
          <span className="flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-[#A1A1AA]" /> Day off</span>
          <span className="flex items-center gap-1"><i className="h-0.5 w-4 bg-[#0284C7]" /> Daily target ({dailyTarget}h)</span>
        </div>
      </div>
      {state.loading ? (
        <div className="flex h-56 items-center justify-center">
          <HrmsSpinner tip="Loading task allocation..." />
        </div>
      ) : chartRows.length === 0 ? (
        <div className="flex h-56 items-center justify-center rounded-xl border border-dashed border-[#EAECEF] text-xs text-[#6B7280]">
          No employees or task allocations found for this scope.
        </div>
      ) : (
        <div className="w-full" style={{ height: Math.max(190, chartRows.length * 36) }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartRows} layout="vertical" margin={{ top: 8, right: 70, left: 12, bottom: 8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" horizontal={false} />
              <XAxis
                type="number"
                tick={{ fontSize: 11, fill: '#6B7280' }}
                domain={[0, (max: number) => Math.max(dailyTarget, Math.ceil(max))]}
                tickFormatter={(value) => `${value}h`}
              />
              <YAxis
                type="category"
                dataKey="label"
                tick={{ fontSize: 11, fill: '#64748B' }}
                width={isDaily ? 140 : 75}
              />
              <Tooltip
                content={({ active, payload }) => {
                  const row = payload?.[0]?.payload as ChartBarRow | undefined
                  if (!active || !row) return null
                  return (
                    <div className="max-w-[300px] rounded-lg border border-[#F3E8EE] bg-white p-3 text-xs shadow-lg">
                      <strong>{row.tooltipTitle}</strong>
                      <p className="my-1 font-semibold text-[#D14E9A]">
                        {row.is_working_day
                          ? `${row.assigned_hours} / ${row.target_hours} hours · ${row.task_count} task${row.task_count === 1 ? '' : 's'}`
                          : 'Day off'}
                      </p>
                      {row.tasks.length ? (
                        row.tasks.slice(0, 8).map((task) => (
                          <p key={task.assignment_id ?? task.id} className="border-t border-slate-100 py-1 text-[#4B5563]">
                            {task.sub_task_code || task.task_code}: {task.task_name}
                            <span className="float-right font-semibold">{task.allotted_time}h</span>
                          </p>
                        ))
                      ) : (
                        <span className="text-[#94A3B8]">No tasks scheduled</span>
                      )}
                    </div>
                  )
                }}
              />
              {showDailyRefLine && <ReferenceLine x={dailyTarget} stroke="#0284C7" strokeDasharray="4 4" />}
              <Bar dataKey="assigned" name="Assigned Hours" radius={[0, 6, 6, 0]} maxBarSize={22} isAnimationActive={false}>
                {chartRows.map((row) => (
                  <Cell key={row.chartKey} fill={row.color} />
                ))}
                <LabelList dataKey="barLabel" position="right" fill="#475569" fontSize={11} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  )
}

function Metric({ icon, label, value, detail, tone }: { icon: ReactNode; label: string; value: string | number; detail: string; tone: 'pink' | 'blue' | 'green' | 'amber' | 'violet' }) {
  const colors = {
    pink: 'bg-[#FDF2F8] text-[#D14E9A]', blue: 'bg-blue-50 text-blue-700', green: 'bg-emerald-50 text-emerald-700',
    amber: 'bg-amber-50 text-amber-700', violet: 'bg-violet-50 text-violet-700',
  }
  return <div className="rounded-xl border border-[#EAECEF] bg-white p-3 shadow-[0_3px_10px_rgba(15,23,42,0.03)]">
    <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[#6B7280]"><span className={`flex h-6 w-6 items-center justify-center rounded-md ${colors[tone]}`}>{icon}</span>{label}</div>
    <div className="mt-1.5 text-base font-bold text-[#1F2937]">{value}</div>
    <div className="mt-0.5 truncate text-[10px] text-[#6B7280]">{detail}</div>
  </div>
}
