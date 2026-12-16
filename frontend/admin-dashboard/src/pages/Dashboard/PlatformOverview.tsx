import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useLiveTick } from '@/hooks/useLive'
import { useNavigate } from 'react-router-dom'
import { webglAvailable } from '@/components/analytics/orbitShared'
import type { PodData } from '@/components/analytics/OpsScene'
import { platformService } from '@/services/platformService'
import type { PlatformOrgPod, PlatformOverviewResponse } from '@/types/platform'
import { toUserMessage } from '@/utils/apiError'
import { cn } from '@/utils/cn'
import '@/components/analytics/opsCenter.css'

const OpsScene = lazy(() => import('@/components/analytics/OpsScene'))

/**
 * Platform Operations Center: the SUPER_ADMIN home, drawn in the same 3D-office design as the organization
 * dashboards. Each office pod is one organization. Every figure is a count from GET /platform/overview;
 * no employee names, attendance or activity of any organization are shown here.
 */

const STATUS_COLOR: Record<string, string> = { ACTIVE: 'var(--green)', PENDING: 'var(--yellow)', SUSPENDED: 'var(--red)' }
const STATUS_WORD: Record<string, string> = { ACTIVE: 'Active', PENDING: 'Pending', SUSPENDED: 'Suspended' }
const ARC = 356

const I = {
  building: <svg className="i" viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1M10 21v-3h4v3" /></svg>,
  check: <svg className="i" viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z" /><path d="M9 12l2 2 4-4" /></svg>,
  pause: <svg className="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M10 9v6M14 9v6" /></svg>,
  clock: <svg className="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>,
  users: <svg className="i" viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c1-3.5 3.5-5.5 6.5-5.5s5.5 2 6.5 5.5" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5c2 .8 3.2 2.6 3.7 5.5" /></svg>,
  bars: <svg className="i" viewBox="0 0 24 24"><path d="M5 20V12M12 20V5M19 20v-9" /></svg>,
  bolt: <svg className="i" viewBox="0 0 24 24"><path d="M13 2L4 14h7l-1 8 9-12h-7z" /></svg>,
  spark: <svg className="i" viewBox="0 0 24 24"><path d="M12 2l2.2 6.8L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2z" /></svg>,
  plus: <svg className="i" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>,
  list: <svg className="i" viewBox="0 0 24 24"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></svg>,
  refresh: <svg className="i" viewBox="0 0 24 24"><path d="M20 11a8 8 0 0 0-14.9-4M4 5v4h4M4 13a8 8 0 0 0 14.9 4M20 19v-4h-4" /></svg>,
  full: <svg className="i" viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>,
  chev: <svg className="i chev" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6" /></svg>,
}

function useEased(runKey: string, ready: boolean) {
  const [k, setK] = useState(0)
  useEffect(() => {
    if (!ready) return
    let frame = 0
    const t0 = performance.now()
    const step = (now: number) => {
      const u = Math.min(1, (now - t0) / 1600)
      setK(1 - Math.pow(1 - u, 3))
      if (u < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [runKey, ready])
  return k
}

function toPod(o: PlatformOrgPod): PodData {
  const active = o.status === 'ACTIVE'
  return {
    name: o.name,
    employees: o.employee_count,
    withActivity: active ? o.working_now : 0,
    activePct: null,
    note: active ? `${o.working_now} working now` : STATUS_WORD[o.status] ?? o.status,
    noteTitle: active ? 'Employees clocked in right now (not on a break)' : `This organization is ${(STATUS_WORD[o.status] ?? o.status).toLowerCase()}`,
  }
}

export default function PlatformOverview() {
  const navigate = useNavigate()
  const root = useRef<HTMLDivElement>(null)
  const resetRef = useRef<(() => void) | null>(null)
  const [tick, setTick] = useState(0)
  const liveTick = useLiveTick()
  const [result, setResult] = useState<{ tick: number; data: PlatformOverviewResponse | null; error: string | null }>({ tick: -1, data: null, error: null })
  const [gl, setGl] = useState(() => webglAvailable())
  const [ready, setReady] = useState(false)
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    let cancelled = false
    platformService.overview()
      .then((data) => { if (!cancelled) setResult({ tick, data, error: null }) })
      .catch((err: unknown) => { if (!cancelled) setResult((r) => ({ tick, data: r.data, error: toUserMessage(err) })) })
    return () => { cancelled = true }
  }, [tick, liveTick])

  const loading = result.tick !== tick
  const data = result.data
  const loaded = data !== null && (ready || !gl)
  const e = useEased(String(result.tick), loaded)

  const s = data?.summary
  const totalOrgs = s?.total_organizations ?? 0
  const activeShare = s && totalOrgs > 0 ? (s.active_organizations / totalOrgs) * 100 : null
  const working = data?.working_now ?? 0
  const onBreak = data?.on_break_now ?? 0
  const employees = data?.total_employees ?? 0
  const notWorking = Math.max(0, employees - working - onBreak)
  const layers = [
    { id: 'working', title: 'Working now', value: working, color: '#3ddc84' },
    { id: 'break', title: 'On a break', value: onBreak, color: '#36b6ff' },
    { id: 'off', title: 'Not clocked in', value: notWorking, color: '#7d8aa3' },
  ]
  const pods = (data?.organizations ?? []).filter((o) => o.employee_count > 0).map(toPod)
  const signups = data?.signups ?? []
  const signups14 = signups.reduce((a, d) => a + d.count, 0)
  const today = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

  const fullscreen = () => {
    const el = root.current
    if (!el) return
    if (document.fullscreenElement) void document.exitFullscreen()
    else void el.requestFullscreen?.()
  }

  if (data === null && result.error) {
    return (
      <div className="ops" data-testid="platform-ops">
        <div className="ui">
          <div className="card glass" role="alert" style={{ position: 'absolute', left: '50%', top: '40%', transform: 'translate(-50%,-50%)', width: 420, textAlign: 'center' }}>
            <h3 style={{ justifyContent: 'center' }}>Could not load platform data</h3>
            <p style={{ color: 'var(--mute)', fontSize: 14, margin: '0 0 14px' }}>{result.error}</p>
            <button type="button" className="ins" style={{ display: 'inline-flex' }} onClick={() => setTick((t) => t + 1)}>{I.refresh}<span>Try again</span></button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div ref={root} className="ops" data-testid="platform-ops">
      {gl && data ? (
        <Suspense fallback={null}>
          <OpsScene pods={pods} daily={signups.map((d) => d.count)} dailyTitle="New organizations per day" workingNow={working}
            still={false} onFail={() => setGl(false)} onReady={() => setReady(true)} onFocus={setFocused} onReset={(r) => { resetRef.current = r }} />
        </Suspense>
      ) : !gl ? (
        <div className="nogl">The 3D office needs WebGL, which this browser does not offer. All numbers are in the panels.</div>
      ) : null}
      {gl && <div className="loader" style={{ opacity: loaded ? 0 : 1 }}><div>T</div></div>}
      <div className="bokeh" style={{ left: -120, bottom: -140, width: 420, height: 300, background: 'radial-gradient(#2563eb,transparent 70%)', opacity: 0.55 }} />
      <div className="bokeh" style={{ right: -120, bottom: -160, width: 460, height: 320, background: 'radial-gradient(#2563eb,transparent 70%)', opacity: 0.5 }} />

      {loaded && data && s && (
        <div className="ui">
          <header className="fade ops-strip">
            <div className="ops-badge glass">
              <span className="live-dot" aria-hidden />
              <b>Platform Operations Center</b>
              <small>Today, {today}</small>
            </div>
            <div className="hright" style={{ display: 'flex', gap: 10 }}>
              <button type="button" className="bell glass" title="Refresh" aria-label="Refresh" disabled={loading} onClick={() => setTick((t) => t + 1)}>{I.refresh}</button>
              <button type="button" className="bell glass" title="Add organization" aria-label="Add organization" onClick={() => navigate('/platform/organizations/new')}>{I.plus}</button>
              <button type="button" className="bell glass" title="Full screen" aria-label="Full screen" onClick={fullscreen}>{I.full}</button>
            </div>
          </header>

          <aside className="left">
            <section className="card glass fade" style={{ animationDelay: '.1s' }}>
              <h3>{I.bars}Organizations</h3>
              <div className="gauge">
                <svg viewBox="0 0 220 200" aria-hidden>
                  <defs>
                    <linearGradient id="pf-gg" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor="#2563eb" /><stop offset="1" stopColor="#7cb8ff" /></linearGradient>
                    <filter id="pf-gl"><feGaussianBlur stdDeviation="4" /></filter>
                  </defs>
                  <path d="M36.4 152.5 A85 85 0 1 1 183.6 152.5" stroke="rgba(255,255,255,.14)" strokeWidth="20" fill="none" strokeLinecap="round" />
                  {activeShare !== null && (
                    <>
                      <path d="M36.4 152.5 A85 85 0 1 1 183.6 152.5" stroke="#3b82f6" strokeWidth="20" fill="none" strokeLinecap="round" filter="url(#pf-gl)" opacity=".55"
                        strokeDasharray={ARC} strokeDashoffset={ARC * (1 - (activeShare / 100) * e)} />
                      <path d="M36.4 152.5 A85 85 0 1 1 183.6 152.5" stroke="url(#pf-gg)" strokeWidth="20" fill="none" strokeLinecap="round"
                        strokeDasharray={ARC} strokeDashoffset={ARC * (1 - (activeShare / 100) * e)} />
                    </>
                  )}
                </svg>
                <div className="val">
                  <b>{activeShare === null ? '—' : `${Math.round(activeShare * e)}%`}</b>
                  <div>Active</div>
                  <span>Active ÷ all organizations</span>
                </div>
              </div>
              <div className="stats">
                <div className="stat"><div className="row"><span style={{ color: '#7cb8ff' }}>{I.building}</span><b>{Math.round(totalOrgs * e)}</b></div><p>Total</p></div>
                <div className="stat g"><div className="row"><span style={{ color: 'var(--green)' }}>{I.check}</span><b>{Math.round(s.active_organizations * e)}</b></div><p>Active</p></div>
                <div className="stat"><div className="row"><span style={{ color: 'var(--yellow)' }}>{I.clock}</span><b>{Math.round(s.pending_organizations * e)}</b></div><p>Pending</p></div>
                <div className="stat r"><div className="row"><span style={{ color: 'var(--red)' }}>{I.pause}</span><b>{Math.round(s.suspended_organizations * e)}</b></div><p>Suspended</p></div>
              </div>
            </section>
            <section className="card glass fade" style={{ animationDelay: '.2s' }}>
              <h3><span style={{ color: 'var(--orange)' }}>{I.bolt}</span>Needs Attention<span className="badge">{s.pending_organizations}</span></h3>
              {s.pending_organizations > 0 ? (
                <button type="button" className="al w-full text-left" style={{ all: 'unset', cursor: 'pointer', display: 'flex', gap: 14 }} onClick={() => navigate('/platform/organizations')}>
                  <i className="dot" style={{ color: 'var(--yellow)' }} />
                  <p>{s.pending_organizations} organization{s.pending_organizations === 1 ? '' : 's'} waiting for activation<small>Their admins cannot sign in until you activate them.</small></p>
                </button>
              ) : (
                <div className="al"><i className="dot" style={{ color: 'var(--green)' }} /><p>Nothing waiting<small>No organization is pending activation.</small></p></div>
              )}
            </section>
          </aside>

          <div className="hero fade" style={{ animationDelay: '.15s', opacity: focused ? 0 : undefined }}>
            <div className="eb">PLATFORM OPERATIONS CENTER</div>
            <h1>Every Organization<br />on <span>Trackora</span></h1>
            <p>Organizations, their teams and who is working right now — across the whole platform. Each office is one organization.</p>
          </div>

          <aside className="right">
            <section className="card glass fade" style={{ animationDelay: '.1s' }}>
              <h3>{I.users}Workforce on the Platform</h3>
              <div className="big">
                <b>{Math.round(employees * e)}</b>
                <span>Employees in {Math.max(0, totalOrgs - 1)} organization{totalOrgs - 1 === 1 ? '' : 's'} · {data.total_departments} departments</span>
              </div>
              <div className="bar">
                {layers.map((l) => <i key={l.id} style={{ width: `${employees > 0 ? (l.value / employees) * 100 * e : 0}%`, background: l.color }} />)}
              </div>
              <ul className="legend">
                {layers.map((l) => (
                  <li key={l.id}>
                    <em style={{ background: l.color, boxShadow: `0 0 8px ${l.color}` }} />{l.title}
                    <span>{l.value} <small>({employees > 0 ? Math.round((l.value / employees) * 100) : 0}%)</small></span>
                  </li>
                ))}
              </ul>
            </section>
            <section className="card glass fade" style={{ animationDelay: '.2s' }}>
              <h3><span style={{ color: 'var(--yellow)' }}>{I.spark}</span>Newest Organizations</h3>
              {data.recent.length === 0 ? (
                <div className="al"><i className="dot" style={{ color: 'var(--mute)' }} /><p>No organizations yet<small>Add your first organization with the + button.</small></p></div>
              ) : data.recent.map((o) => (
                <button key={o.id} type="button" className="ins w-full text-left" onClick={() => navigate(`/platform/organizations/${o.id}`)}>
                  <div className="ico" style={{ color: STATUS_COLOR[o.status] ?? 'var(--mute)' }}>{I.building}</div>
                  <div className="min-w-0">
                    <b className="truncate" style={{ fontSize: 16 }}>{o.name}</b>
                    <p className="truncate">{STATUS_WORD[o.status] ?? o.status} · {o.employee_count} employee{o.employee_count === 1 ? '' : 's'}</p>
                  </div>{I.chev}
                </button>
              ))}
              <p style={{ fontSize: 12.5, color: 'var(--mute)', margin: '6px 0 0' }}>{signups14} new in the last 14 days</p>
            </section>
          </aside>

          <div className="bottom glass fade" style={{ animationDelay: '.3s' }}>
            <button type="button" className="on" onClick={() => navigate('/platform/organizations')}>{I.list}<span>All Organizations</span></button>
            <button type="button" onClick={() => navigate('/platform/organizations/new')}>{I.plus}<span>Add Organization</span></button>
            <button type="button" onClick={() => setTick((t) => t + 1)} disabled={loading}>{I.refresh}<span>{loading ? 'Refreshing…' : 'Refresh'}</span></button>
          </div>
          {gl && (
            <div className={cn('hint')}>
              <span>{pods.length > 0 ? 'Drag to orbit · Ctrl + scroll to zoom · Click an organization' : 'Offices appear here once organizations have employees'}</span>
              <button type="button" onClick={() => resetRef.current?.()}>Reset view</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
