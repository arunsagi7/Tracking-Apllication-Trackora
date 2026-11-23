import { BarChart3 } from 'lucide-react'
import { useState } from 'react'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { DataState } from '@/components/analytics/DataState'
import { ExportButton } from '@/components/analytics/ExportButton'
import { ChartCard } from '@/components/common/ChartCard'
import type { AnalyticsFilters } from '@/hooks/useAnalyticsFilters'
import { useRemote } from '@/hooks/useRemote'
import { analyticsService } from '@/services/analyticsService'
import type { Granularity } from '@/types/analytics'
import { CHART_COLORS, chartScale, formatBucket } from '@/utils/analytics'

const LABELS: Record<Granularity, string> = { day: 'Daily', week: 'Weekly', month: 'Monthly' }
const axis = { fontSize: 12, fill: '#6B7280' }
const grid = <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" vertical={false} />

export function TrendsTab({ filters }: { filters: AnalyticsFilters }) {
  const [granularity, setGranularity] = useState<Granularity>('day')
  const { data, loading, error, reload } = useRemote(`trend:${granularity}:${filters.key}`, () => analyticsService.trends(filters.params, granularity), !filters.customIncomplete)
  const maxSeconds = Math.max(0, ...(data?.points ?? []).flatMap((p) => [p.attendance_seconds, p.active_seconds, p.idle_seconds, p.app_seconds]))
  const sc = chartScale(maxSeconds)
  const points = (data?.points ?? []).map((p) => ({
    label: formatBucket(p.bucket, granularity), Attendance: sc.to(p.attendance_seconds), Active: sc.to(p.active_seconds), Idle: sc.to(p.idle_seconds),
  }))
  const appPoints = (data?.app_points ?? []).map((p) => ({ label: formatBucket(p.bucket, granularity), ...Object.fromEntries(Object.entries(p.apps).map(([k, v]) => [k, sc.to(v)])), Other: sc.to(p.other_seconds) }))
  const tip = <Tooltip formatter={(v) => sc.fmt(v)} />

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Report period" className="inline-flex overflow-hidden rounded-lg border border-line bg-white shadow-card">
          {(Object.keys(LABELS) as Granularity[]).map((g) => (
            <button key={g} type="button" aria-pressed={g === granularity} onClick={() => setGranularity(g)}
              className={`px-4 py-2 text-sm font-medium ${g === granularity ? 'bg-brand-600 text-white' : 'text-ink hover:bg-slate-50'}`}>{LABELS[g]}</button>
          ))}
        </div>
        <ExportButton kind="trends" query={filters.params} granularity={granularity} disabled={filters.customIncomplete} />
      </div>
      <DataState loading={loading} error={error} hasData={data !== null} onRetry={reload} empty={data !== null && data.points.length === 0}
        emptyIcon={BarChart3} emptyTitle="No data to chart" emptyDescription="Trends appear after employees have clocked in or the desktop app has recorded activity.">
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <ChartCard demo={false} title={`${LABELS[granularity]} active time`} subtitle="Keyboard or mouse in use">
            <div className="h-64" data-testid="trend-active">
              <ResponsiveContainer width="100%" height="100%"><AreaChart data={points}>{grid}<XAxis dataKey="label" tick={axis} /><YAxis unit={sc.suffix} tick={axis} />{tip}
                <Area type="monotone" dataKey="Active" stroke={CHART_COLORS.active} fill={CHART_COLORS.active} fillOpacity={0.2} /></AreaChart></ResponsiveContainer>
            </div>
          </ChartCard>
          <ChartCard demo={false} title={`${LABELS[granularity]} idle time`} subtitle="No input past the idle threshold">
            <div className="h-64" data-testid="trend-idle">
              <ResponsiveContainer width="100%" height="100%"><AreaChart data={points}>{grid}<XAxis dataKey="label" tick={axis} /><YAxis unit={sc.suffix} tick={axis} />{tip}
                <Area type="monotone" dataKey="Idle" stroke={CHART_COLORS.idle} fill={CHART_COLORS.idle} fillOpacity={0.2} /></AreaChart></ResponsiveContainer>
            </div>
          </ChartCard>
          <ChartCard demo={false} title={`${LABELS[granularity]} attendance`} subtitle="Clocked-in time, minus breaks">
            <div className="h-64" data-testid="trend-attendance">
              <ResponsiveContainer width="100%" height="100%"><LineChart data={points}>{grid}<XAxis dataKey="label" tick={axis} /><YAxis unit={sc.suffix} tick={axis} />{tip}
                <Line type="monotone" dataKey="Attendance" stroke={CHART_COLORS.attendance} strokeWidth={2} dot /></LineChart></ResponsiveContainer>
            </div>
          </ChartCard>
          <ChartCard demo={false} title={`${LABELS[granularity]} application usage`} subtitle="Top applications per period">
            <div className="h-64" data-testid="trend-apps">
              {appPoints.length === 0 ? <p className="py-20 text-center text-sm text-ink-muted">No application usage recorded.</p> : (
                <ResponsiveContainer width="100%" height="100%"><BarChart data={appPoints}>{grid}<XAxis dataKey="label" tick={axis} /><YAxis unit={sc.suffix} tick={axis} />{tip}<Legend />
                  {(data?.top_apps ?? []).map((a, i) => <Bar key={a} dataKey={a} stackId="apps" fill={CHART_COLORS.apps[i % CHART_COLORS.apps.length]} />)}
                  <Bar dataKey="Other" stackId="apps" fill={CHART_COLORS.other} /></BarChart></ResponsiveContainer>
              )}
            </div>
          </ChartCard>
        </div>
        <p className="mt-2 text-xs text-ink-muted">Weeks start on Monday. Attendance, active and idle time are separate measurements and are not expected to add up.</p>
      </DataState>
    </div>
  )
}
