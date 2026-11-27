import { Activity, Clock, Coffee, MoonStar, AlertCircle, RefreshCw } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { AttendanceStatusBadge } from '@/components/attendance/AttendanceStatusBadge'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { PageHeader } from '@/components/common/PageHeader'
import { StatCard } from '@/components/common/StatCard'
import { attendanceService } from '@/services/attendanceService'
import { meService } from '@/services/meService'
import type { MyStatus } from '@/types/attendance'
import type { MyActivitySummary } from '@/types/me'
import { toUserMessage } from '@/utils/apiError'
import { formatDuration, formatTime, WORK_STATE_LABELS } from '@/utils/attendance'

interface Data { status: MyStatus; activity: MyActivitySummary }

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
    Promise.all([attendanceService.myStatus(), meService.activitySummary({})])
      .then(([status, activity]) => { if (!cancelled) { setData({ status, activity }); setError(null) } })
      .catch((e: unknown) => { if (!cancelled) setError(toUserMessage(e)) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [tick])

  // Refetch is triggered from an event handler (not synchronously inside the effect):
  // flipping loading on here keeps the skeleton behaviour while satisfying
  // react-hooks/set-state-in-effect.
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
              <Field label="First clock-in">{formatTime(data.status.first_clock_in, data.status.timezone)}</Field>
              <Field label="Last clock-out">{formatTime(data.status.last_clock_out, data.status.timezone)}</Field>
            </dl>
          </Card>
        </div>
      )}
    </>
  )
}
