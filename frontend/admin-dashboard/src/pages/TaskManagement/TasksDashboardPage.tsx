import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Calendar, Clock, PlayCircle, RefreshCw } from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { HrmsStatCard as StatCard } from '@/components/taskManagement/HrmsStatCard'
import { useRemote } from '@/hooks/useRemote'
import { employeeService } from '@/services/employeeService'
import { taskService } from '@/services/taskService'
import { fullName } from '@/utils/employee'

function formatElapsed(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = Math.floor(seconds % 60)
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':')
}

function shortDate(iso: string): string {
  const parts = iso.split('-')
  if (parts.length !== 3) return iso
  return `${parts[1]}/${parts[2]}`
}

export default function TasksDashboardPage() {
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>('')
  const [days, setDays] = useState<7 | 14 | 30>(7)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const dashState = useRemote('hrms-tasks-dashboard', async () => {
    const [rep, session, empPage] = await Promise.all([
      taskService.reportAdmin(),
      taskService.activeSession().catch(() => null),
      employeeService.list({ page: 1, page_size: 100 }).catch(() => null),
    ])
    return {
      report: rep,
      activeSession: session?.active ? session : null,
      employees: empPage?.items ?? [],
    }
  })

  const chartsState = useRemote(`hrms-tasks-charts-${selectedEmployeeId}-${days}`, async () => {
    const params = { employee_id: selectedEmployeeId || undefined, days }
    const [allocData, timelineData] = await Promise.all([
      taskService.assignedHours(params).catch(() => []),
      taskService.dailyTimeline(params).catch(() => []),
    ])
    return { allocation: allocData, timeline: timelineData }
  })

  const report = dashState.data?.report ?? null
  const activeSession = dashState.data?.activeSession ?? null
  const employees = dashState.data?.employees ?? []
  const loading = dashState.loading
  const error = dashState.error
  const allocation = useMemo(() => chartsState.data?.allocation ?? [], [chartsState.data])
  const timeline = useMemo(() => chartsState.data?.timeline ?? [], [chartsState.data])
  const chartsLoading = chartsState.loading
  const loadDashboard = dashState.reload
  const loadCharts = chartsState.reload

  useEffect(() => {
    if (!activeSession?.session?.start_time) return
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [activeSession?.session?.start_time])

  const elapsed = useMemo(() => {
    if (!activeSession?.session?.start_time) return 0
    const startMs = new Date(activeSession.session.start_time).getTime()
    return Math.max(0, Math.floor((nowMs - startMs) / 1000))
  }, [activeSession, nowMs])

  const statusMap = useMemo(() => {
    const map: Record<string, number> = {}
    for (const row of report?.by_status ?? []) {
      map[row.status] = row.count
    }
    return map
  }, [report])

  const summary = report?.summary
  const totalTasks = summary?.total_tasks ?? 0
  const openCount = (statusMap.NOT_STARTED ?? 0) + (statusMap.ON_HOLD ?? 0)
  const inProgressCount = (statusMap.IN_PROGRESS ?? 0) + (statusMap.PAUSED ?? 0)
  const overdueCount = summary?.overdue ?? 0
  const reviewPendingCount = (statusMap.SUBMITTED ?? 0) + (statusMap.RESUBMITTED ?? 0)
  const overduePct = totalTasks > 0 ? Math.round((overdueCount / totalTasks) * 100) : 0
  const completedPct = summary?.completion_rate ?? 0

  const allocationRows = useMemo(
    () =>
      allocation.map((pt) => ({
        ...pt,
        label: shortDate(pt.date),
        assigned: Number(pt.assigned_hours.toFixed(2)),
        capacity: Number(pt.capacity_hours.toFixed(2)),
      })),
    [allocation],
  )

  const timelineRows = useMemo(
    () =>
      timeline.map((pt) => ({
        date: pt.date,
        label: shortDate(pt.date),
        workHours: Number((pt.work_seconds / 3600).toFixed(2)),
        breakHours: Number((pt.break_seconds / 3600).toFixed(2)),
      })),
    [timeline],
  )

  const allocStats = useMemo(() => {
    const totalAssigned = allocationRows.reduce((s, r) => s + r.assigned, 0)
    const totalCap = allocationRows.reduce((s, r) => s + r.capacity, 0)
    const avgCap = allocationRows.length > 0 ? totalCap / allocationRows.length : 8
    const overloadedDays = allocationRows.filter((r) => r.capacity > 0 && r.assigned > r.capacity).length
    const utilPct = totalCap > 0 ? Math.round((totalAssigned / totalCap) * 100) : 0
    return {
      totalAssigned: totalAssigned.toFixed(1),
      totalCap: totalCap.toFixed(1),
      avgCap: Number(avgCap.toFixed(1)),
      overloadedDays,
      utilPct,
    }
  }, [allocationRows])

  const timelineStats = useMemo(() => {
    const totalWork = timelineRows.reduce((s, r) => s + r.workHours, 0)
    const totalBreak = timelineRows.reduce((s, r) => s + r.breakHours, 0)
    const activeDays = timelineRows.filter((r) => r.workHours > 0 || r.breakHours > 0).length
    return {
      totalWork: totalWork.toFixed(1),
      totalBreak: totalBreak.toFixed(1),
      activeDays,
    }
  }, [timelineRows])

  return (
    <div className="space-y-5">
      {error && (
        <div role="alert" className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="rounded-lg border border-rose-300 bg-white px-3 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
          >
            Retry
          </button>
        </div>
      )}

      {/* Active running timer banner */}
      {activeSession?.active && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-[14px] border border-[#EAECEF] border-l-[3px] border-l-[#0284C7] bg-white px-[18px] py-4 shadow-[0_2px_10px_rgba(209,78,154,0.04)]">
          <div className="flex items-center gap-3">
            <PlayCircle size={22} className="text-[#0284C7]" />
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[0.05em] text-[#0284C7]">
                Currently working on
              </div>
              <div className="text-[14px] font-bold text-[#1F2937]">{activeSession.task_name}</div>
            </div>
          </div>
          <div className="flex items-center gap-4">
            <span className="text-[20px] font-bold tabular-nums text-[#0284C7]">
              {formatElapsed(elapsed)}
            </span>
            <Link
              to="/tasks/list"
              className="rounded-lg border border-[#EAECEF] bg-white px-3 py-1.5 text-xs font-semibold text-[#1F2937] hover:border-[#D14E9A] hover:text-[#D14E9A]"
            >
              Go to task
            </Link>
          </div>
        </div>
      )}

      {/* 9-Card Stat Grid matching HRMS Admin_Dashboard */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        <StatCard
          label="All Tasks"
          value={loading && !report ? '—' : totalTasks}
          changeLabel="Total tasks tracked"
        />
        <StatCard
          label="Open Tasks"
          value={loading && !report ? '—' : openCount}
          changeLabel="Not yet started"
        />
        <StatCard
          label="In Progress"
          value={loading && !report ? '—' : inProgressCount}
          changeLabel="Currently active"
          tone="up"
        />
        <StatCard
          label="Overdue Tasks"
          value={loading && !report ? '—' : overdueCount}
          changeLabel="Past due date"
          tone={overdueCount > 0 ? 'down' : 'neutral'}
        />
        <StatCard
          label="Review Pending"
          value={loading && !report ? '—' : reviewPendingCount}
          changeLabel="Awaiting your decision"
          tone={reviewPendingCount > 0 ? 'down' : 'neutral'}
        />
        <StatCard
          label="Monthly Task Assigned"
          value={
            loading && !report
              ? '—'
              : `${summary?.monthly_assigned_hours ?? 0} / ${summary?.monthly_working_hours ?? 0} hrs`
          }
          changeLabel={`${summary?.monthly_working_days ?? 0} workdays (${summary?.monthly_capacity_percentage ?? 0}%)`}
        />
        <StatCard
          label="Monthly Capacity"
          value={loading && !report ? '—' : `${summary?.monthly_working_hours ?? 0} hrs`}
          changeLabel={summary?.month_name ? `${summary.month_name} capacity` : 'Monthly work capacity'}
        />
        <StatCard
          label="Overdue %"
          value={loading && !report ? '—' : `${overduePct}%`}
          changeLabel="Of all tracked tasks"
          tone={overduePct > 0 ? 'down' : 'neutral'}
        />
        <StatCard
          label="Completed %"
          value={loading && !report ? '—' : `${completedPct}%`}
          changeLabel="Of all tracked tasks"
          tone="up"
        />
      </div>

      {/* Shared Chart Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[#EAECEF] bg-white px-4 py-3 shadow-[0_2px_10px_rgba(209,78,154,0.04)]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs font-semibold text-[#6B7280]">Filter Charts:</span>
          <select
            aria-label="Filter charts by employee"
            value={selectedEmployeeId}
            onChange={(e) => setSelectedEmployeeId(e.target.value)}
            className="h-9 rounded-lg border border-[#EAECEF] bg-[#F3F4F6] px-3 text-xs font-medium text-[#1F2937] outline-none focus:border-[#D14E9A]"
          >
            <option value="">All Team / My Scope</option>
            {employees.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {fullName(emp)} ({emp.employee_code})
              </option>
            ))}
          </select>
          <div className="inline-flex rounded-lg border border-[#EAECEF] bg-[#F8F9FA] p-0.5">
            {([7, 14, 30] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                  days === d
                    ? 'bg-[#D14E9A] text-white shadow-sm'
                    : 'text-[#6B7280] hover:text-[#D14E9A]'
                }`}
              >
                {d} Days
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            void loadDashboard()
            void loadCharts()
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#EAECEF] bg-white px-3 py-1.5 text-xs font-semibold text-[#D14E9A] transition-colors hover:border-[#D14E9A] hover:bg-[#FDF2F8]"
        >
          <RefreshCw size={13} className={loading || chartsLoading ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>

      {/* Chart 1: Weekly Task Allocation vs Daily Capacity */}
      <div className="rounded-[14px] border border-[#EAECEF] bg-white p-5 shadow-[0_2px_10px_rgba(209,78,154,0.04)]">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#D14E9A]/10 text-[#D14E9A]">
              <Calendar size={16} />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#1F2937]">
                Weekly Task Allocation Chart
              </h2>
              <p className="text-[11px] text-[#6B7280]">
                Assigned hours per day vs organization daily work capacity ({allocStats.avgCap}h reference)
              </p>
            </div>
          </div>
          <span className="rounded-full bg-[#FDF2F8] px-3 py-1 text-xs font-bold text-[#D14E9A]">
            {allocStats.utilPct}% Capacity Used
          </span>
        </div>

        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-[#EAECEF] bg-white p-3.5 shadow-[0_3px_10px_rgba(15,23,42,0.03)]">
            <div className="text-[11px] font-semibold text-[#6B7280]">Assigned Hours</div>
            <div className="mt-1 text-xl font-bold text-[#D14E9A]">{allocStats.totalAssigned}h</div>
          </div>
          <div className="rounded-xl border border-[#EAECEF] bg-white p-3.5 shadow-[0_3px_10px_rgba(15,23,42,0.03)]">
            <div className="text-[11px] font-semibold text-[#6B7280]">Target Capacity</div>
            <div className="mt-1 text-xl font-bold text-[#1F2937]">{allocStats.totalCap}h</div>
          </div>
          <div className="rounded-xl border border-[#EAECEF] bg-white p-3.5 shadow-[0_3px_10px_rgba(15,23,42,0.03)]">
            <div className="text-[11px] font-semibold text-[#6B7280]">Utilization</div>
            <div className="mt-1 text-xl font-bold text-[#10B981]">{allocStats.utilPct}%</div>
          </div>
          <div className="rounded-xl border border-[#EAECEF] bg-white p-3.5 shadow-[0_3px_10px_rgba(15,23,42,0.03)]">
            <div className="text-[11px] font-semibold text-[#6B7280]">Over-Capacity Days</div>
            <div className="mt-1 text-xl font-bold text-[#F59E0B]">{allocStats.overloadedDays}</div>
          </div>
        </div>

        {allocationRows.length === 0 ? (
          <div className="flex h-[240px] items-center justify-center rounded-xl border border-dashed border-[#EAECEF] text-xs text-[#6B7280]">
            {chartsLoading ? 'Loading allocation chart…' : 'No assigned hours data for this window.'}
          </div>
        ) : (
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={allocationRows} margin={{ top: 10, right: 16, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#FCE7F3" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#6B7280' }} />
                <YAxis tick={{ fontSize: 11, fill: '#6B7280' }} unit="h" />
                <Tooltip
                  contentStyle={{
                    borderRadius: 10,
                    border: '1px solid #F3E8EE',
                    fontSize: 12,
                  }}
                />
                {allocStats.avgCap > 0 && (
                  <ReferenceLine
                    y={allocStats.avgCap}
                    stroke="#0284C7"
                    strokeDasharray="4 4"
                    label={{
                      value: `Capacity (${allocStats.avgCap}h)`,
                      position: 'insideTopRight',
                      fill: '#0284C7',
                      fontSize: 11,
                    }}
                  />
                )}
                <Bar dataKey="assigned" name="Assigned Hours" radius={[6, 6, 0, 0]} maxBarSize={38}>
                  {allocationRows.map((row, idx) => (
                    <Cell
                      key={row.date + idx}
                      fill={
                        row.capacity > 0 && row.assigned > row.capacity
                          ? '#EF4444'
                          : row.assigned > 0
                            ? '#D14E9A'
                            : '#FCE7F3'
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Chart 2: Daily Work & Break Timeline */}
      <div className="rounded-[14px] border border-[#EAECEF] bg-white p-5 shadow-[0_2px_10px_rgba(209,78,154,0.04)]">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#10B981]/10 text-[#10B981]">
              <Clock size={16} />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#1F2937]">
                Daily Work & Break Timeline Chart
              </h2>
              <p className="text-[11px] text-[#6B7280]">
                Logged active work hours vs break hours over the last {days} days
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
            <span className="rounded-full bg-emerald-50 px-3 py-1 text-[#10B981]">
              Work: {timelineStats.totalWork}h
            </span>
            <span className="rounded-full bg-amber-50 px-3 py-1 text-[#D97706]">
              Break: {timelineStats.totalBreak}h
            </span>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-[#4B5563]">
              {timelineStats.activeDays} Active Days
            </span>
          </div>
        </div>

        {timelineRows.length === 0 ? (
          <div className="flex h-[240px] items-center justify-center rounded-xl border border-dashed border-[#EAECEF] text-xs text-[#6B7280]">
            {chartsLoading ? 'Loading work timeline…' : 'No timer activity logged in this window.'}
          </div>
        ) : (
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={timelineRows} margin={{ top: 10, right: 16, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#FCE7F3" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#6B7280' }} />
                <YAxis tick={{ fontSize: 11, fill: '#6B7280' }} unit="h" />
                <Tooltip
                  contentStyle={{
                    borderRadius: 10,
                    border: '1px solid #F3E8EE',
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar
                  dataKey="workHours"
                  name="Work Hours"
                  stackId="day"
                  fill="#10B981"
                  radius={[0, 0, 0, 0]}
                  maxBarSize={36}
                />
                <Bar
                  dataKey="breakHours"
                  name="Break Hours"
                  stackId="day"
                  fill="#F59E0B"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={36}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  )
}
