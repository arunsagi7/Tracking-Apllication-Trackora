import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { DataState } from '@/components/analytics/DataState'
import { Modal } from '@/components/common/Modal'
import type { AnalyticsFilters } from '@/hooks/useAnalyticsFilters'
import { useRemote } from '@/hooks/useRemote'
import { analyticsService } from '@/services/analyticsService'
import { CHART_COLORS, chartScale, formatBucket, formatDuration } from '@/utils/analytics'

export function EmployeeDetailModal({ employeeId, filters, onClose }: { employeeId: string; filters: AnalyticsFilters; onClose: () => void }) {
  const { data, loading, error, reload } = useRemote(`empd:${employeeId}:${filters.key}`, () => analyticsService.employee(employeeId, filters.params))
  const e = data?.employee
  const sc = chartScale(Math.max(0, ...(data?.days ?? []).flatMap((d) => [d.attendance_seconds, d.active_seconds, d.idle_seconds])))
  return (
    <Modal title={e?.employee_name ?? 'Employee details'} description={e ? `${e.employee_code} · ${e.department_name ?? 'No department'}` : undefined} onClose={onClose}>
      <div className="space-y-5 p-6">
        <DataState loading={loading} error={error} hasData={data !== null} onRetry={reload}>
          {data && e && (
            <>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[['Attendance', e.attendance_seconds], ['Active', e.active_seconds], ['Idle', e.idle_seconds], ['Break', e.break_seconds]].map(([l, v]) => (
                  <div key={l as string} className="rounded-xl bg-slate-50 p-3">
                    <dt className="text-xs text-ink-muted">{l}</dt>
                    <dd className="text-lg font-semibold text-ink">{formatDuration(v as number)}</dd>
                  </div>
                ))}
              </dl>
              {data.days.length === 0 ? (
                <p className="text-sm text-ink-muted">No attendance or activity recorded in this period.</p>
              ) : (
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.days.map((d) => ({ day: formatBucket(d.date, 'day'), Attendance: sc.to(d.attendance_seconds), Active: sc.to(d.active_seconds), Idle: sc.to(d.idle_seconds) }))}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" vertical={false} />
                      <XAxis dataKey="day" tick={{ fontSize: 12, fill: '#6B7280' }} />
                      <YAxis tick={{ fontSize: 12, fill: '#6B7280' }} unit={sc.suffix} />
                      <Tooltip formatter={(v) => sc.fmt(v)} />
                      <Legend />
                      <Bar dataKey="Attendance" fill={CHART_COLORS.attendance} radius={[4, 4, 0, 0]} />
                      <Bar dataKey="Active" fill={CHART_COLORS.active} radius={[4, 4, 0, 0]} />
                      <Bar dataKey="Idle" fill={CHART_COLORS.idle} radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
              <div>
                <h3 className="text-sm font-semibold text-ink">Applications</h3>
                {data.apps.length === 0 ? (
                  <p className="mt-1 text-sm text-ink-muted">No application usage recorded.</p>
                ) : (
                  <table className="mt-2 w-full text-left text-sm">
                    <thead className="text-xs uppercase text-ink-muted"><tr><th className="py-1 font-medium">Application</th><th className="py-1 font-medium">Time</th><th className="py-1 font-medium">Share</th></tr></thead>
                    <tbody className="divide-y divide-line">
                      {data.apps.slice(0, 8).map((a) => (
                        <tr key={a.app_name}><td className="py-1.5">{a.app_name}</td><td className="py-1.5 tabular-nums">{formatDuration(a.total_seconds)}</td><td className="py-1.5 tabular-nums">{a.percent}%</td></tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}
        </DataState>
      </div>
    </Modal>
  )
}
