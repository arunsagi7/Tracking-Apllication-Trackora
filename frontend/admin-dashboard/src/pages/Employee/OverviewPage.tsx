import { Activity, Clock, Coffee, MoonStar, AlertCircle, RefreshCw } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AttendanceStatusBadge } from '@/components/attendance/AttendanceStatusBadge'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { PageHeader } from '@/components/common/PageHeader'
import { StatCard } from '@/components/common/StatCard'
import { attendanceService } from '@/services/attendanceService'
import { meService } from '@/services/meService'
import type { AttendanceRecord, MyStatus } from '@/types/attendance'
import type { MyActivitySummary } from '@/types/me'
import { toUserMessage } from '@/utils/apiError'
import { formatDate } from '@/utils/employee'
import { formatDuration, formatTime, WORK_STATE_LABELS } from '@/utils/attendance'

interface Data { status: MyStatus; activity: MyActivitySummary; recent: AttendanceRecord[] }

const AUTO_REFRESH_MS = 60_000

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs font-medium uppercase tracking-wide text-ink-faint">{label}</p>
      <div className="mt-1 text-sm text-ink">{children}</div>
    </div>
  )
}

export default function EmployeeOverviewPage() {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let cancelled = false
    Promise.all([
      attendanceService.myStatus(),
      meService.activitySummary({}),
      attendanceService.myAttendance({ page: 1, page_size: 5 }),
    ])
      .then(([status, activity, history]) => { if (!cancelled) { setData({ status, activity, recent: history.items }); setError(null) } })
      .catch((e: unknown) => { if (!cancelled) setError(toUserMessage(e)) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [tick])

  // Silent background refresh every minute so the dashboard keeps up with the desktop app
  // (today's worked/active time and the latest session) without the user clicking Refresh.
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), AUTO_REFRESH_MS)
    return () => clearInterval(id)
  }, [])

  // Manual refresh shows the skeleton; the interval above refreshes silently.
  const refresh = () => {
    setLoading(true)
    setTick((t) => t + 1)
  }

  const stats: Array<{ label: string; value: string; icon: LucideIcon; hint?: string }> = data
    ? [
        { label: 'Worked today', value: formatDuration(data.status.today_work_seconds), icon: Clock, hint: 'Net of breaks' },
        { label: 'Active time', value: formatDuration(data.activity.total_active_seconds), icon: Activity, hint: 'Today, while clocked in' },
        { label: 'Idle time', value: formatDuration(data.activity.total_idle_seconds), icon: MoonStar, hint: 'Today, while clocked in' },
        { label: 'Break time', value: formatDuration(data.status.today_break_seconds), icon: Coffee, hint: 'Today' },
      ]
    : []

  const zone = data?.status.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone

  return (
    <>
      <PageHeader
        title="Overview"
        description="Your work at a glance today. Clocking in and out happens in the Trackora desktop app."
        actions={<Button variant="secondary" onClick={refresh}><RefreshCw size={16} aria-hidden /> Refresh</Button>}
      />

      {loading && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => <div key={i} className="h-28 animate-pulse rounded-2xl border border-line bg-slate-50" />)}
        </div>
      )}

      {!loading && error && (
        <Card className="flex flex-col items-center px-6 py-14 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-red-50 text-red-500"><AlertCircle size={22} aria-hidden /></div>
          <p role="alert" className="mt-4 text-sm font-semibold text-ink">Could not load your overview</p>
          <p className="mt-1 max-w-sm text-sm text-ink-muted">{error}</p>
          <Button className="mt-4" onClick={refresh}><RefreshCw size={16} aria-hidden /> Try again</Button>
        </Card>
      )}

      {!loading && !error && data && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {stats.map((s) => <StatCard key={s.label} label={s.label} value={s.value} icon={s.icon} hint={s.hint} demo={false} />)}
          </div>

          <Card className="p-6">
            <h2 className="text-sm font-semibold text-ink">Today's attendance</h2>
            <dl className="mt-4 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Status">
                {data.status.attendance_status ? <AttendanceStatusBadge status={data.status.attendance_status} /> : <span className="text-ink-muted">Not recorded yet</span>}
              </Field>
              <Field label="Current state">{WORK_STATE_LABELS[data.status.state]}</Field>
              <Field label="First clock-in">{formatTime(data.status.first_clock_in, zone)}</Field>
              <Field label="Last clock-out">{formatTime(data.status.last_clock_out, zone)}</Field>
            </dl>
          </Card>

          <Card className="p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink">Recent work history</h2>
              <Link to="/me/history" className="text-sm font-medium text-brand-700 hover:underline">View all</Link>
            </div>
            {data.recent.length === 0 ? (
              <p className="mt-4 text-sm text-ink-muted">No work sessions recorded yet.</p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <thead className="border-b border-line text-xs uppercase tracking-wide text-ink-faint">
                    <tr>{['Date', 'Status', 'Clock in', 'Clock out', 'Worked'].map((h) => <th key={h} scope="col" className="py-2 pr-4 font-medium">{h}</th>)}</tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.recent.map((r) => (
                      <tr key={`${r.attendance_date}-${r.id ?? 'derived'}`}>
                        <td className="whitespace-nowrap py-2.5 pr-4 font-medium text-ink">{formatDate(r.attendance_date)}</td>
                        <td className="py-2.5 pr-4"><AttendanceStatusBadge status={r.status} /></td>
                        <td className="whitespace-nowrap py-2.5 pr-4 text-ink-muted">{formatTime(r.first_clock_in, zone)}</td>
                        <td className="whitespace-nowrap py-2.5 pr-4 text-ink-muted">
                          {r.live_state ? <span className="inline-flex items-center gap-1 text-emerald-600"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> In progress</span> : formatTime(r.last_clock_out, zone)}
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-4 text-ink">{formatDuration(r.live_state ? r.live_work_seconds : r.total_work_seconds)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}
    </>
  )
}
