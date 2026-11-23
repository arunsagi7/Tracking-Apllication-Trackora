import { Hourglass } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { DataState } from '@/components/analytics/DataState'
import { ExportButton } from '@/components/analytics/ExportButton'
import { Card } from '@/components/common/Card'
import { ChartCard } from '@/components/common/ChartCard'
import { StatCard } from '@/components/common/StatCard'
import type { AnalyticsFilters } from '@/hooks/useAnalyticsFilters'
import { useRemote } from '@/hooks/useRemote'
import { analyticsService } from '@/services/analyticsService'
import { CHART_COLORS, chartScale, formatBucket, formatDuration } from '@/utils/analytics'

export function IdleTab({ filters }: { filters: AnalyticsFilters }) {
  const { data, loading, error, reload } = useRemote(`idle:${filters.key}`, () => analyticsService.idle(filters.params), !filters.customIncomplete)
  const sc = chartScale(Math.max(0, ...(data?.daily ?? []).map((d) => d.idle_seconds)))
  const empty = data !== null && data.periods === 0 && data.active_seconds === 0
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><ExportButton kind="idle" query={filters.params} disabled={filters.customIncomplete} /></div>
      <DataState loading={loading} error={error} hasData={data !== null} onRetry={reload} empty={empty} emptyIcon={Hourglass}
        emptyTitle="No idle time recorded" emptyDescription="Idle time comes from the desktop app. Nothing was recorded for this selection.">
        {data && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard demo={false} icon={Hourglass} label="Total idle duration" value={formatDuration(data.total_idle_seconds)} />
              <StatCard demo={false} icon={Hourglass} label="Average idle period" value={formatDuration(data.avg_period_seconds)} hint="Total idle ÷ number of idle periods" />
              <StatCard demo={false} icon={Hourglass} label="Idle periods" value={String(data.periods)} />
              <StatCard demo={false} icon={Hourglass} label="Longest idle period" value={formatDuration(data.longest_period_seconds)} />
            </div>
            <ChartCard demo={false} title="Daily idle trend" subtitle={`Idle time per day, in ${sc.word}`}>
              <div className="h-64" data-testid="idle-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.daily.map((d) => ({ day: formatBucket(d.date, 'day'), value: sc.to(d.idle_seconds) }))}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" vertical={false} />
                    <XAxis dataKey="day" tick={{ fontSize: 12, fill: '#6B7280' }} />
                    <YAxis unit={sc.suffix} tick={{ fontSize: 12, fill: '#6B7280' }} />
                    <Tooltip formatter={(v) => sc.fmt(v)} />
                    <Bar dataKey="value" name="Idle" fill={CHART_COLORS.idle} radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartCard>
            <Card>
              <div className="border-b border-line px-5 py-4"><h2 className="text-base font-semibold text-ink">Employees with the most idle time</h2></div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="border-b border-line bg-slate-50 text-xs uppercase tracking-wide text-ink-muted">
                    <tr><th className="px-4 py-3 font-medium">Employee</th><th className="px-4 py-3 font-medium">Department</th><th className="px-4 py-3 font-medium">Idle</th><th className="px-4 py-3 font-medium">Periods</th><th className="px-4 py-3 font-medium">Longest</th></tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.employees.map((e) => (
                      <tr key={e.employee_id}>
                        <td className="px-4 py-3"><span className="font-medium text-ink">{e.employee_name}</span> <span className="text-ink-muted">{e.employee_code}</span></td>
                        <td className="px-4 py-3 text-ink-muted">{e.department_name ?? '—'}</td>
                        <td className="px-4 py-3 tabular-nums">{formatDuration(e.idle_seconds)}</td>
                        <td className="px-4 py-3 tabular-nums">{e.periods}</td>
                        <td className="px-4 py-3 tabular-nums">{formatDuration(e.longest_seconds)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <p className="text-xs text-ink-muted">Idle means no keyboard or mouse use past the idle threshold (5 minutes by default). It says nothing about what was on screen.</p>
          </div>
        )}
      </DataState>
    </div>
  )
}
