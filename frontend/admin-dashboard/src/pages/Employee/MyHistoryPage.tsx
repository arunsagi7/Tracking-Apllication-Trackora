import { AlertCircle, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { AttendanceStatusBadge } from '@/components/attendance/AttendanceStatusBadge'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { PageHeader } from '@/components/common/PageHeader'
import { useRemote } from '@/hooks/useRemote'
import { attendanceService } from '@/services/attendanceService'
import { formatDuration, formatTime } from '@/utils/attendance'
import { formatDate } from '@/utils/employee'

const PAGE_SIZE = 15
const AUTO_REFRESH_MS = 60_000

export default function MyHistoryPage() {
  const [page, setPage] = useState(1)
  const status = useRemote('mh-status', () => attendanceService.myStatus())
  const history = useRemote(`mh-${page}`, () => attendanceService.myAttendance({ page, page_size: PAGE_SIZE }))

  // Keep the page (especially today's in-progress row) fresh without a manual reload.
  useEffect(() => {
    const id = setInterval(() => { status.reload(); history.reload() }, AUTO_REFRESH_MS)
    return () => clearInterval(id)
  }, [status, history])

  const zone = status.data?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const rows = history.data?.items ?? []
  const pages = history.data?.pages ?? 1
  const refresh = () => { status.reload(); history.reload() }

  return (
    <>
      <PageHeader
        title="Work History"
        description="Your previous work sessions and hours, in your organization's time zone."
        actions={<Button variant="secondary" onClick={refresh}><RefreshCw size={16} aria-hidden /> Refresh</Button>}
      />

      {history.error ? (
        <Card className="flex flex-col items-center px-6 py-14 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-red-50 text-red-500"><AlertCircle size={22} aria-hidden /></div>
          <p role="alert" className="mt-4 text-sm font-semibold text-ink">Could not load your work history</p>
          <p className="mt-1 max-w-sm text-sm text-ink-muted">{history.error}</p>
          <Button className="mt-4" onClick={refresh}><RefreshCw size={16} aria-hidden /> Try again</Button>
        </Card>
      ) : history.loading && !history.data ? (
        <Card className="h-64 animate-pulse bg-slate-50">
          <div className="h-full w-full" aria-busy="true" aria-label="Loading work history" />
        </Card>
      ) : rows.length === 0 ? (
        <Card className="px-6 py-14 text-center text-sm text-ink-muted">No work sessions recorded yet. Clock in from the Trackora desktop app to start building your history.</Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="border-b border-line bg-slate-50 text-xs uppercase tracking-wide text-ink-faint">
                <tr>{['Date', 'Status', 'Clock in', 'Clock out', 'Worked', 'Breaks'].map((h) => <th key={h} scope="col" className="px-4 py-2.5 font-medium">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-line" data-testid="my-history-rows">
                {rows.map((r) => (
                  <tr key={`${r.attendance_date}-${r.id ?? 'derived'}`} className="hover:bg-slate-50">
                    <td className="whitespace-nowrap px-4 py-3 font-medium text-ink">{formatDate(r.attendance_date)}</td>
                    <td className="px-4 py-3"><AttendanceStatusBadge status={r.status} /></td>
                    <td className="whitespace-nowrap px-4 py-3 text-ink-muted">{formatTime(r.first_clock_in, zone)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-ink-muted">
                      {r.live_state ? <span className="inline-flex items-center gap-1 text-emerald-600"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> In progress</span> : formatTime(r.last_clock_out, zone)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-ink">{formatDuration(r.live_state ? r.live_work_seconds : r.total_work_seconds)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-ink-muted">{formatDuration(r.total_break_seconds)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {pages > 1 && (
            <div className="flex items-center justify-between border-t border-line px-4 py-3 text-sm text-ink-muted">
              <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-slate-50 disabled:opacity-50"><ChevronLeft size={16} aria-hidden /> Newer</button>
              <span>Page {history.data?.page ?? page} of {pages}</span>
              <button type="button" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-slate-50 disabled:opacity-50">Older <ChevronRight size={16} aria-hidden /></button>
            </div>
          )}
        </Card>
      )}
    </>
  )
}
