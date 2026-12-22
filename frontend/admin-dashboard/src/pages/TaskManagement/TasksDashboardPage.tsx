import { ActiveTaskBanner, WorkingBadge } from '@/components/taskManagement/ActiveTaskBanner'
import { HrmsStatCard as StatCard } from '@/components/taskManagement/HrmsStatCard'
import { WeeklyTaskAllocationChart } from '@/components/taskManagement/WeeklyTaskAllocationChart'
import { WorkTimelineChart } from '@/components/taskManagement/WorkTimelineChart'
import { useRemote } from '@/hooks/useRemote'
import { attendanceService } from '@/services/attendanceService'
import { taskService } from '@/services/taskService'
import { useAuthStore } from '@/stores/authStore'
import type { AdminReport, MyReport } from '@/types/task'

type Summary = Partial<AdminReport['summary'] & MyReport['summary']>

interface DashboardMetric {
  label: string
  value: string | number
  changeLabel: string
  tone?: 'up' | 'down' | 'neutral'
}

const alertTone = (count: number) => (count > 0 ? 'down' as const : 'neutral' as const)

/** The HRMS dashboard cards: the whole organization for admins, a person's own work for everyone else. */
function dashboardMetrics(summary: Summary, role: 'admin' | 'lead' | 'employee'): DashboardMetric[] {
  const admin = role === 'admin'
  const reviews = role !== 'employee'
  const n = (key: keyof Summary) => Number(summary[key] ?? 0)
  const workdays = `${n('monthly_working_days')} workdays @ ${n('daily_work_hours')}h`
  return [
    { label: 'Normal Tasks', value: n('normal_tasks'), changeLabel: admin ? 'Standard tasks tracked' : 'Your standard tasks' },
    { label: 'Recurring Tasks', value: n('recurring_tasks'), changeLabel: admin ? 'Scheduled recurring tasks' : 'Your recurring tasks' },
    { label: 'Inter-Team Tasks', value: n('interteam_tasks'), changeLabel: admin ? 'Sequential workflow tasks' : 'Your workflow tasks' },
    { label: 'All Tasks', value: n('total_tasks'), changeLabel: admin ? 'Total tasks tracked' : 'All your assigned tasks' },
    { label: 'In Progress', value: n('in_progress'), changeLabel: 'Currently active', tone: 'up' as const },
    { label: 'Overdue Tasks', value: n('overdue'), changeLabel: 'Past due date', tone: alertTone(n('overdue')) },
    { label: 'Completed Tasks', value: n('completed'), changeLabel: `${n('completion_rate')}% of ${admin ? 'all tracked' : 'your assigned'} tasks`, tone: 'up' as const },
    ...(reviews ? [{
      label: 'Review Pending', value: n('review_pending'),
      changeLabel: admin ? 'Awaiting your decision' : 'Team submissions awaiting review', tone: alertTone(n('review_pending')),
    }] : []),
    {
      label: 'Monthly Task Assigned', value: `${n('monthly_assigned_hours')} / ${n('monthly_working_hours')} hrs`,
      changeLabel: admin ? `${workdays} (${n('monthly_capacity_percentage')}%)` : `Out of ${n('monthly_working_hours')} hrs (${workdays})`,
    },
    ...(reviews ? [{
      label: 'Awaiting Department Approval', value: n('awaiting_department_approval'),
      changeLabel: 'Pending department requests', tone: alertTone(n('awaiting_department_approval')),
    }] : []),
    ...(admin ? [] : [{
      label: 'Awaiting Requirement Requests', value: n('awaiting_requirement_requests'),
      changeLabel: `${n('awaiting_internal_requests')} internal · ${n('awaiting_external_requests')} external`,
      tone: alertTone(n('awaiting_requirement_requests')),
    }]),
  ]
}

export default function TasksDashboardPage() {
  const user = useAuthStore((state) => state.user)
  const role = user?.role === 'EMPLOYEE' || user?.role === 'CONSULTANT' ? 'employee' : user?.role === 'TEAM_LEAD' ? 'lead' : 'admin'
  const isAdmin = role === 'admin'
  const dashState = useRemote(`task-dashboard-${user?.id ?? 'unknown'}`, async () => {
    const [report, session, attendance] = await Promise.all([
      isAdmin ? taskService.reportAdmin() : taskService.reportMine(),
      taskService.activeSession().catch(() => null),
      isAdmin ? null : attendanceService.myStatus().catch(() => null),
    ])
    return { summary: report.summary as Summary, session, attendance }
  })
  const data = dashState.data
  const checkedInAt = data?.attendance?.active_session?.clock_in_at

  return (
    <div className="task-form-typography space-y-5">
      {dashState.error && <div role="alert" className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
        <span>{dashState.error}</span><button type="button" onClick={() => void dashState.reload()} className="rounded-lg border border-rose-300 bg-white px-3 py-1 text-xs font-semibold">Retry</button>
      </div>}

      {checkedInAt && <WorkingBadge since={checkedInAt} />}
      {data && (
        <ActiveTaskBanner session={data.session} taskLink={isAdmin ? '/tasks/my' : '/me/tasks'} showIdle={!isAdmin} onChanged={dashState.reload} />
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {dashboardMetrics(data?.summary ?? {}, role).map((metric) => (
          <StatCard key={metric.label} label={metric.label} value={data ? metric.value : '—'} changeLabel={data ? metric.changeLabel : ''} tone={metric.tone} />
        ))}
      </div>

      <WeeklyTaskAllocationChart />

      <WorkTimelineChart />
    </div>
  )
}
