import { Building2 } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { DataState } from '@/components/analytics/DataState'
import { ExportButton } from '@/components/analytics/ExportButton'
import { Card } from '@/components/common/Card'
import { ChartCard } from '@/components/common/ChartCard'
import type { AnalyticsFilters } from '@/hooks/useAnalyticsFilters'
import { useRemote } from '@/hooks/useRemote'
import { analyticsService } from '@/services/analyticsService'
import { CHART_COLORS, chartScale, formatDuration } from '@/utils/analytics'

export function DepartmentsTab({ filters }: { filters: AnalyticsFilters }) {
  const { data, loading, error, reload } = useRemote(`dept:${filters.key}`, () => analyticsService.departments(filters.params), !filters.customIncomplete)
  const items = data?.items ?? []
  const sc = chartScale(Math.max(0, ...items.flatMap((d) => [d.avg_active_seconds, d.avg_idle_seconds])))
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><ExportButton kind="departments" query={filters.params} disabled={filters.customIncomplete} /></div>
      <DataState loading={loading} error={error} hasData={data !== null} onRetry={reload} empty={data !== null && items.length === 0}
        emptyIcon={Building2} emptyTitle="No departments to show" emptyDescription="Create departments and assign employees to compare them here.">
        <div className="space-y-4">
          <ChartCard demo={false} title="Average active vs idle time per employee" subtitle={`In ${sc.word}, for employees with activity data`}>
            <div className="h-64" data-testid="dept-chart">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={items.map((d) => ({ name: d.department_name, Active: sc.to(d.avg_active_seconds), Idle: sc.to(d.avg_idle_seconds) }))}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#6B7280' }} /><YAxis unit={sc.suffix} tick={{ fontSize: 12, fill: '#6B7280' }} />
                  <Tooltip formatter={(v) => sc.fmt(v)} /><Legend />
                  <Bar dataKey="Active" fill={CHART_COLORS.active} radius={[4, 4, 0, 0]} /><Bar dataKey="Idle" fill={CHART_COLORS.idle} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-left text-sm">
                <thead className="border-b border-line bg-slate-50 text-xs uppercase tracking-wide text-ink-muted">
                  <tr>
                    <th className="px-4 py-3 font-medium">Department</th><th className="px-4 py-3 font-medium">Employees</th>
                    <th className="px-4 py-3 font-medium">Total attendance</th><th className="px-4 py-3 font-medium">Avg active</th>
                    <th className="px-4 py-3 font-medium">Avg idle</th><th className="px-4 py-3 font-medium">Top applications</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {items.map((d) => (
                    <tr key={d.department_id ?? 'none'} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-medium text-ink">{d.department_name}</td>
                      <td className="px-4 py-3 tabular-nums">{d.employee_count}</td>
                      <td className="px-4 py-3 tabular-nums">{formatDuration(d.attendance_seconds)}</td>
                      <td className="px-4 py-3 tabular-nums">{d.employees_with_activity ? formatDuration(d.avg_active_seconds) : '—'}</td>
                      <td className="px-4 py-3 tabular-nums">{d.employees_with_activity ? formatDuration(d.avg_idle_seconds) : '—'}</td>
                      <td className="px-4 py-3 text-ink-muted">{d.top_apps.length ? d.top_apps.map((a) => `${a.app_name} (${formatDuration(a.seconds)})`).join(', ') : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <p className="text-xs text-ink-muted">Averages are per employee who has recorded activity in the period; a dash means nobody in the department has any.</p>
        </div>
      </DataState>
    </div>
  )
}
