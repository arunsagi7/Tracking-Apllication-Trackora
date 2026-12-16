import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, PlayCircle, Rocket } from 'lucide-react'
import { Link } from 'react-router-dom'
import { HrmsStatCard as StatCard } from '@/components/taskManagement/HrmsStatCard'
import { WeeklyTaskAllocationChart } from '@/components/taskManagement/WeeklyTaskAllocationChart'
import { WorkTimelineChart } from '@/components/taskManagement/WorkTimelineChart'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { useAuthStore } from '@/stores/authStore'
import type { AdminReport, MyReport } from '@/types/task'

interface DashboardMetric {
  label: string
  value: string | number
  changeLabel: string
  tone?: 'up' | 'down' | 'neutral'
}

function formatElapsed(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = Math.floor(seconds % 60)
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':')
}

export default function TasksDashboardPage() {
  const user = useAuthStore((state) => state.user)
  const isEmployee = user?.role === 'EMPLOYEE'
  const [nowMs, setNowMs] = useState(() => Date.now())
  const dashState = useRemote(`task-dashboard-${user?.id ?? 'unknown'}`, async () => {
    const [report, session] = await Promise.all([
      isEmployee ? taskService.reportMine() : taskService.reportAdmin(),
      taskService.activeSession().catch(() => null),
    ])
    return { report, activeSession: session?.active ? session : null }
  })

  const report = dashState.data?.report as AdminReport | MyReport | undefined
  const activeSession = dashState.data?.activeSession ?? null
  const summary = report?.summary
  const statusMap = useMemo(() => Object.fromEntries((report?.by_status ?? []).map((row) => [row.status, row.count])), [report])
  const totalTasks = summary?.total_tasks ?? 0
  const openCount = (statusMap.NOT_STARTED ?? 0) + (statusMap.ON_HOLD ?? 0)
  const inProgressCount = (statusMap.IN_PROGRESS ?? 0) + (statusMap.PAUSED ?? 0)
  const overdueCount = summary?.overdue ?? 0
  const reviewPendingCount = (statusMap.SUBMITTED ?? 0) + (statusMap.RESUBMITTED ?? 0)

  useEffect(() => {
    if (!activeSession?.session?.start_time) return
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [activeSession?.session?.start_time])

  const elapsed = useMemo(() => {
    if (!activeSession?.session?.start_time) return 0
    return Math.max(0, Math.floor((nowMs - new Date(activeSession.session.start_time).getTime()) / 1000))
  }, [activeSession, nowMs])

  const monthlyAssigned = summary?.monthly_assigned_hours ?? 0
  const monthlyCapacity = summary?.monthly_working_hours ?? 0
  const monthlyDays = summary?.monthly_working_days ?? 0
  const capacityUsed = summary?.monthly_capacity_percentage ?? 0
  const employeeMetrics: DashboardMetric[] = [
    { label: 'My Total Tasks', value: totalTasks, changeLabel: 'All time' },
    { label: 'Completed', value: summary?.completed ?? 0, changeLabel: 'Approved by your lead', tone: 'up' as const },
    { label: 'Completion Rate', value: `${summary?.completion_rate ?? 0}%`, changeLabel: 'Of your assigned tasks', tone: 'up' as const },
    { label: 'Total Hours Logged', value: summary?.total_hours ?? 0, changeLabel: 'All time' },
    { label: 'Monthly Task Assigned', value: `${monthlyAssigned} / ${monthlyCapacity} hrs`, changeLabel: `Out of ${monthlyCapacity} hrs (${monthlyDays} workdays)` },
    { label: 'Monthly Capacity', value: `${monthlyCapacity} hrs`, changeLabel: `${summary?.month_name ?? 'Current month'} · organization schedule` },
    { label: 'Capacity Allocated', value: `${capacityUsed}%`, changeLabel: 'Of your monthly work capacity', tone: capacityUsed > 100 ? 'down' as const : 'up' as const },
  ]
  const managementMetrics: DashboardMetric[] = [
    { label: 'All Tasks', value: totalTasks, changeLabel: 'Total tasks tracked' },
    { label: 'Open Tasks', value: openCount, changeLabel: 'Not yet started' },
    { label: 'In Progress', value: inProgressCount, changeLabel: 'Currently active', tone: 'up' as const },
    { label: 'Overdue Tasks', value: overdueCount, changeLabel: 'Past due date', tone: overdueCount > 0 ? 'down' as const : 'neutral' as const },
    { label: 'Review Pending', value: reviewPendingCount, changeLabel: 'Awaiting your decision', tone: reviewPendingCount > 0 ? 'down' as const : 'neutral' as const },
    { label: 'Monthly Task Assigned', value: `${monthlyAssigned} / ${monthlyCapacity} hrs`, changeLabel: `${monthlyDays} workdays (${capacityUsed}%)` },
    { label: 'Monthly Capacity', value: `${monthlyCapacity} hrs`, changeLabel: summary?.month_name ? `${summary.month_name} capacity` : 'Monthly work capacity' },
    { label: 'Overdue %', value: `${totalTasks ? Math.round(overdueCount / totalTasks * 100) : 0}%`, changeLabel: 'Of all tracked tasks', tone: overdueCount > 0 ? 'down' as const : 'neutral' as const },
    { label: 'Completed %', value: `${summary?.completion_rate ?? 0}%`, changeLabel: 'Of all tracked tasks', tone: 'up' as const },
  ]
  const metrics = isEmployee ? employeeMetrics : managementMetrics
  const taskLink = isEmployee ? '/me/tasks' : '/tasks/list'
  const showEmptyTaskBanner = user?.role === 'EMPLOYEE' || user?.role === 'TEAM_LEAD'

  return (
    <div className="task-form-typography space-y-5">
      {dashState.error && <div role="alert" className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
        <span>{dashState.error}</span><button type="button" onClick={() => void dashState.reload()} className="rounded-lg border border-rose-300 bg-white px-3 py-1 text-xs font-semibold">Retry</button>
      </div>}

      {activeSession ? <div className="flex flex-wrap items-center justify-between gap-4 rounded-[14px] border border-[#EAECEF] border-l-[3px] border-l-[#0284C7] bg-white px-[18px] py-4 shadow-[0_2px_10px_rgba(209,78,154,0.04)]">
        <div className="flex items-center gap-3"><PlayCircle size={22} className="text-[#0284C7]" /><div><p className="text-[10px] font-bold uppercase tracking-wide text-[#0284C7]">Currently working on</p><p className="text-sm font-bold text-[#1F2937]">{activeSession.task_name}</p></div></div>
        <div className="flex items-center gap-4"><span className="text-xl font-bold tabular-nums text-[#0284C7]">{formatElapsed(elapsed)}</span><Link to={taskLink} className="rounded-lg border border-[#EAECEF] bg-white px-3 py-1.5 text-xs font-semibold text-[#1F2937] hover:border-[#D14E9A] hover:text-[#D14E9A]">Go to task</Link></div>
      </div> : showEmptyTaskBanner ? <div className="flex flex-wrap items-center gap-3 rounded-[14px] border border-[#EAECEF] bg-white px-[18px] py-4 text-sm text-[#6B7280] shadow-[0_2px_10px_rgba(209,78,154,0.04)]">
        <Rocket size={17} aria-hidden /><span>No task in progress right now.</span><Link to={taskLink} className="ml-auto inline-flex items-center gap-1 font-semibold text-[#D14E9A]">View your tasks <ArrowRight size={15} aria-hidden /></Link>
      </div> : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {metrics.map((metric) => <StatCard key={metric.label} label={metric.label} value={dashState.loading && !report ? '—' : metric.value} changeLabel={metric.changeLabel} tone={metric.tone} />)}
      </div>

      <WeeklyTaskAllocationChart />

      <WorkTimelineChart />
    </div>
  )
}
