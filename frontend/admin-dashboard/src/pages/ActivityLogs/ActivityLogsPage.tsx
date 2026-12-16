import { Globe, ScrollText } from 'lucide-react'
import { useState } from 'react'
import { ActivityTimelineList } from '@/components/activity/ActivityTimelineList'
import { AppWebsiteList } from '@/components/activity/AppWebsiteList'
import { UsageBars } from '@/components/activity/UsageBars'
import { DataState } from '@/components/analytics/DataState'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { Modal } from '@/components/common/Modal'
import { PageHeader } from '@/components/common/PageHeader'
import { useRemote } from '@/hooks/useRemote'
import { activityService } from '@/services/activityService'
import { formatDuration, presetRange, type Preset } from '@/utils/analytics'
import { appDisplayName } from '@/utils/appNames'
import type { ReportRow } from '@/types/activity'

const RANGES: { value: Preset; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
]
const MAX_ROWS = 200

/** Day-by-day record of application and idle time per employee, from the activity events the desktop app uploads. */
export default function ActivityLogsPage() {
  const [range, setRange] = useState<Preset>('7d')
  const report = useRemote(`activity-log:${range}`, () => activityService.report(presetRange(range, '', '')))
  const websites = useRemote(`activity-websites:${range}`, () => activityService.websites(presetRange(range, '', '')))
  const rows = report.data?.rows ?? []
  const shown = rows.slice(0, MAX_ROWS)
  const [detail, setDetail] = useState<ReportRow | null>(null)

  return (
    <>
      <PageHeader
        title="Activity Logs"
        description="Application, website and idle time per employee and day, recorded only while an employee is clocked in."
        actions={
          <label className="flex items-center gap-2 text-sm text-ink-muted">
            Period
            <select value={range} onChange={(e) => setRange(e.target.value as Preset)}
              className="rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink">
              {RANGES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </label>
        }
      />
      <div className="mb-6">
        {websites.error ? (
          <p role="alert" className="rounded-lg border border-line bg-white px-5 py-4 text-sm text-ink-muted">Websites could not be loaded: {websites.error}</p>
        ) : (
          <UsageBars
            title="Websites"
            description="Time on each website in Chrome, Edge, Firefox, Brave and Opera. Only the domain is recorded, never the full address or page."
            icon={Globe}
            items={(websites.data?.websites ?? []).map((w) => ({
              label: w.domain,
              seconds: w.total_seconds,
              detail: `${w.employees} ${w.employees === 1 ? 'employee' : 'employees'}${w.browsers?.length ? ` · ${w.browsers.map(appDisplayName).join(', ')}` : ''}`,
            }))}
            emptyText={websites.loading ? 'Loading websites…' : 'No website time recorded for this period.'}
          />
        )}
      </div>
      <DataState loading={report.loading} error={report.error} hasData={report.data !== null} onRetry={report.reload}
        empty={report.data !== null && rows.length === 0} emptyIcon={ScrollText} emptyTitle="No activity recorded"
        emptyDescription="No employee uploaded activity for this period. Activity appears after an employee clocks in and accepts the monitoring policy.">
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-ink-muted">
                <tr>
                  {['Date', 'Employee', 'Department', 'Active', 'Idle', 'Applications & websites', ''].map((h) => (
                    <th key={h} scope="col" className="px-5 py-3 font-medium">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {shown.map((r) => (
                  <tr key={`${r.employee_id}-${r.date}`} className="hover:bg-slate-50/60">
                    <td className="whitespace-nowrap px-5 py-3.5 text-ink-muted">{r.date}</td>
                    <td className="px-5 py-3.5">
                      <p className="font-medium text-ink">{r.employee_name}</p>
                      <p className="text-xs text-ink-muted">{r.employee_code}</p>
                    </td>
                    <td className="px-5 py-3.5 text-ink-muted">{r.department_name ?? '—'}</td>
                    <td className="whitespace-nowrap px-5 py-3.5 tabular-nums text-ink">{formatDuration(r.active_seconds)}</td>
                    <td className="whitespace-nowrap px-5 py-3.5 tabular-nums text-ink">{formatDuration(r.idle_seconds)}</td>
                    <td className="px-5 py-3.5 text-ink-muted">
                      {r.apps.length === 0 ? '—' : (
                        <ul className="space-y-1">
                          {r.apps.slice(0, 3).map((a) => (
                            <li key={a.app_name}>
                              <span className="text-ink">{appDisplayName(a.app_name)}</span> {formatDuration(a.seconds)}
                              {(a.websites?.length ?? 0) > 0 && (
                                <span className="ml-1.5 inline-flex flex-wrap gap-1 align-middle">
                                  {a.websites!.slice(0, 3).map((w) => (
                                    <span key={w.domain} className="rounded-full bg-sky-50 px-2 py-0.5 text-xs text-sky-700">
                                      {w.domain} {formatDuration(w.seconds)}
                                    </span>
                                  ))}
                                  {a.websites!.length > 3 && <span className="text-xs text-ink-faint">+{a.websites!.length - 3} more</span>}
                                </span>
                              )}
                            </li>
                          ))}
                          {r.apps.length > 3 && <li className="text-xs text-ink-faint">+{r.apps.length - 3} more apps</li>}
                        </ul>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <Button variant="secondary" onClick={() => setDetail(r)} aria-label={`Details for ${r.employee_name} on ${r.date}`}>Details</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > MAX_ROWS && (
            <p className="border-t border-line px-5 py-3 text-xs text-ink-muted">Showing the first {MAX_ROWS} of {rows.length} rows. Choose a shorter period to see the rest.</p>
          )}
        </Card>
      </DataState>
      {detail && <DayDetailModal row={detail} onClose={() => setDetail(null)} />}
    </>
  )
}

/** One employee's day: every application with the websites used in each browser, and the timeline. */
function DayDetailModal({ row, onClose }: { row: ReportRow; onClose: () => void }) {
  const timeline = useRemote(`activity-timeline:${row.employee_id}:${row.date}`, () =>
    activityService.timeline({ employee_id: row.employee_id, day: row.date }))
  return (
    <Modal title={`${row.employee_name} · ${row.date}`} description={`Active ${formatDuration(row.active_seconds)} · Idle ${formatDuration(row.idle_seconds)}`} onClose={onClose}>
      <div className="space-y-6 px-6 py-5">
        <section>
          <h3 className="mb-3 text-sm font-semibold text-ink">Applications &amp; websites</h3>
          <AppWebsiteList
            apps={row.apps.map((a) => ({ app_name: a.app_name, seconds: a.seconds, websites: a.websites ?? [] }))}
            emptyText="No application time recorded on this day."
          />
        </section>
        <section>
          <h3 className="mb-3 text-sm font-semibold text-ink">Timeline</h3>
          {timeline.error ? (
            <p role="alert" className="text-sm text-rose-600">{timeline.error}</p>
          ) : timeline.data ? (
            <ActivityTimelineList timeline={timeline.data} />
          ) : (
            <p className="text-sm text-ink-muted">Loading timeline…</p>
          )}
        </section>
      </div>
    </Modal>
  )
}
