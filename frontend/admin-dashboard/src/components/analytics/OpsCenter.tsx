import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { webglAvailable } from '@/components/analytics/orbitShared'
import type { PodData } from '@/components/analytics/OpsScene'
import type { AppsResponse, DepartmentRow, Overview, TrendPoint } from '@/types/analytics'
import { cn } from '@/utils/cn'
import './opsCenter.css'

const OpsScene = lazy(() => import('@/components/analytics/OpsScene'))

/**
 * Workforce Operations Center: the approved design (Trackora - Workforce Operations Center.html) with every number
 * taken from the analytics API. Where Trackora has no data source (alerts, incidents, attendance %) the card says
 * "Not set up yet" instead of showing a figure.
 */

export interface OpsLayer {
  id: string
  title: string
  seconds: number
}

interface Props {
  overview: Overview | null
  layers: OpsLayer[]
  activeSeconds: number
  idleSeconds: number
  departments: DepartmentRow[] | null
  appsData?: AppsResponse | null
  trendPoints: TrendPoint[]
  periodLabel: string
  still: boolean
  runKey: string
}

const LAYER_COLORS: Record<string, string> = { active: '#3ddc84', idle: '#ffc531', unrecorded: '#7d8aa3', break: '#36b6ff' }
const ARC = 356

function useEased(runKey: string, still: boolean, ready: boolean) {
  const [k, setK] = useState(0)
  useEffect(() => {
    if (still || !ready) return
    let frame = 0
    const t0 = performance.now()
    const step = (now: number) => {
      const u = Math.min(1, (now - t0) / 1600)
      setK(1 - Math.pow(1 - u, 3))
      if (u < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [runKey, still, ready])
  return still ? 1 : k
}

const I = {
  grid: <svg className="i" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></svg>,
  user: <svg className="i" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></svg>,
  trend: <svg className="i" viewBox="0 0 24 24"><path d="M3 20l5-7 4 4 8-11" /><path d="M15 6h5v5" /></svg>,
  apps: <svg className="i" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M7 13h6M7 16h4" /></svg>,
  report: <svg className="i" viewBox="0 0 24 24"><path d="M9 4h6l1 2h3v15H5V6h3z" /><path d="M9 12h6M9 16h4" /></svg>,
  cal: <svg className="i" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>,
  bars: <svg className="i" viewBox="0 0 24 24"><path d="M5 20V12M12 20V5M19 20v-9" /></svg>,
  users: <svg className="i" viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c1-3.5 3.5-5.5 6.5-5.5s5.5 2 6.5 5.5" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5c2 .8 3.2 2.6 3.7 5.5" /></svg>,
  moon: <svg className="i" viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" /></svg>,
  calcheck: <svg className="i" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4M9 15l2 2 4-4" /></svg>,
  warn: <svg className="i" viewBox="0 0 24 24"><path d="M12 3l10 18H2z" /><path d="M12 10v4M12 17.5v.5" /></svg>,
  bolt: <svg className="i" viewBox="0 0 24 24"><path d="M13 2L4 14h7l-1 8 9-12h-7z" /></svg>,
  clock: <svg className="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>,
  spark: <svg className="i" viewBox="0 0 24 24"><path d="M12 2l2.2 6.8L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2z" /></svg>,
  up: <svg className="i" viewBox="0 0 24 24" style={{ width: 26, height: 26 }}><path d="M3 17l6-6 4 4 8-8" /><path d="M15 7h6v6" /></svg>,
  cup: <svg className="i" viewBox="0 0 24 24" style={{ width: 26, height: 26 }}><path d="M7 4h10v5a5 5 0 0 1-10 0z" /><path d="M7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4M12 14v4M8 21h8M9 18h6" /></svg>,
  window: <svg className="i" viewBox="0 0 24 24" style={{ width: 26, height: 26 }}><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M2 20h20" /></svg>,
  chev: <svg className="i chev" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6" /></svg>,
  monitor: <svg className="i" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M2 20h20" /></svg>,
  team: <svg className="i" viewBox="0 0 24 24"><path d="M4 20h16M6 16v-4M10 16V8M14 16v-6M18 16V5" /></svg>,
  ai: <svg className="i" viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2" /><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" /><text x="12" y="14.5" fontSize="6" textAnchor="middle" fill="currentColor" stroke="none" fontWeight="700">AI</text></svg>,
}

const fmtDay = (d: string, year: boolean) =>
  new Date(`${d}T00:00:00`).toLocaleDateString('en-US', year ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' })

export function OpsCenter({ overview, layers, activeSeconds, idleSeconds, departments, appsData, trendPoints, periodLabel, still, runKey }: Props) {
  const navigate = useNavigate()
  const root = useRef<HTMLDivElement>(null)
  const resetRef = useRef<(() => void) | null>(null)
  const [gl, setGl] = useState(() => webglAvailable())
  const [ready, setReady] = useState(false)
  const [focused, setFocused] = useState(false)
  const loaded = ready || !gl
  const e = useEased(runKey, still, loaded)

  const total = layers.reduce((a, l) => a + l.seconds, 0)
  const activeShare = activeSeconds + idleSeconds > 0 ? (activeSeconds / (activeSeconds + idleSeconds)) * 100 : null
  const depts = (departments ?? []).filter((d) => d.employee_count > 0).sort((a, b) => b.employee_count - a.employee_count)
  const pods: PodData[] = depts.map((d) => ({
    name: d.department_name, employees: d.employee_count, withActivity: d.employees_with_activity,
    activePct: d.active_seconds + d.idle_seconds > 0 ? (d.active_seconds / (d.active_seconds + d.idle_seconds)) * 100 : null,
  }))
  const perEmployee = overview && overview.employees_with_activity > 0 ? total / overview.employees_with_activity : null
  const today = new Date().toISOString().slice(0, 10)
  const isToday = overview?.date_from === today && overview?.date_to === today
  const dateText = overview
    ? overview.date_from === overview.date_to ? fmtDay(overview.date_from, true) : `${fmtDay(overview.date_from, false)} – ${fmtDay(overview.date_to, true)}`
    : periodLabel

  // real insights in place of the design's sample figures
  const topApp = appsData && appsData.apps.length > 0 ? [...appsData.apps].sort((a, b) => b.total_seconds - a.total_seconds)[0] : null
  const bestDept = pods.filter((p) => p.activePct !== null).sort((a, b) => (b.activePct ?? 0) - (a.activePct ?? 0))[0]
  const covered = overview && overview.total_employees > 0 ? (overview.employees_with_activity / overview.total_employees) * 100 : null

  const go = (to: string) => navigate(to)
  const fullscreen = () => {
    const el = root.current
    if (!el) return
    if (document.fullscreenElement) void document.exitFullscreen()
    else void el.requestFullscreen?.()
  }

  return (
    <div ref={root} className={cn('ops', still && 'still')} data-testid="ops-center">
      {gl ? (
        <Suspense fallback={null}>
          <OpsScene pods={pods} daily={trendPoints.map((p) => p.active_seconds)} workingNow={overview?.working_now ?? 0} still={still}
            onFail={() => setGl(false)} onReady={() => setReady(true)} onFocus={setFocused} onReset={(r) => { resetRef.current = r }} />
        </Suspense>
      ) : (
        <div className="nogl">The 3D office needs WebGL, which this browser does not offer. All numbers are in the panels.</div>
      )}
      {gl && <div className="loader" style={{ opacity: ready ? 0 : 1 }}><div>T</div></div>}
      <div className="bokeh" style={{ left: -120, bottom: -140, width: 420, height: 300, background: 'radial-gradient(#2563eb,transparent 70%)', opacity: 0.55 }} />
      <div className="bokeh" style={{ right: -120, bottom: -160, width: 460, height: 320, background: 'radial-gradient(#2563eb,transparent 70%)', opacity: 0.5 }} />

      {loaded && (
        <div className="ui">
          <header className="fade ops-strip">
            <div className="ops-badge glass">
              <span className="live-dot" aria-hidden />
              <b>Workforce Operations Center</b>
              <small>{isToday ? `Today, ${dateText}` : dateText}</small>
            </div>
            <div className="hright">
              <button type="button" className="bell glass" title="Full screen" aria-label="Full screen" onClick={fullscreen}>
                <svg className="i" viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
              </button>
            </div>
          </header>

          <aside className="left">
            <section className="card glass fade" style={{ animationDelay: '.1s' }}>
              <h3>{I.bars}Workforce Overview</h3>
              <div className="gauge">
                <svg viewBox="0 0 220 200" aria-hidden>
                  <defs>
                    <linearGradient id="ops-gg" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor="#2563eb" /><stop offset="1" stopColor="#7cb8ff" /></linearGradient>
                    <filter id="ops-gl"><feGaussianBlur stdDeviation="4" /></filter>
                  </defs>
                  <path d="M36.4 152.5 A85 85 0 1 1 183.6 152.5" stroke="rgba(255,255,255,.14)" strokeWidth="20" fill="none" strokeLinecap="round" />
                  {activeShare !== null && (
                    <>
                      <path d="M36.4 152.5 A85 85 0 1 1 183.6 152.5" stroke="#3b82f6" strokeWidth="20" fill="none" strokeLinecap="round" filter="url(#ops-gl)" opacity=".55"
                        strokeDasharray={ARC} strokeDashoffset={ARC * (1 - (activeShare / 100) * e)} />
                      <path d="M36.4 152.5 A85 85 0 1 1 183.6 152.5" stroke="url(#ops-gg)" strokeWidth="20" fill="none" strokeLinecap="round"
                        strokeDasharray={ARC} strokeDashoffset={ARC * (1 - (activeShare / 100) * e)} />
                    </>
                  )}
                </svg>
                <div className="val">
                  <b>{activeShare === null ? '—' : `${Math.round(activeShare * e)}%`}</b>
                  <div>Active Share</div>
                  <span>Active ÷ (active + idle) time</span>
                </div>
              </div>
              <div className="stats">
                <div className="stat g"><div className="row"><span style={{ color: 'var(--green)' }}>{I.users}</span><b>{Math.round((overview?.working_now ?? 0) * e)}</b></div><p>Working Now</p></div>
                <div className="stat"><div className="row"><span style={{ color: 'var(--yellow)' }}>{I.moon}</span><b>{Math.round((overview?.on_break_now ?? 0) * e)}</b></div><p>On a Break Now</p></div>
                <div className="stat g"><div className="row"><span style={{ color: 'var(--green)' }}>{I.calcheck}</span><b className="na">Not set up yet</b></div><p>Attendance</p></div>
                <div className="stat r"><div className="row"><span style={{ color: 'var(--red)' }}>{I.warn}</span><b className="na">Not set up yet</b></div><p>Active Incidents</p></div>
              </div>
            </section>
            <section className="card glass fade" style={{ animationDelay: '.2s' }}>
              <h3><span style={{ color: 'var(--orange)' }}>{I.bolt}</span>Live Alerts<span className="badge">0</span></h3>
              <div className="al"><i className="dot" style={{ color: 'var(--mute)' }} /><p>Not set up yet<small>Trackora has no alert rules yet, so no alerts are raised.</small></p></div>
            </section>
          </aside>

          <div className="hero fade" style={{ animationDelay: '.15s', opacity: focused ? 0 : undefined }}>
            <div className="eb">WORKFORCE OPERATIONS CENTER</div>
            <h1>Real-time View of<br />Your Team’s <span>Productivity</span></h1>
            <p>Monitor work, applications, attendance and team performance — all in one place.</p>
          </div>

          <aside className="right">
            <section className="card glass fade" style={{ animationDelay: '.1s' }}>
              <h3>{I.clock}{isToday ? 'Today’s Work Time' : 'Work Time'}</h3>
              <div className="big">
                <b>{perEmployee !== null ? `${((perEmployee / 3600) * e).toFixed(1)} hrs` : '—'}</b>
                <span>{perEmployee !== null ? 'Avg per employee' : 'No activity data'}</span>
              </div>
              <div className="bar">
                {layers.map((l) => <i key={l.id} style={{ width: `${total > 0 ? (l.seconds / total) * 100 * e : 0}%`, background: LAYER_COLORS[l.id] }} />)}
              </div>
              <ul className="legend">
                {layers.map((l) => (
                  <li key={l.id}>
                    <em style={{ background: LAYER_COLORS[l.id], boxShadow: `0 0 8px ${LAYER_COLORS[l.id]}` }} />{l.title}
                    <span>{(l.seconds / 3600).toFixed(1)} hrs <small>({Math.round((l.seconds / Math.max(1, total)) * 100)}%)</small></span>
                  </li>
                ))}
              </ul>
            </section>
            <section className="card glass fade" style={{ animationDelay: '.2s' }}>
              <h3><span style={{ color: 'var(--yellow)' }}>{I.spark}</span>Key Insights</h3>
              <button type="button" className="ins w-full text-left" onClick={() => go('/analytics?tab=departments')}>
                <div className="ico" style={{ color: 'var(--green)' }}>{I.up}</div>
                <div><b>{bestDept ? `${Math.round(bestDept.activePct ?? 0)}%` : '—'}</b><p>{bestDept ? `Most active: ${bestDept.name}` : 'No department activity yet'}</p></div>{I.chev}
              </button>
              <button type="button" className="ins w-full text-left" onClick={() => go('/analytics?tab=applications')}>
                <div className="ico" style={{ color: 'var(--yellow)' }}>{I.window}</div>
                <div className="min-w-0"><b>{topApp ? `${Math.round(topApp.percent)}%` : '—'}</b><p className="truncate">{topApp ? `Top app: ${topApp.app_name}` : 'No application time yet'}</p></div>{I.chev}
              </button>
              <button type="button" className="ins w-full text-left" onClick={() => go('/analytics?tab=employees')}>
                <div className="ico" style={{ color: 'var(--yellow)' }}>{I.cup}</div>
                <div><b>{covered !== null ? `${Math.round(covered)}%` : '—'}</b><p>Employees with activity data</p></div>{I.chev}
              </button>
              <svg className="wave" viewBox="0 0 300 46" preserveAspectRatio="none" aria-hidden>
                <defs><linearGradient id="ops-wv" x1="0" x2="1"><stop offset="0" stopColor="#3b82f6" stopOpacity="0" /><stop offset=".5" stopColor="#60a5fa" stopOpacity=".9" /><stop offset="1" stopColor="#3b82f6" stopOpacity=".2" /></linearGradient></defs>
                <g fill="none" stroke="url(#ops-wv)" strokeWidth="1">
                  <path d="M0 40 C60 40 90 12 150 18 S240 44 300 10" /><path d="M0 42 C60 38 95 16 150 22 S240 44 300 14" opacity=".7" />
                  <path d="M0 44 C60 36 100 20 150 26 S240 44 300 18" opacity=".5" /><path d="M0 45 C60 34 105 24 150 30 S240 44 300 22" opacity=".35" />
                </g>
              </svg>
            </section>
          </aside>

          <div className="bottom glass fade" style={{ animationDelay: '.3s' }}>
            <button type="button" className="on" onClick={() => go('/analytics?tab=applications')}>{I.monitor}<span>App Usage Analysis</span></button>
            <button type="button" onClick={() => go('/analytics?tab=departments')}>{I.team}<span>Team Performance</span></button>
            <button type="button" onClick={() => go('/analytics?tab=employees')}>{I.users}<span>Employee Insights</span></button>
            <button type="button" onClick={() => go('/reports')}>{I.ai}<span>AI Reports</span></button>
            <button type="button" onClick={() => go('/analytics?tab=trends')}>{I.trend}<span>Productivity Trends</span></button>
          </div>
          {gl && (
            <div className="hint">
              <span>Drag to orbit · Ctrl + scroll to zoom · Click a team</span>
              <button type="button" onClick={() => resetRef.current?.()}>Reset view</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
