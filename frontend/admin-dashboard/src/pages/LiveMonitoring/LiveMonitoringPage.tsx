import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, Eye, Loader2, MonitorUp, MonitorX, Radio, RefreshCw, ShieldCheck, Users } from 'lucide-react'
import { AccessRestricted } from '@/components/common/AccessRestricted'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { PageHeader } from '@/components/common/PageHeader'
import { StatCard } from '@/components/common/StatCard'
import { DirectViewDialog } from '@/components/liveMonitoring/DirectViewDialog'
import { END_REASONS } from '@/components/liveMonitoring/endReasons'
import { LiveViewer, type ViewerConnection } from '@/components/liveMonitoring/LiveViewer'
import { ViewingHistory } from '@/components/liveMonitoring/ViewingHistory'
import { useRemote } from '@/hooks/useRemote'
import { screenShareService } from '@/services/screenShareService'
import { useAuthStore } from '@/stores/authStore'
import type { DirectState, MonitorRow, ShareRequest, ShareState, ViewerToken } from '@/types/screenShare'
import { ATTENDANCE_LABELS } from '@/utils/attendance'
import { toUserMessage } from '@/utils/apiError'
import { cn } from '@/utils/cn'

const LIST_REFRESH_MS = 5000
const REQUEST_REFRESH_MS = 2000

const STATE_STYLE: Record<ShareState, { label: string; badge: string; dot: string }> = {
  WORKING: { label: 'Working', badge: 'bg-emerald-50 text-emerald-700 border-emerald-100', dot: 'bg-emerald-500' },
  REQUEST_PENDING: { label: 'Request pending', badge: 'bg-amber-50 text-amber-700 border-amber-100', dot: 'bg-amber-500' },
  SHARING: { label: 'Sharing', badge: 'bg-red-50 text-red-700 border-red-100', dot: 'bg-red-500' },
  REQUEST_REJECTED: { label: 'Request rejected', badge: 'bg-rose-50 text-rose-700 border-rose-100', dot: 'bg-rose-500' },
  OFFLINE: { label: 'Offline', badge: 'bg-slate-100 text-slate-600 border-slate-200', dot: 'bg-slate-400' },
  SESSION_ENDED: { label: 'Session ended', badge: 'bg-slate-100 text-slate-600 border-slate-200', dot: 'bg-slate-400' },
}

const WORK_LABEL: Record<MonitorRow['work_session_status'], string> = {
  WORKING: 'Clocked in', ON_BREAK: 'On break', ENDED: 'Clocked out', NONE: 'Not clocked in',
}

/** Why direct viewing is not available yet, in plain words (the server decides; the browser only explains). */
function directNotice(state: DirectState, effectiveAt: string | null | undefined): string | null {
  switch (state) {
    case 'CONSENT_ONLY': return 'Direct viewing is not switched on for your organization yet. Until the platform administrator authorizes it, use Request: the employee approves each request.'
    case 'NOTICE_PERIOD': return `Direct viewing starts ${effectiveAt ? `on ${new Date(effectiveAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` : 'after the notice period'}, once employees have been informed and accepted the updated policy. Until then, use Request.`
    case 'DISABLED_ON_SERVER': return 'Direct viewing is switched off on this server. Use Request instead.'
    default: return null
  }
}

function StateBadge({ state }: { state: ShareState }) {
  const s = STATE_STYLE[state]
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium', s.badge)}>
      <span className={cn('h-1.5 w-1.5 rounded-full', s.dot)} aria-hidden />
      {s.label}
    </span>
  )
}

interface Session {
  employee: MonitorRow
  request: ShareRequest
}

export default function LiveMonitoringPage() {
  const user = useAuthStore((s) => s.user)
  const allowed = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN' || user?.role === 'MANAGER'
  const [tick, setTick] = useState(0)
  const list = useRemote(`ss-list:${tick}`, () => screenShareService.employees(), allowed, { live: false })
  const [session, setSession] = useState<Session | null>(null)
  const [viewer, setViewer] = useState<ViewerToken | null>(null)
  const [connection, setConnection] = useState<ViewerConnection | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [directFor, setDirectFor] = useState<MonitorRow | null>(null)
  const [directError, setDirectError] = useState<string | null>(null)
  const openRequest = useRef<string | null>(null)
  const isAdmin = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN'

  // Employee list: refreshed every few seconds (online / working / sharing change often).
  useEffect(() => {
    if (!allowed) return
    const id = setInterval(() => setTick((t) => t + 1), LIST_REFRESH_MS)
    return () => clearInterval(id)
  }, [allowed])

  // The open request: follow its status; fetch a view-only token once the employee has approved.
  const requestId = session?.request.id
  const status = session?.request.status
  useEffect(() => {
    if (!requestId || !status || !['PENDING', 'APPROVED', 'ACTIVE'].includes(status)) return
    const id = setInterval(() => {
      screenShareService.get(requestId)
        .then((r) => setSession((s) => (s && s.request.id === r.id ? { ...s, request: r } : s)))
        .catch(() => { /* keep the last status; the list shows the truth */ })
    }, REQUEST_REFRESH_MS)
    return () => clearInterval(id)
  }, [requestId, status])

  useEffect(() => {
    if (!requestId || viewer) return
    if (status !== 'APPROVED' && status !== 'ACTIVE') return
    screenShareService.viewerToken(requestId).then(setViewer).catch((e: unknown) => setActionError(toUserMessage(e)))
  }, [requestId, status, viewer])

  // Leaving the page ends the view: nobody keeps watching from a forgotten tab.
  useEffect(() => { openRequest.current = requestId && status && ['PENDING', 'APPROVED', 'ACTIVE'].includes(status) ? requestId : null }, [requestId, status])
  useEffect(() => () => { if (openRequest.current) void screenShareService.stop(openRequest.current).catch(() => undefined) }, [])

  const ask = useCallback(async (row: MonitorRow) => {
    setActionError(null)
    setBusyId(row.employee_id)
    try {
      const request = await screenShareService.request(row.employee_id)
      setViewer(null)
      setConnection(null)
      setSession({ employee: row, request })
      setTick((t) => t + 1)
    } catch (e) {
      setActionError(toUserMessage(e))
    } finally {
      setBusyId(null)
    }
  }, [])

  // Direct view: the reason is sent with the start; the server re-checks every rule and issues no token if any fails.
  const startDirect = useCallback(async (row: MonitorRow, reason: string) => {
    setDirectError(null)
    setActionError(null)
    setBusyId(row.employee_id)
    try {
      const request = await screenShareService.startDirect(row.employee_id, reason)
      setViewer(null)
      setConnection(null)
      setSession({ employee: row, request })
      setDirectFor(null)
      setTick((t) => t + 1)
    } catch (e) {
      setDirectError(toUserMessage(e))
    } finally {
      setBusyId(null)
    }
  }, [])

  const stop = useCallback(async () => {
    if (!session) return
    setActionError(null)
    try {
      const r = await screenShareService.stop(session.request.id)
      setSession((s) => (s ? { ...s, request: r } : s))
    } catch (e) {
      setActionError(toUserMessage(e))
    }
    setViewer(null)
    setTick((t) => t + 1)
  }, [session])

  if (!allowed) {
    return (
      <>
        <PageHeader title="Live Monitoring" />
        <AccessRestricted description="Live screen sharing can only be requested by administrators and department managers." />
      </>
    )
  }

  const data = list.data
  const active = session && ['PENDING', 'APPROVED', 'ACTIVE'].includes(session.request.status)
  const directState: DirectState = data?.direct_state ?? 'CONSENT_ONLY'
  const direct = directState === 'DIRECT_ACTIVE'
  const notice = data && data.configured ? directNotice(directState, data.direct_effective_at) : null

  return (
    <div className="space-y-6">
      <PageHeader
        title="Live Monitoring"
        description={direct
          ? "View a working employee's screen. You give a reason, the employee sees who is viewing and why, can stop at any time, and nothing is recorded."
          : 'Ask a working employee to share their screen. They must approve every request, can stop at any time, and nothing is recorded.'}
        actions={<Button onClick={() => setTick((t) => t + 1)}><RefreshCw size={16} aria-hidden /> Refresh</Button>}
      />

      {data && !data.configured && (
        <div role="status" className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden />
          <p>Live screen sharing is not configured on this server yet. An administrator has to add the LiveKit settings to the backend. The employee list below still shows who is online.</p>
        </div>
      )}

      {notice && (
        <div role="status" data-testid="direct-notice" className="flex gap-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-800">
          <ShieldCheck size={18} className="mt-0.5 shrink-0" aria-hidden />
          <p>{notice}</p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard demo={false} icon={Users} label="Online employees" value={data ? String(data.online_count) : '—'} hint="Desktop app connected in the last minute" />
        <StatCard demo={false} icon={MonitorUp} label="Active sharing" value={data ? String(data.sharing_count) : '—'} hint="Screens being shared right now" />
        {direct
          ? <StatCard demo={false} icon={ShieldCheck} label="Access" value="Direct view" hint="Reason required; the employee sees who is viewing" />
          : <StatCard demo={false} icon={ShieldCheck} label="Consent" value="Required" hint="Each request needs the employee's approval" />}
      </div>

      {(session || actionError) && (
        <Card className="p-5" data-testid="viewer-card">
          {actionError && (
            <div role="alert" className="mb-4 flex gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700">
              <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden /> {actionError}
            </div>
          )}
          {session && (
            <>
              <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-ink">{session.employee.employee_name}</h2>
                  <p className="text-sm text-ink-muted">{session.employee.employee_code}{session.employee.department ? ` · ${session.employee.department}` : ''}</p>
                  {session.request.mode === 'DIRECT' && session.request.reason && (
                    <p className="mt-1 text-sm text-ink-muted" data-testid="view-reason"><span className="font-medium text-ink">Reason:</span> {session.request.reason}</p>
                  )}
                </div>
                {active && (
                  <Button onClick={() => void stop()}>
                    <MonitorX size={16} aria-hidden /> {session.request.status === 'PENDING' ? 'Cancel request' : 'Stop viewing'}
                  </Button>
                )}
              </div>
              <RequestStatus request={session.request} connection={connection} name={session.employee.employee_name} />
              {viewer && active && (
                <div className="mt-4">
                  <LiveViewer url={viewer.url} token={viewer.token} onConnectionChange={setConnection} />
                </div>
              )}
            </>
          )}
        </Card>
      )}

      <Card className="overflow-hidden">
        {list.error && !data ? (
          <div role="alert" className="flex flex-col items-center px-6 py-14 text-center">
            <AlertCircle className="text-red-500" aria-hidden />
            <p className="mt-3 text-sm text-ink">{list.error}</p>
            <Button className="mt-4" onClick={list.reload}><RefreshCw size={16} aria-hidden /> Try again</Button>
          </div>
        ) : !data ? (
          <div className="flex items-center justify-center gap-2 px-6 py-14 text-sm text-ink-muted" aria-busy="true">
            <Loader2 size={16} className="animate-spin" aria-hidden /> Loading employees…
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState icon={Radio} title="No employees to show" description="Employees in your scope appear here once they exist. Managers see their own department only." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-slate-50 text-xs uppercase tracking-wide text-ink-muted">
                <tr>
                  <th className="px-5 py-3 font-medium">Employee</th>
                  <th className="px-5 py-3 font-medium">Department</th>
                  <th className="px-5 py-3 font-medium">Attendance</th>
                  <th className="px-5 py-3 font-medium">Work session</th>
                  <th className="px-5 py-3 font-medium">Screen sharing</th>
                  <th className="px-5 py-3 font-medium"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.items.map((row) => (
                  <tr key={row.employee_id}>
                    <td className="px-5 py-3">
                      <p className="font-medium text-ink">{row.employee_name}</p>
                      <p className="text-xs text-ink-muted">{row.employee_code}</p>
                    </td>
                    <td className="px-5 py-3 text-ink-muted">{row.department ?? '—'}</td>
                    <td className="px-5 py-3 text-ink-muted">{row.attendance_status ? ATTENDANCE_LABELS[row.attendance_status as keyof typeof ATTENDANCE_LABELS] ?? row.attendance_status : '—'}</td>
                    <td className="px-5 py-3 text-ink-muted">{WORK_LABEL[row.work_session_status]}</td>
                    <td className="px-5 py-3"><StateBadge state={row.state} /></td>
                    <td className="px-5 py-3 text-right">
                      {direct ? (
                        <>
                          <Button
                            variant="primary"
                            disabled={!row.direct_can_start || busyId !== null || Boolean(active)}
                            title={row.direct_unavailable_reason ?? undefined}
                            onClick={() => { setDirectError(null); setDirectFor(row) }}
                            aria-label={`View ${row.employee_name}'s screen`}
                          >
                            {busyId === row.employee_id ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Eye size={16} aria-hidden />}
                            View screen
                          </Button>
                          {!row.direct_can_start && row.direct_unavailable_reason && (
                            <p className="mt-1 text-xs text-ink-faint">{row.direct_unavailable_reason}</p>
                          )}
                        </>
                      ) : (
                        <>
                          <Button
                            variant="primary"
                            disabled={!row.can_request || busyId !== null || Boolean(active)}
                            title={row.cannot_request_reason ?? undefined}
                            onClick={() => void ask(row)}
                            aria-label={`Request screen sharing from ${row.employee_name}`}
                          >
                            {busyId === row.employee_id ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <MonitorUp size={16} aria-hidden />}
                            Request
                          </Button>
                          {!row.can_request && row.cannot_request_reason && (
                            <p className="mt-1 text-xs text-ink-faint">{row.cannot_request_reason}</p>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {isAdmin && <ViewingHistory refreshKey={session ? `${session.request.id}:${session.request.status}` : ''} />}

      {directFor && (
        <DirectViewDialog
          employee={directFor}
          busy={busyId === directFor.employee_id}
          error={directError}
          onCancel={() => { if (busyId === null) setDirectFor(null) }}
          onConfirm={(reason) => void startDirect(directFor, reason)}
        />
      )}
    </div>
  )
}

function RequestStatus({ request, connection, name }: { request: ShareRequest; connection: ViewerConnection | null; name: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (request.status !== 'PENDING') return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [request.status])

  let text: string
  let tone = 'text-ink'
  switch (request.status) {
    case 'PENDING': {
      const left = Math.max(0, Math.round((new Date(request.expires_at).getTime() - now) / 1000))
      text = `Waiting for ${name} to approve… (${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} left)`
      break
    }
    case 'APPROVED':
      text = request.mode === 'DIRECT'
        ? `Starting the live view on ${name}'s computer. They are shown your name and reason…`
        : `${name} approved. Waiting for them to choose a screen…`
      break
    case 'ACTIVE':
      if (connection === 'failed' || connection === 'disconnected') { text = 'Could not show the live view. The employee is sharing, but this browser could not connect.'; tone = 'text-rose-700' }
      else { text = connection === 'live' ? 'Live' : connection === 'reconnecting' ? 'Reconnecting…' : 'Connecting to the live view…'; tone = 'text-emerald-700' }
      break
    case 'REJECTED': text = 'Request rejected. The employee declined.'; tone = 'text-rose-700'; break
    default: text = END_REASONS[request.end_reason ?? ''] ?? 'Screen sharing has ended.'; tone = 'text-ink-muted'
  }
  return (
    <p className={cn('flex items-center gap-2 text-sm font-medium', tone)} role="status" data-testid="request-status">
      {request.status === 'ACTIVE' && connection === 'live' && <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" aria-hidden />}
      {text}
    </p>
  )
}
