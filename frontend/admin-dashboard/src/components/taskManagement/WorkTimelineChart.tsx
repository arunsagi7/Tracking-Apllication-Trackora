import { useMemo, useState } from 'react'
import { HrmsSpinner } from '@/components/taskManagement/HrmsSpinner'
import {
  Calendar,
  CheckCircle2,
  Clock3,
  Coffee,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  TriangleAlert,
} from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { useAuthStore } from '@/stores/authStore'
import type { WorkTimelineDayData, WorkTimelineEvent } from '@/types/task'
import { formatDisplayDate, localIso } from '@/utils/allocationDates'
import { DateCalendarInput, EmployeeScopeDropdown } from './AllocationControls'

function formatMins(mins: number): string {
  const safe = Math.max(0, Math.round(mins))
  const h = Math.floor(safe / 60)
  const m = safe % 60
  if (h && m) return `${h}h ${m}m`
  if (h) return `${h}h`
  return `${m}m`
}

function formatTimeOfDay(isoString: string): string {
  const d = new Date(isoString)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })
}

function formatClock24To12(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(':')
  const h = Number(hStr)
  const m = Number(mStr)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm
  const suffix = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 || 12
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${suffix}`
}

function minutesSinceOfficeStart(isoString: string, officeStartTime: string): number {
  const d = new Date(isoString)
  if (Number.isNaN(d.getTime())) return 0
  const [startH, startM] = officeStartTime.split(':').map(Number)
  const officeStart = new Date(d)
  officeStart.setHours(Number.isFinite(startH) ? startH : 9, Number.isFinite(startM) ? startM : 30, 0, 0)
  return Math.max(0, (d.getTime() - officeStart.getTime()) / 60000)
}

interface TimelineChartRow {
  name: string
  raw: WorkTimelineDayData
  work: number
  break: number
  another_reason: number
  untracked: number
  total: number
}

function CustomBarTooltip({
  active,
  payload,
}: {
  active?: boolean
  payload?: Array<{ payload: TimelineChartRow }>
}) {
  if (!active || !payload?.length) return null
  const row = payload[0].payload
  const raw = row.raw
  return (
    <div className="min-w-[230px] rounded-xl border border-[#E5E7EB] bg-white px-4 py-3 text-xs shadow-[0_10px_28px_rgba(15,23,42,0.12)]">
      <div className="mb-2 text-[13px] font-bold text-[#1F2937]">{row.name}</div>
      <div className="mb-1 flex items-center justify-between gap-4">
        <span className="font-semibold text-[#2563EB]">Work Time:</span>
        <strong className="text-[#1F2937]">{formatMins(raw.work_minutes)} ({raw.work_hours}h)</strong>
      </div>
      <div className="mb-1 flex items-center justify-between gap-4">
        <span className="font-semibold text-[#C27827]">Break Time:</span>
        <strong className="text-[#1F2937]">{formatMins(raw.break_minutes)} ({raw.break_hours}h)</strong>
      </div>
      <div className="mb-1 flex items-center justify-between gap-4">
        <span className="font-semibold text-[#7C3AED]">Other Pauses:</span>
        <strong className="text-[#1F2937]">{formatMins(raw.another_reason_minutes)} ({raw.another_reason_hours}h)</strong>
      </div>
      <div className="mb-2 flex items-center justify-between gap-4">
        <span className="font-semibold text-[#94A3B8]">Untracked:</span>
        <strong className="text-[#64748B]">{formatMins(raw.untracked_minutes)} ({raw.untracked_hours}h)</strong>
      </div>
      <div className="space-y-1.5 border-t border-[#F1F5F9] pt-2">
        <div className="flex items-center justify-between gap-3">
          <span className="text-[#4B5563]">8h Work Goal:</span>
          {raw.work_target_met ? (
            <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">Achieved</span>
          ) : (
            <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">
              {formatMins(Math.max(0, 480 - raw.work_minutes))} remaining
            </span>
          )}
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-[#4B5563]">1h Break Limit:</span>
          {raw.break_exceeded ? (
            <span className="rounded-md bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
              Exceeded by {formatMins(raw.break_minutes - 60)}
            </span>
          ) : (
            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-[#334155]">
              {raw.break_allowance_remaining_minutes}m left
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

export function WorkTimelineChart() {
  const role = useAuthStore((state) => state.user?.role)
  const canSelectEmployee = role !== 'EMPLOYEE'
  const [selectedDate, setSelectedDate] = useState(() => localIso(new Date()))
  const [viewMode, setViewMode] = useState<'day' | 'week'>('day')
  const [employeeId, setEmployeeId] = useState('')
  const [focusedActorId, setFocusedActorId] = useState<string | null>(null)
  const [hoveredEventId, setHoveredEventId] = useState<string | null>(null)

  const tzOffset = useMemo(() => new Date().getTimezoneOffset(), [])
  const state = useRemote(
    `work-timeline-${selectedDate}-${viewMode}-${employeeId}-${tzOffset}`,
    () =>
      taskService.workTimeline({
        date: selectedDate,
        mode: viewMode,
        employee_id: employeeId || undefined,
        tz_offset: tzOffset,
      }),
  )

  const report = state.data
  const schedule = report?.office_schedule ?? {
    start_time: '09:30',
    end_time: '18:30',
    total_office_hours: 9.0,
    target_work_hours: 8.0,
    break_allowance_hours: 1.0,
    standard_breaks: [
      { name: 'Morning Refreshment', start: '10:45', end: '11:00', alt_start: null, alt_end: null, duration_minutes: 15 },
      { name: 'Lunch Break', start: '13:30', end: '14:00', alt_start: '14:00', alt_end: '14:30', duration_minutes: 30 },
      { name: 'Evening Refreshment', start: '16:45', end: '17:00', alt_start: null, alt_end: null, duration_minutes: 15 },
    ],
  }

  const allScopeLabel = role === 'TEAM_LEAD'
    ? 'My Team'
    : role === 'MANAGER'
      ? 'My Department'
      : 'All Employees'

  const chartData = useMemo<TimelineChartRow[]>(() => {
    if (!report) return []
    if (report.view_type === 'all_employees') {
      return report.employees.map((emp) => ({
        name: emp.actor_name,
        raw: emp,
        work: emp.work_hours,
        break: emp.break_hours,
        another_reason: emp.another_reason_hours,
        untracked: emp.untracked_hours,
        total: emp.total_logged_hours,
      }))
    }
    if (report.view_type === 'week') {
      return report.days.map((d) => ({
        name: d.day_name,
        raw: d,
        work: d.work_hours,
        break: d.break_hours,
        another_reason: d.another_reason_hours,
        untracked: d.untracked_hours,
        total: d.total_logged_hours,
      }))
    }
    if (report.view_type === 'day' && report.data) {
      const d = report.data
      return [
        {
          name: `${d.actor_name} (${d.day_name})`,
          raw: d,
          work: d.work_hours,
          break: d.break_hours,
          another_reason: d.another_reason_hours,
          untracked: d.untracked_hours,
          total: d.total_logged_hours,
        },
      ]
    }
    return []
  }, [report])

  const singleDayData = useMemo<WorkTimelineDayData | null>(() => {
    if (!report) return null
    if (report.view_type === 'day' && report.data) return report.data
    if (report.view_type === 'week' && report.current_day) return report.current_day
    if (report.view_type === 'all_employees' && report.employees.length) {
      if (focusedActorId) {
        const matched = report.employees.find((e) => e.actor_id === focusedActorId)
        if (matched) return matched
      }
      return report.employees.find((e) => e.total_logged_hours > 0) ?? report.employees[0]
    }
    return null
  }, [report, focusedActorId])

  const totalSpanMinutes = Math.max(60, Math.round(schedule.total_office_hours * 60))
  const sectionTitle = report?.view_type === 'all_employees'
    ? `Team Attendance & Time Breakdown (${formatDisplayDate(selectedDate)})`
    : report?.view_type === 'week'
      ? `7-Day Stacked Breakdown (${employeeId ? (report.days[0]?.actor_name || 'Employee') : allScopeLabel})`
      : `Work & Break Allocation (${formatDisplayDate(selectedDate)})`

  return (
    <section className="rounded-[14px] border border-[#EAECEF] bg-white p-5 shadow-[0_2px_10px_rgba(209,78,154,0.04)]">
      {/* Header & Controls */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[#F1F5F9] pb-3.5">
        <div>
          <div className="flex items-center gap-2">
            <Clock3 size={18} className="text-[#D14E9A]" aria-hidden />
            <h2 className="text-[15px] font-bold text-[#D14E9A]">Daily Work &amp; Break Time Overview</h2>
          </div>
          <p className="mt-1 text-[11px] text-[#6B7280]">
            Office Hours: <strong>9:30 AM – 6:30 PM</strong> (9 hrs total) • Target Work: <strong>8 hrs</strong> • Break Allowance: <strong>1 hr</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {report && canSelectEmployee && (
            <EmployeeScopeDropdown
              value={employeeId}
              allLabel={allScopeLabel}
              employees={report.employees_options}
              triggerAriaLabel="Timeline employee scope"
              onChange={(nextId) => {
                setEmployeeId(nextId)
                setFocusedActorId(null)
              }}
            />
          )}

          <DateCalendarInput
            value={selectedDate}
            onChange={setSelectedDate}
            ariaLabel="Choose timeline date"
            buttonClassName="h-8"
          />

          <div
            role="tablist"
            aria-label="Timeline granularity"
            className="flex items-center rounded-[10px] border border-[#EAECEF] bg-[#F8FAFC] p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'day'}
              onClick={() => setViewMode('day')}
              className={`h-7 rounded-lg px-3 text-xs font-semibold transition-all ${
                viewMode === 'day' ? 'bg-[#D14E9A] text-white shadow-sm' : 'text-[#6B7280] hover:text-[#1F2937]'
              }`}
            >
              Day
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'week'}
              onClick={() => setViewMode('week')}
              className={`h-7 rounded-lg px-3 text-xs font-semibold transition-all ${
                viewMode === 'week' ? 'bg-[#D14E9A] text-white shadow-sm' : 'text-[#6B7280] hover:text-[#1F2937]'
              }`}
            >
              Week
            </button>
          </div>

          <button
            type="button"
            onClick={() => void state.reload()}
            className="inline-flex h-8 items-center gap-1.5 rounded-[10px] border border-[#F3C4DF] bg-white px-3 text-xs font-semibold text-[#1F2937] transition-colors hover:border-[#D14E9A] hover:text-[#D14E9A]"
          >
            <RefreshCw size={13} className={state.loading ? 'animate-spin text-[#D14E9A]' : ''} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Standard Schedule Bar */}
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-[11.5px] text-[#475569]">
        <span className="flex items-center gap-1.5 font-bold text-[#1E293B]">
          <Calendar size={13} aria-hidden /> Standard Schedule:
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-[#2563EB]" aria-hidden />
          Work: <strong>{formatClock24To12(schedule.start_time)} – {formatClock24To12(schedule.end_time)} ({schedule.target_work_hours}h target)</strong>
        </span>
        <span className="text-[#CBD5E1]" aria-hidden>•</span>
        <span className="flex items-center gap-1">
          <Coffee size={13} className="text-[#C27827]" aria-hidden />
          Tea Break: <strong>10:45 – 11:00 AM (15m)</strong>
        </span>
        <span className="text-[#CBD5E1]" aria-hidden>•</span>
        <span className="flex items-center gap-1">
          <Coffee size={13} className="text-[#C27827]" aria-hidden />
          Lunch Break: <strong>1:30 – 2:00 PM or 2:00 – 2:30 PM (30m)</strong>
        </span>
        <span className="text-[#CBD5E1]" aria-hidden>•</span>
        <span className="flex items-center gap-1">
          <Coffee size={13} className="text-[#C27827]" aria-hidden />
          Tea Break: <strong>4:45 – 5:00 PM (15m)</strong>
        </span>
      </div>

      {state.error && (
        <p role="alert" className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {state.error}
        </p>
      )}

      {state.loading ? (
        <div className="flex h-56 items-center justify-center">
          <HrmsSpinner tip="Calculating work & break timeline..." />
        </div>
      ) : chartData.length === 0 ? (
        <div className="flex h-48 items-center justify-center rounded-xl border border-dashed border-[#EAECEF] text-xs text-[#6B7280]">
          No session or break records found for the selected filter.
        </div>
      ) : (
        <div>
          {/* 1. Stacked Horizontal Bar Chart */}
          <div className="mb-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] font-bold text-[#1F2937]">{sectionTitle}</span>
              <span className="text-[11px] text-[#6B7280]">X-axis: Hours (Max: 9h office day)</span>
            </div>

            <div className="w-full" style={{ height: Math.max(220, chartData.length * 46 + 70) }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  layout="vertical"
                  data={chartData}
                  margin={{ top: 18, right: 24, left: 20, bottom: 16 }}
                  onClick={(stateArg) => {
                    const idx = stateArg?.activeTooltipIndex
                    if (typeof idx === 'number' && chartData[idx]?.raw?.actor_id && report?.view_type === 'all_employees') {
                      setFocusedActorId(chartData[idx].raw.actor_id)
                    }
                  }}
                >
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#F1F5F9" />
                  <XAxis
                    type="number"
                    domain={[0, 9]}
                    ticks={[0, 1.5, 3, 4.5, 6, 7.5, 8, 9]}
                    tickFormatter={(val) => `${val}h`}
                    tick={{ fontSize: 11, fill: '#64748B' }}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    tick={{ fontSize: 12, fill: '#1E293B', fontWeight: 600 }}
                    width={120}
                  />
                  <Tooltip content={<CustomBarTooltip />} />
                  <Legend
                    verticalAlign="bottom"
                    height={32}
                    iconType="square"
                    formatter={(value) => (
                      <span className="text-[11.5px] font-semibold text-[#334155]">{value}</span>
                    )}
                  />
                  <ReferenceLine
                    x={8}
                    stroke="#10B981"
                    strokeDasharray="4 4"
                    label={{
                      value: '8h Work Target',
                      position: 'top',
                      fill: '#10B981',
                      fontSize: 10,
                      fontWeight: 700,
                    }}
                  />
                  <Bar dataKey="work" name="Working Time" stackId="a" fill="#2563EB" isAnimationActive={false} />
                  <Bar dataKey="break" name="Break Time" stackId="a" fill="#C27827" isAnimationActive={false} />
                  <Bar dataKey="another_reason" name="Other Pauses" stackId="a" fill="#7C3AED" isAnimationActive={false} />
                  <Bar
                    dataKey="untracked"
                    name="Untracked Time"
                    stackId="a"
                    fill="#E2E8F0"
                    radius={[0, 6, 6, 0]}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* 2. Individual Day Metrics & Visual Timeline Ribbon */}
          {singleDayData && (
            <div className="mt-5 border-t border-[#F1F5F9] pt-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[13px] font-bold text-[#1F2937]">
                    Timeline &amp; Punch Sequence: <strong>{singleDayData.actor_name}</strong>
                  </span>
                  <span className="ml-2 text-xs text-[#6B7280]">({singleDayData.day_name})</span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {singleDayData.work_target_met ? (
                    <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
                      <CheckCircle2 size={13} aria-hidden /> 8h Work Target Met
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-700">
                      <Clock3 size={13} aria-hidden /> {formatMins(Math.max(0, 480 - singleDayData.work_minutes))} to 8h Goal
                    </span>
                  )}

                  {singleDayData.break_exceeded ? (
                    <span className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700">
                      <TriangleAlert size={13} aria-hidden /> Break Exceeded by {formatMins(singleDayData.break_minutes - 60)}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-lg border border-cyan-200 bg-cyan-50 px-2.5 py-1 text-[11px] font-semibold text-cyan-700">
                      <Coffee size={13} aria-hidden /> Break: {formatMins(singleDayData.break_minutes)} / 1h allowed
                    </span>
                  )}
                </div>
              </div>

              {/* 4 Summary Cards */}
              <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5">
                  <div className="text-[10.5px] font-bold uppercase text-[#1D4ED8]">Total Work Time</div>
                  <div className="mt-0.5 text-lg font-extrabold text-[#1E3A8A]">{formatMins(singleDayData.work_minutes)}</div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/80">
                    <div
                      className="h-full rounded-full bg-[#2563EB]"
                      style={{ width: `${Math.min(100, Math.round((singleDayData.work_minutes / 480) * 100))}%` }}
                    />
                  </div>
                </div>

                <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5">
                  <div className="text-[10.5px] font-bold uppercase text-[#B45309]">Total Break Time</div>
                  <div className="mt-0.5 text-lg font-extrabold text-[#92400E]">{formatMins(singleDayData.break_minutes)}</div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/80">
                    <div
                      className="h-full rounded-full bg-[#C27827]"
                      style={{ width: `${Math.min(100, Math.round((singleDayData.break_minutes / 60) * 100))}%` }}
                    />
                  </div>
                </div>

                <div className="rounded-xl border border-[#E9D5FF] bg-[#FAF5FF] px-3.5 py-2.5">
                  <div className="text-[10.5px] font-bold uppercase text-[#7E22CE]">Other Pauses</div>
                  <div className="mt-0.5 text-lg font-extrabold text-[#581C87]">{formatMins(singleDayData.another_reason_minutes)}</div>
                  <div className="mt-0.5 text-[11px] text-[#6B21A8]">Meetings / Discussions</div>
                </div>

                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5">
                  <div className="text-[10.5px] font-bold uppercase text-[#475569]">Logged vs Office Span</div>
                  <div className="mt-0.5 text-lg font-extrabold text-[#1E293B]">
                    {formatMins(Math.round(singleDayData.total_logged_hours * 60))} / 9h
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#64748B]">Untracked: {formatMins(singleDayData.untracked_minutes)}</div>
                </div>
              </div>

              {/* Visual Timeline Ribbon (09:30 AM to 06:30 PM) */}
              <div className="mb-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-4">
                <div className="mb-2 flex justify-between text-[11px] font-semibold text-[#64748B]">
                  <span>09:30 AM (Start)</span>
                  <span>11:00 AM</span>
                  <span>01:30 PM</span>
                  <span>03:30 PM</span>
                  <span>05:00 PM</span>
                  <span>06:30 PM (End)</span>
                </div>

                <div className="relative flex h-9 w-full overflow-hidden rounded-lg bg-[#E2E8F0]">
                  {/* Scheduled Break Guide Markers */}
                  <div
                    title="Scheduled Tea (10:45–11:00)"
                    className="pointer-events-none absolute z-[1] h-full border-x border-dashed border-[#C27827] bg-[#C27827]/15"
                    style={{ left: `${(75 / totalSpanMinutes) * 100}%`, width: `${(15 / totalSpanMinutes) * 100}%` }}
                  />
                  <div
                    title="Scheduled Lunch (1:30–2:00)"
                    className="pointer-events-none absolute z-[1] h-full border-x border-dashed border-[#C27827] bg-[#C27827]/15"
                    style={{ left: `${(240 / totalSpanMinutes) * 100}%`, width: `${(30 / totalSpanMinutes) * 100}%` }}
                  />
                  <div
                    title="Scheduled Tea (4:45–5:00)"
                    className="pointer-events-none absolute z-[1] h-full border-x border-dashed border-[#C27827] bg-[#C27827]/15"
                    style={{ left: `${(435 / totalSpanMinutes) * 100}%`, width: `${(15 / totalSpanMinutes) * 100}%` }}
                  />

                  {singleDayData.events.length === 0 ? (
                    <div className="w-full text-center text-[11px] leading-9 text-[#94A3B8]">
                      No activity logged for this day
                    </div>
                  ) : (
                    singleDayData.events.map((ev: WorkTimelineEvent, idx: number) => {
                      const offsetMins = minutesSinceOfficeStart(ev.start_time, schedule.start_time)
                      const leftPct = Math.min(100, Math.max(0, (offsetMins / totalSpanMinutes) * 100))
                      const widthPct = Math.min(
                        100 - leftPct,
                        Math.max(1.5, (ev.duration_minutes / totalSpanMinutes) * 100),
                      )
                      const bgClass =
                        ev.type === 'work'
                          ? 'bg-[#2563EB]'
                          : ev.type === 'break'
                            ? 'bg-[#C27827]'
                            : 'bg-[#7C3AED]'
                      const displayLabel = ev.sub_task_code ? `[${ev.sub_task_code}] ${ev.label}` : ev.label
                      const evKey = ev.id || String(idx)

                      return (
                        <div
                          key={evKey}
                          onMouseEnter={() => setHoveredEventId(evKey)}
                          onMouseLeave={() => setHoveredEventId(null)}
                          title={`${displayLabel} (${formatTimeOfDay(ev.start_time)} – ${formatTimeOfDay(ev.end_time)}, ${formatMins(ev.duration_minutes)})`}
                          className={`absolute z-[2] flex h-full cursor-pointer items-center justify-center overflow-hidden whitespace-nowrap border-r border-white/40 px-1 text-[10.5px] font-bold text-white transition-opacity ${bgClass} ${
                            hoveredEventId === evKey ? 'opacity-90' : ''
                          }`}
                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        >
                          {widthPct > 4 && (
                            <span className="flex items-center gap-1 truncate">
                              {ev.type === 'work' ? (
                                <PlayCircle size={11} className="shrink-0" />
                              ) : ev.type === 'break' ? (
                                <Coffee size={11} className="shrink-0" />
                              ) : (
                                <PauseCircle size={11} className="shrink-0" />
                              )}
                              {widthPct > 10 && <span className="truncate">{displayLabel}</span>}
                            </span>
                          )}
                        </div>
                      )
                    })
                  )}
                </div>
              </div>

              {/* Chronological Punch Sequence */}
              <div>
                <div className="mb-2 text-xs font-bold text-[#334155]">Step-by-Step Punch History:</div>
                {singleDayData.events.length === 0 ? (
                  <div className="text-xs text-[#94A3B8]">No work or pause punches recorded on this day.</div>
                ) : (
                  <div className="flex max-h-56 flex-col gap-1.5 overflow-y-auto">
                    {singleDayData.events.map((ev, i) => {
                      const isWork = ev.type === 'work'
                      const isBreak = ev.type === 'break'
                      return (
                        <div
                          key={ev.id || i}
                          className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                            isWork
                              ? 'border-[#DBEAFE] bg-[#F0F7FF]'
                              : isBreak
                                ? 'border-[#FEF08A] bg-[#FEFCE8]'
                                : 'border-[#F3E8FF] bg-[#FAF5FF]'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-bold ${
                                isWork
                                  ? 'bg-blue-100 text-blue-700'
                                  : isBreak
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-purple-100 text-purple-700'
                              }`}
                            >
                              {isWork ? (
                                <PlayCircle size={12} />
                              ) : isBreak ? (
                                <Coffee size={12} />
                              ) : (
                                <PauseCircle size={12} />
                              )}
                              <span>{isWork ? 'Working' : isBreak ? 'Break' : 'Pause'}</span>
                            </span>
                            <span className="truncate font-semibold text-[#1E293B]">
                              {ev.sub_task_code ? `[${ev.sub_task_code}] ` : ''}
                              {ev.label}
                            </span>
                          </div>

                          <div className="flex items-center gap-3.5">
                            <span className="tabular-nums text-[#64748B]">
                              {formatTimeOfDay(ev.start_time)} – {formatTimeOfDay(ev.end_time)}
                            </span>
                            <span className="min-w-[54px] text-right font-bold text-[#0F172A]">
                              {formatMins(ev.duration_minutes)}
                            </span>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
