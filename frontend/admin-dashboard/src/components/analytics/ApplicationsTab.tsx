import { LayoutGrid } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { CategoryManager } from '@/components/analytics/CategoryManager'
import { DataState } from '@/components/analytics/DataState'
import { ExportButton } from '@/components/analytics/ExportButton'
import { Card } from '@/components/common/Card'
import { ChartCard } from '@/components/common/ChartCard'
import type { AnalyticsFilters } from '@/hooks/useAnalyticsFilters'
import { useRemote } from '@/hooks/useRemote'
import { analyticsService } from '@/services/analyticsService'
import { CHART_COLORS, chartScale, formatDuration } from '@/utils/analytics'

export function ApplicationsTab({ filters, canEditCategories }: { filters: AnalyticsFilters; canEditCategories: boolean }) {
  const { data, loading, error, reload } = useRemote(`apps:${filters.key}`, () => analyticsService.apps(filters.params), !filters.customIncomplete)
  const apps = data?.apps ?? []
  const top = apps.slice(0, 10)
  const sc = chartScale(Math.max(0, ...top.map((a) => a.total_seconds)))
  const pieTop = apps.slice(0, 8)
  const otherSeconds = apps.slice(8).reduce((s, a) => s + a.total_seconds, 0)
  const pie = [...pieTop.map((a) => ({ name: a.app_name, value: a.total_seconds })), ...(otherSeconds ? [{ name: 'Other', value: otherSeconds }] : [])]

  return (
    <div className="space-y-4">
      <div className="flex justify-end"><ExportButton kind="apps" query={filters.params} disabled={filters.customIncomplete} /></div>
      <DataState loading={loading} error={error} hasData={data !== null} onRetry={reload} empty={data !== null && apps.length === 0}
        emptyIcon={LayoutGrid} emptyTitle="No application usage recorded"
        emptyDescription="Application usage appears once employees clock in with the desktop app and accept the monitoring policy.">
        {data && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
              <ChartCard demo={false} className="xl:col-span-3" title="Top applications" subtitle={`Recorded foreground application time, in ${sc.word}`}>
                <div className="h-72" data-testid="apps-bar-chart">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart layout="vertical" data={top.map((a) => ({ name: a.app_name, value: sc.to(a.total_seconds) }))} margin={{ left: 16 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" horizontal={false} />
                      <XAxis type="number" unit={sc.suffix} tick={{ fontSize: 12, fill: '#6B7280' }} />
                      <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 12, fill: '#6B7280' }} />
                      <Tooltip formatter={(v) => sc.fmt(v)} />
                      <Bar dataKey="value" name="Usage" fill={CHART_COLORS.attendance} radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </ChartCard>
              <ChartCard demo={false} className="xl:col-span-2" title="Usage distribution" subtitle="Share of recorded application time">
                <div className="h-72" data-testid="apps-pie-chart">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={pie} dataKey="value" nameKey="name" innerRadius={55} outerRadius={95} paddingAngle={2}>
                        {pie.map((p, i) => <Cell key={p.name} fill={p.name === 'Other' ? CHART_COLORS.other : CHART_COLORS.apps[i % CHART_COLORS.apps.length]} />)}
                      </Pie>
                      <Tooltip formatter={(v) => formatDuration(Number(v))} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </ChartCard>
            </div>
            <Card>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead className="border-b border-line bg-slate-50 text-xs uppercase tracking-wide text-ink-muted">
                    <tr>
                      <th className="px-4 py-3 font-medium">Application</th><th className="px-4 py-3 font-medium">Category</th>
                      <th className="px-4 py-3 font-medium">Total usage</th><th className="px-4 py-3 font-medium" title="Percentage of all recorded application time in this selection">% of recorded time</th>
                      <th className="px-4 py-3 font-medium" title="Number of usage records. A long stretch is saved in 5-minute pieces.">Usage sessions</th><th className="px-4 py-3 font-medium">Employees</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {apps.map((a) => (
                      <tr key={a.app_name} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-medium text-ink">{a.app_name}</td>
                        <td className="px-4 py-3 text-ink-muted">{a.category ?? 'Uncategorized'}</td>
                        <td className="px-4 py-3 tabular-nums">{formatDuration(a.total_seconds)}</td>
                        <td className="px-4 py-3 tabular-nums">{a.percent}%</td>
                        <td className="px-4 py-3 tabular-nums">{a.sessions}</td>
                        <td className="px-4 py-3 tabular-nums">{a.employees}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        )}
      </DataState>
      <CategoryManager canEdit={canEditCategories} appNames={apps.map((a) => a.app_name)} onChanged={reload} />
    </div>
  )
}
