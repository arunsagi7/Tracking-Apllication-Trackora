import { Activity, Coffee, Hourglass, Timer, UserCheck, Users, UsersRound } from 'lucide-react'
import { DataState } from '@/components/analytics/DataState'
import { ProductivityTower } from '@/components/analytics/ProductivityTower'
import { Card } from '@/components/common/Card'
import { StatCard } from '@/components/common/StatCard'
import type { AnalyticsFilters } from '@/hooks/useAnalyticsFilters'
import { useRemote } from '@/hooks/useRemote'
import { analyticsService } from '@/services/analyticsService'
import { formatDuration } from '@/utils/analytics'

function Group({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-baseline gap-x-2">
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        <p className="text-xs text-ink-muted">{note}</p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">{children}</div>
    </div>
  )
}

export function OverviewTab({ filters }: { filters: AnalyticsFilters }) {
  const enabled = !filters.customIncomplete
  const overview = useRemote(`ov:${filters.key}`, () => analyticsService.overview(filters.params), enabled)
  const trend = useRemote(`ovt:${filters.key}`, () => analyticsService.trends(filters.params, 'day'), enabled)
  const apps = useRemote(`ovapps:${filters.key}`, () => analyticsService.apps(filters.params), enabled)
  const depts = useRemote(`ovdepts:${filters.key}`, () => analyticsService.departments(filters.params), enabled)
  const o = overview.data
  const noActivity = o !== null && o.employees_with_activity === 0 && o.attendance_seconds === 0

  return (
    <div className="w-full">
      <DataState loading={overview.loading} error={overview.error} hasData={o !== null} onRetry={overview.reload}>
        {o !== null && !noActivity && (
          <ProductivityTower
            overview={o}
            trendPoints={trend.data?.points ?? []}
            appsData={apps.data}
            departments={depts.data?.items ?? null}
            loading={trend.loading}
            error={trend.error}
            onRetry={trend.reload}
          />
        )}

        {o && (
          <div className="mx-auto w-full max-w-[1400px] space-y-6 px-4 py-8 sm:px-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line pb-3">
              <div>
                <h2 className="text-base font-semibold text-ink">Detailed Metrics & Measurement Breakdown</h2>
                <p className="text-xs text-ink-muted">Granular metrics recorded by desktop clients and clock-in attendance sessions.</p>
              </div>
            </div>

            <Group title="People" note="Employees in your scope right now">
              <StatCard demo={false} icon={Users} label="Total employees" value={String(o.total_employees)} hint="Active and on-leave employees" />
              <StatCard demo={false} icon={UserCheck} label="Currently working" value={String(o.working_now)}
                hint={o.on_break_now ? `${o.on_break_now} more on a break` : 'Clocked in, not on a break'} />
            </Group>
            <Group title="Attendance" note="Time clocked in, minus breaks. From clock-in / clock-out.">
              <StatCard demo={false} icon={Timer} label="Total working hours (attendance)" value={formatDuration(o.attendance_seconds)} hint="Not the same as active computer time" />
              <StatCard demo={false} icon={Coffee} label="Break duration" value={formatDuration(o.break_seconds)} hint="Time on breaks" />
            </Group>
            <Group title="Computer activity" note={`Recorded by the desktop app for ${o.employees_with_activity} employee(s) with data.`}>
              <StatCard demo={false} icon={Activity} label="Total active time" value={formatDuration(o.active_seconds)} hint="Keyboard or mouse in use" />
              <StatCard demo={false} icon={Hourglass} label="Total idle time" value={formatDuration(o.idle_seconds)} hint="No input past the idle threshold" />
              <StatCard demo={false} icon={UsersRound} label="Average active time" value={formatDuration(o.avg_active_seconds)} hint="Per employee with activity data" />
              <StatCard demo={false} icon={UsersRound} label="Average idle time" value={formatDuration(o.avg_idle_seconds)} hint="Per employee with activity data" />
            </Group>
            {noActivity && (
              <p className="text-sm text-ink-muted">No attendance or activity was recorded for this selection. Figures stay at zero rather than being estimated.</p>
            )}
            <Card className="p-5">
              <h2 className="text-sm font-semibold text-ink">How these measurements differ</h2>
              <dl className="mt-3 grid gap-3 text-sm md:grid-cols-2">
                {(['attendance', 'active', 'idle', 'break', 'gap'] as const).map((k) => (
                  <div key={k}>
                    <dt className="font-medium capitalize text-ink">{k === 'gap' ? 'Why they do not add up' : k}</dt>
                    <dd className="text-ink-muted">{o.definitions[k]}</dd>
                  </div>
                ))}
              </dl>
            </Card>
          </div>
        )}
      </DataState>
    </div>
  )
}
