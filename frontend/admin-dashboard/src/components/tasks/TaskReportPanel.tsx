import { Card } from '@/components/common/Card'
import { TaskStatusBadge } from '@/components/tasks/TaskStatusBadge'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { formatHours } from '@/utils/task'

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <Card className="px-4 py-3">
      <p className="text-xs text-ink-faint">{label}</p>
      <p className="mt-1 text-xl font-semibold text-ink">{value}</p>
    </Card>
  )
}

export function TaskReportPanel() {
  const { data, loading, error } = useRemote('task-report-admin', () => taskService.reportAdmin())

  if (loading && !data) return <Card className="px-6 py-10 text-center text-sm text-ink-muted">Loading report…</Card>
  if (error || !data) return <Card className="px-6 py-10 text-center text-sm text-rose-600">{error ?? 'No data'}</Card>

  const s = data.summary
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Kpi label="Total tasks" value={String(s.total_tasks)} />
        <Kpi label="Completed" value={String(s.completed)} />
        <Kpi label="Completion" value={`${s.completion_rate}%`} />
        <Kpi label="Overdue" value={String(s.overdue)} />
        <Kpi label="Total hours" value={formatHours(s.total_hours)} />
        <Kpi label="Avg rating" value={s.avg_rating != null ? `${s.avg_rating}/5` : '—'} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <div className="border-b border-line px-5 py-3"><h3 className="text-sm font-semibold text-ink">By status</h3></div>
          <div className="divide-y divide-line">
            {data.by_status.length === 0 ? (
              <p className="px-5 py-4 text-sm text-ink-faint">No data.</p>
            ) : (
              data.by_status.map((b) => (
                <div key={b.status} className="flex items-center justify-between px-5 py-2.5 text-sm">
                  <TaskStatusBadge status={b.status} />
                  <span className="text-ink">{b.count}</span>
                </div>
              ))
            )}
          </div>
        </Card>

        <Card>
          <div className="border-b border-line px-5 py-3"><h3 className="text-sm font-semibold text-ink">By employee</h3></div>
          <div className="divide-y divide-line">
            {data.by_employee.length === 0 ? (
              <p className="px-5 py-4 text-sm text-ink-faint">No data.</p>
            ) : (
              data.by_employee.map((e) => (
                <div key={e.code} className="flex items-center justify-between px-5 py-2.5 text-sm">
                  <div>
                    <p className="text-ink">{e.name}</p>
                    <p className="text-xs text-ink-faint">{e.code}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-ink">{e.count} tasks</p>
                    <p className="text-xs text-ink-faint">{formatHours(e.hours)}</p>
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>

        <Card>
          <div className="border-b border-line px-5 py-3"><h3 className="text-sm font-semibold text-ink">By department</h3></div>
          <div className="divide-y divide-line">
            {data.by_department.length === 0 ? (
              <p className="px-5 py-4 text-sm text-ink-faint">No data.</p>
            ) : (
              data.by_department.map((d) => (
                <div key={d.name} className="flex items-center justify-between px-5 py-2.5 text-sm">
                  <span className="text-ink">{d.name}</span>
                  <div className="text-right">
                    <p className="text-ink">{d.count} tasks</p>
                    <p className="text-xs text-ink-faint">{formatHours(d.hours)}</p>
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>
    </div>
  )
}
