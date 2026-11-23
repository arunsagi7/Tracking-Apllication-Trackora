import { AlertCircle, ChevronLeft, ChevronRight, Coffee, LogIn, LogOut, Play, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { AttendanceStatusBadge } from '@/components/attendance/AttendanceStatusBadge'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { attendanceService } from '@/services/attendanceService'
import type { AttendancePage, ClockAction, MyStatus } from '@/types/attendance'
import { formatClock, formatDuration, formatTime, WORK_STATE_LABELS } from '@/utils/attendance'
import { toUserMessage } from '@/utils/apiError'
import { cn } from '@/utils/cn'
import { formatDate } from '@/utils/employee'

const HISTORY_PAGE_SIZE = 7
const RESYNC_MS = 60_000

const STATE_STYLE: Record<MyStatus['state'], string> = {
  NOT_CLOCKED_IN: 'bg-slate-100 text-slate-600',
  WORKING: 'bg-emerald-50 text-emerald-700',
  ON_BREAK: 'bg-amber-50 text-amber-700',
  CLOCKED_OUT: 'bg-sky-50 text-sky-700',
}

interface Snapshot { status: MyStatus; receivedAt: number }

/** Re-renders every second while `active`, so the timers can tick between server answers. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [active])
  return now
}

/**
 * The employee's own attendance. The server decides what is allowed (`allowed_actions`) and measures
 * every duration; this component only counts seconds between two server answers to keep the timer moving,
 * and re-reads the server every minute.
 */
export function MyAttendancePanel() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState<ClockAction | null>(null)
  const [syncTick, setSyncTick] = useState(0)
  const [historyTick, setHistoryTick] = useState(0)
  const [historyPage, setHistoryPage] = useState(1)
  const [history, setHistory] = useState<{ key: string; data: AttendancePage | null; error: string | null } | null>(null)

  const state = snapshot?.status.state
  const now = useNow(state === 'WORKING' || state === 'ON_BREAK')

  useEffect(() => {
    let cancelled = false
    attendanceService
      .myStatus()
      .then((status) => { if (!cancelled) { setSnapshot({ status, receivedAt: Date.now() }); setLoadError(null) } })
      .catch((e: unknown) => { if (!cancelled) setLoadError(toUserMessage(e)) })
    return () => { cancelled = true }
  }, [syncTick])

  useEffect(() => {
    const id = setInterval(() => setSyncTick((t) => t + 1), RESYNC_MS)
    return () => clearInterval(id)
  }, [])

  const historyKey = JSON.stringify([historyPage, historyTick])
  useEffect(() => {
    let cancelled = false
    attendanceService
      .myAttendance({ page: historyPage, page_size: HISTORY_PAGE_SIZE })
      .then((data) => { if (!cancelled) setHistory({ key: historyKey, data, error: null }) })
      .catch((e: unknown) => { if (!cancelled) setHistory({ key: historyKey, data: null, error: toUserMessage(e) }) })
    return () => { cancelled = true }
  }, [historyPage, historyKey])

  async function run(action: ClockAction) {
    if (busy) return
    setBusy(action)
    setActionError(null)
    try {
      const status = await attendanceService.act(action)
      setSnapshot({ status, receivedAt: Date.now() }) // the server's answer is the source of truth
      setHistoryTick((t) => t + 1)
    } catch (e) {
      setActionError(toUserMessage(e))
      setSyncTick((t) => t + 1) // the screen may be out of date (e.g. clocked out on another device)
    } finally {
      setBusy(null)
    }
  }

  const status = snapshot?.status
  const elapsed = snapshot ? Math.max(0, Math.floor((now - snapshot.receivedAt) / 1000)) : 0
  const working = status?.state === 'WORKING' ? elapsed : 0
  const onBreak = status?.state === 'ON_BREAK' ? elapsed : 0
  const sessionSeconds = (status?.active_session?.work_seconds ?? 0) + working
  const todayWork = (status?.today_work_seconds ?? 0) + working
  const todayBreak = (status?.today_break_seconds ?? 0) + onBreak
  const zone = status?.timezone ?? 'UTC'
  const allowed = status?.allowed_actions
  const rows = history?.data?.items ?? []
  const historyLoading = history?.key !== historyKey

  return (
    <Card className="p-5" data-testid="my-attendance">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-ink">My attendance</h2>
          <p className="text-xs text-ink-muted">Times use your organization's time zone{status ? ` (${zone})` : ''}.</p>
        </div>
        {status && (
          <span data-testid="work-state" className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold', STATE_STYLE[status.state])}>
            <span className={cn('h-1.5 w-1.5 rounded-full bg-current', (status.state === 'WORKING') && 'animate-pulse')} aria-hidden />
            {WORK_STATE_LABELS[status.state]}
          </span>
        )}
      </div>

      {actionError && (
        <div role="alert" className="mt-4 flex gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800">
          <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden /><p>{actionError}</p>
        </div>
      )}

      {!snapshot ? (
        loadError ? (
          <div role="alert" className="flex flex-col items-center py-8 text-center">
            <p className="text-sm font-semibold text-ink">Your attendance could not be loaded</p>
            <p className="mt-1 text-sm text-ink-muted">{loadError}</p>
            <Button className="mt-4" onClick={() => setSyncTick((t) => t + 1)}><RefreshCw size={16} aria-hidden /> Try again</Button>
          </div>
        ) : (
          <div className="mt-4 h-24 animate-pulse rounded-xl bg-slate-100" aria-busy="true" aria-label="Loading your attendance" />
        )
      ) : (
        <>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-slate-50 p-4">
              <p className="text-xs text-ink-muted">Current session</p>
              <p data-testid="session-timer" className="mt-1 font-mono text-2xl font-semibold text-ink">
                {status?.active_session ? formatClock(sessionSeconds) : '—'}
              </p>
              <p className="mt-1 text-xs text-ink-faint">{status?.active_session ? `Since ${formatTime(status.active_session.clock_in_at, zone)}` : 'No open session'}</p>
            </div>
            <div className="rounded-xl bg-slate-50 p-4">
              <p className="text-xs text-ink-muted">Worked today</p>
              <p data-testid="today-work" className="mt-1 text-2xl font-semibold text-ink">{formatDuration(todayWork)}</p>
              <p className="mt-1 text-xs text-ink-faint">{status?.first_clock_in ? `First clock-in ${formatTime(status.first_clock_in, zone)}` : 'Not clocked in yet'}</p>
            </div>
            <div className="rounded-xl bg-slate-50 p-4">
              <p className="text-xs text-ink-muted">Breaks today</p>
              <p data-testid="today-break" className="mt-1 text-2xl font-semibold text-ink">{formatDuration(todayBreak)}</p>
              <p className="mt-1 text-xs text-ink-faint">{status?.active_break ? `Break since ${formatTime(status.active_break.break_start_at, zone)}` : 'Not on a break'}</p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => void run('clock-in')} disabled={!allowed?.clock_in || !!busy}><LogIn size={16} aria-hidden /> Clock In</Button>
            <Button onClick={() => void run('break-start')} disabled={!allowed?.break_start || !!busy}><Coffee size={16} aria-hidden /> Start Break</Button>
            <Button onClick={() => void run('break-end')} disabled={!allowed?.break_end || !!busy}><Play size={16} aria-hidden /> End Break</Button>
            <Button onClick={() => void run('clock-out')} disabled={!allowed?.clock_out || !!busy}><LogOut size={16} aria-hidden /> Clock Out</Button>
          </div>
          {status?.state === 'ON_BREAK' && <p className="mt-2 text-xs text-ink-muted">End your break before clocking out.</p>}
        </>
      )}

      <h3 className="mt-6 text-sm font-semibold text-ink">My history</h3>
      <div className="mt-2 overflow-hidden rounded-xl border border-line">
        {history?.error ? (
          <div role="alert" className="px-4 py-6 text-center text-sm text-ink-muted">
            {history.error} <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => setHistoryTick((t) => t + 1)}>Try again</button>
          </div>
        ) : historyLoading && !history ? (
          <div className="h-28 animate-pulse bg-slate-50" aria-busy="true" aria-label="Loading history" />
        ) : rows.length === 0 ? (
          <EmptyState icon={AlertCircle} title="No attendance yet" description="Your days will appear here after your first clock-in." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-ink-muted">
                <tr>{['Date', 'Status', 'Clock in', 'Clock out', 'Worked', 'Breaks'].map((h) => <th key={h} scope="col" className="px-4 py-2.5 font-medium">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-line" data-testid="my-history-rows">
                {rows.map((r) => (
                  <tr key={r.id ?? r.attendance_date}>
                    <td className="whitespace-nowrap px-4 py-3">{formatDate(r.attendance_date)}</td>
                    <td className="px-4 py-3"><AttendanceStatusBadge status={r.status} /></td>
                    <td className="px-4 py-3 text-ink-muted">{formatTime(r.first_clock_in, zone)}</td>
                    <td className="px-4 py-3 text-ink-muted">{formatTime(r.last_clock_out, zone)}</td>
                    <td className="px-4 py-3">{formatDuration(r.total_work_seconds)}</td>
                    <td className="px-4 py-3 text-ink-muted">{formatDuration(r.total_break_seconds)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {history?.data && history.data.pages > 1 && (
          <div className="flex items-center justify-between border-t border-line px-4 py-2 text-sm text-ink-muted">
            <button type="button" disabled={historyPage <= 1} onClick={() => setHistoryPage((p) => p - 1)} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-slate-50 disabled:opacity-50"><ChevronLeft size={16} aria-hidden /> Newer</button>
            <span>Page {history.data.page} of {history.data.pages}</span>
            <button type="button" disabled={historyPage >= history.data.pages} onClick={() => setHistoryPage((p) => p + 1)} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-slate-50 disabled:opacity-50">Older <ChevronRight size={16} aria-hidden /></button>
          </div>
        )}
      </div>
    </Card>
  )
}
