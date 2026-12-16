import { AppWindow, Clock, Coffee, History } from 'lucide-react'
import { useState } from 'react'
import { ActivityTimelineList } from '@/components/activity/ActivityTimelineList'
import { IdleRequestDialog } from '@/components/activity/IdleRequestDialog'
import { IdleStatusBadge } from '@/components/activity/IdleStatusBadge'
import { AppWebsiteList } from '@/components/activity/AppWebsiteList'
import { DataState } from '@/components/analytics/DataState'
import { Card } from '@/components/common/Card'
import { PageHeader } from '@/components/common/PageHeader'
import { useRemote } from '@/hooks/useRemote'
import { activityService } from '@/services/activityService'
import { meService } from '@/services/meService'
import { formatDuration, isoDate, presetRange, type Preset } from '@/utils/analytics'

const RANGES: { value: Preset; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
]

/** The employee's OWN activity: active/idle time, applications with the websites used in each browser, and a day timeline. */
export default function MyActivityPage() {
  const [range, setRange] = useState<Preset>('today')
  const [day, setDay] = useState(() => isoDate(new Date()))
  const summary = useRemote(`my-activity:${range}`, () => meService.activitySummary(presetRange(range, '', '')))
  const timeline = useRemote(`my-timeline:${day}`, () => activityService.timeline({ day }))
  const requests = useRemote('my-idle-requests', () => activityService.myIdleRequests())
  const [asking, setAsking] = useState<{ clientEventId: string; seconds: number } | null>(null)
  const [sent, setSent] = useState(false)
  const data = summary.data
  const total = (data?.total_active_seconds ?? 0) + (data?.total_idle_seconds ?? 0)

  return (
    <>
      <PageHeader
        title="Activity"
        description="What Trackora recorded while you were clocked in: active and idle time, applications, and the websites (domain only) you used in each browser."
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

      <DataState loading={summary.loading} error={summary.error} hasData={data !== null} onRetry={summary.reload} empty={false}>
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            { label: 'Active', value: formatDuration(data?.total_active_seconds ?? 0), icon: Clock, tone: 'text-emerald-700' },
            { label: 'Idle', value: formatDuration(data?.total_idle_seconds ?? 0), icon: Coffee, tone: 'text-amber-700' },
            {
              label: 'Active share',
              value: total ? `${Math.round(((data?.total_active_seconds ?? 0) / total) * 100)}%` : '—',
              icon: History,
              tone: 'text-ink',
            },
          ].map((k) => (
            <Card key={k.label} className="flex items-center gap-3 px-4 py-3">
              <k.icon size={18} className="text-ink-faint" aria-hidden />
              <div>
                <p className="text-xs text-ink-faint">{k.label}</p>
                <p className={`text-xl font-semibold ${k.tone}`}>{k.value}</p>
              </div>
            </Card>
          ))}
        </div>

        <Card className="mt-6 p-5">
          <div className="mb-4 flex items-start gap-3">
            <span className="rounded-lg bg-slate-100 p-2 text-ink-muted"><AppWindow className="h-4 w-4" aria-hidden /></span>
            <div>
              <h2 className="text-sm font-semibold text-ink">Applications &amp; websites</h2>
              <p className="text-xs text-ink-muted">Open a browser to see the websites you used in it. Only the domain is recorded, never the full address.</p>
            </div>
          </div>
          <AppWebsiteList
            apps={(data?.apps ?? []).map((a) => ({ app_name: a.app_name, seconds: a.total_seconds, websites: (a.websites ?? []).map((w) => ({ domain: w.domain, seconds: w.total_seconds })) }))}
            emptyText="No application time recorded for this period."
          />
        </Card>
      </DataState>

      <Card className="mt-6 p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-ink">Timeline</h2>
          <label className="flex items-center gap-2 text-sm text-ink-muted">
            Day
            <input type="date" value={day} max={isoDate(new Date())} onChange={(e) => e.target.value && setDay(e.target.value)}
              className="rounded-lg border border-line bg-white px-3 py-1.5 text-sm text-ink" />
          </label>
        </div>
        {timeline.error ? (
          <p role="alert" className="text-sm text-rose-600">{timeline.error}</p>
        ) : timeline.data ? (
          <ActivityTimelineList
            timeline={timeline.data}
            onRequestIdle={(e) => e.clientEventId && setAsking({ clientEventId: e.clientEventId, seconds: e.seconds })}
          />
        ) : (
          <p className="text-sm text-ink-muted">Loading timeline…</p>
        )}
        {sent && <p role="status" className="mt-3 text-sm text-emerald-700">Sent to your admin for approval. The time stays idle until they approve it.</p>}
      </Card>

      <Card className="mt-6 p-5">
        <h2 className="text-sm font-semibold text-ink">My idle-time requests</h2>
        <p className="mb-3 text-xs text-ink-muted">Idle means no keyboard or mouse use for 3 minutes plus a 30-second countdown. If you were working, say why; your admin approves (counted as work) or rejects (stays idle).</p>
        {requests.error ? (
          <p role="alert" className="text-sm text-rose-600">{requests.error}</p>
        ) : (requests.data ?? []).length === 0 ? (
          <p className="py-4 text-center text-sm text-ink-muted">{requests.data ? 'No requests yet.' : 'Loading…'}</p>
        ) : (
          <ul className="divide-y divide-line" aria-label="My idle-time requests">
            {requests.data!.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 py-2.5 text-sm">
                <div>
                  <p className="text-ink">{formatDuration(r.idle_seconds)} · {new Date(r.idle_started_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</p>
                  <p className="text-xs text-ink-muted">{r.reason}</p>
                  {r.admin_note && <p className="text-xs text-ink-faint">Note: {r.admin_note}</p>}
                </div>
                <IdleStatusBadge status={r.status} />
              </li>
            ))}
          </ul>
        )}
      </Card>

      {asking && (
        <IdleRequestDialog
          clientEventId={asking.clientEventId}
          seconds={asking.seconds}
          onClose={() => setAsking(null)}
          onSent={() => { setAsking(null); setSent(true); timeline.reload(); requests.reload() }}
        />
      )}
    </>
  )
}
