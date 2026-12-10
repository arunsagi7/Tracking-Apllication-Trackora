import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, Eye, Loader2, MonitorUp, MonitorX, Radio, RefreshCw, ShieldCheck, Users } from 'lucide-react'
import { AccessRestricted } from '@/components/common/AccessRestricted'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { PageHeader } from '@/components/common/PageHeader'
import { StatCard } from '@/components/common/StatCard'
import { DirectViewDialog } from '@/components/liveMonitoring/DirectViewDialog'
import { RequestStatus } from '@/components/liveMonitoring/RequestStatus'
import { ViewingHistory } from '@/components/liveMonitoring/ViewingHistory'
import { useRemote } from '@/hooks/useRemote'
import { screenShareService } from '@/services/screenShareService'
import { useAuthStore } from '@/stores/authStore'
import { isOpenRequest, useLiveViewStore } from '@/stores/liveViewStore'
import type { DirectState, MonitorRow, ShareState } from '@/types/screenShare'
import { ATTENDANCE_LABELS } from '@/utils/attendance'
import { toUserMessage } from '@/utils/apiError'
import { cn } from '@/utils/cn'

const LIST_REFRESH_MS = 5000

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

export default function LiveMonitoringPage() {
  const user = useAuthStore((s) => s.user)
  const allowed = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN' || user?.role === 'MANAGER'
  const [tick, setTick] = useState(0)
  const list = useRemote(`ss-list:${tick}`, () => screenShareService.employees(), allowed, { live: false })
  // The open view lives in a shared store and a floating window (LiveViewSession in the admin layout), so it keeps
  // running when the viewer opens another page. It ends only on Stop, sign-out, or when the employee/server ends it.
  const session = useLiveViewStore((s) => s.session)
  const connection = useLiveViewStore((s) => s.connection)
  const viewError = useLiveViewStore((s) => s.error)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [directFor, setDirectFor] = useState<MonitorRow | null>(null)
  const [directError, setDirectError] = useState<string | null>(null)
  const isAdmin = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN'

  // Employee list: refreshed every few seconds (online / working / sharing change often).
  useEffect(() => {
    if (!allowed) return
    const id = setInterval(() => setTick((t) => t + 1), LIST_REFRESH_MS)
    return () => clearInterval(id)
  }, [allowed])

  const ask = useCallback(async (row: MonitorRow) => {
    setActionError(null)
    setBusyId(row.employee_id)
    try {
      const request = await screenShareService.request(row.employee_id)
      useLiveViewStore.getState().begin(row, request)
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
      useLiveViewStore.getState().begin(row, request)
      setDirectFor(null)
      setTick((t) => t + 1)
    } catch (e) {
      setDirectError(toUserMessage(e))
    } finally {
      setBusyId(null)
    }
  }, [])

  const stop = useCallback(async () => {
    setActionError(null)
    await useLiveViewStore.getState().stop()
    setTick((t) => t + 1)
  }, [])

  if (!allowed) {
    return (
      <>
        <PageHeader title="Live Monitoring" />
        <AccessRestricted description="Live screen sharing can only be requested by administrators and department managers." />
      </>
    )
  }

  const data = list.data
  const active = isOpenRequest(session?.request)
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

      {(session || actionError || viewError) && (
        <Card className="p-5" data-testid="viewer-card">
          {(actionError || viewError) && (
            <div role="alert" className="mb-4 flex gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700">
              <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden /> {actionError ?? viewError}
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
              {active && (
                <p className="mt-2 text-xs text-ink-muted" data-testid="floating-hint">
                  The live view opens in a floating window. It stays open while you use other pages, until you press Stop.
                </p>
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
