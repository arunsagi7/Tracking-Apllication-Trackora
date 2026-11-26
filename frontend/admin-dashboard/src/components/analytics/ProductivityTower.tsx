import { type ComponentType, lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { BarChart3, Boxes, Building2, CloudOff, Coffee, Moon, MonitorSmartphone, Pause, Play, TrendingUp } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { DataState } from '@/components/analytics/DataState'
import type { AppsResponse, DepartmentRow, Overview, TrendPoint } from '@/types/analytics'
import { CHART_COLORS, chartScale, formatBucket, formatDuration } from '@/utils/analytics'
import { cn } from '@/utils/cn'
import { OpsCenter } from '@/components/analytics/OpsCenter'
import { webglAvailable } from '@/components/analytics/orbitShared'
import { projector } from '@/components/analytics/towerGeometry'
import { Scene, type SceneKind } from '@/components/analytics/towerProps'
import './productivityTower.css'

const TowerScene = lazy(() => import('@/components/analytics/TowerScene'))

/**
 * "Workforce time, layer by layer": an animated isometric tower in the style of the Trackora infographic.
 * Every number comes from the analytics API. Nothing is estimated: a layer with no data is left out, and
 * application categories are only the ones an administrator assigned (Trackora never labels apps itself).
 */

interface Props {
  overview: Overview | null
  trendPoints: TrendPoint[]
  appsData?: AppsResponse | null
  departments?: DepartmentRow[] | null
  loading?: boolean
  error?: string | null
  onRetry?: () => void
}

type IconType = ComponentType<{ size?: number; strokeWidth?: number; color?: string; 'aria-hidden'?: boolean }>

interface Layer {
  id: string
  title: string
  description: string
  seconds: number
  color: string
  icon: IconType
}

type Period = 'range' | 'avg' | number

// ---- geometry (SVG user units) ---------------------------------------------------------------------------
const VIEW_W = 1000
const CX = 500
const HW = 165 // half width of a slab
const HD = HW / 2 // half "depth" in the 2:1 isometric projection
const CROWN_H = 78
const BODY_H = 250 // height shared by the layers in proportion to their time
const MIN_H = 26
const GAP = 118 // open space between layers, where each layer's scene stands
const TOP = 120
const CELL = 22 // size of one cube cell on the faces
// Building the tower: layers fall one after another from the bottom up; each lands before the next one falls.
const DROP_MS = 1150
const STAGGER_MS = 320
const LAND_AT = 0.62 // share of DROP_MS when the layer touches down (see pt-drop keyframes)
const dropAt = (order: number) => 200 + order * STAGGER_MS
const landAt = (order: number) => dropAt(order) + Math.round(DROP_MS * LAND_AT)
const CALLOUT_W = 270
const CALLOUT_H = 118

const COLORS = ['#E2542C', '#EA6A33', '#EF7F3B', '#F39446', '#F6A852']
const CROWN = '#D23A22'

function mix(hex: string, target: number, amount: number): string {
  const n = parseInt(hex.slice(1), 16)
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(c + (target - c) * amount))
  return `#${ch.map((c) => c.toString(16).padStart(2, '0')).join('')}`
}

const top = (y: number) => `${CX},${y} ${CX + HW},${y + HD} ${CX},${y + 2 * HD} ${CX - HW},${y + HD}`
const left = (y: number, h: number) => `${CX - HW},${y + HD} ${CX},${y + 2 * HD} ${CX},${y + 2 * HD + h} ${CX - HW},${y + HD + h}`
const right = (y: number, h: number) => `${CX},${y + 2 * HD} ${CX + HW},${y + HD} ${CX + HW},${y + HD + h} ${CX},${y + 2 * HD + h}`

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() => {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return false }
  })
  useEffect(() => {
    let mq: MediaQueryList
    try { mq = window.matchMedia('(prefers-reduced-motion: reduce)') } catch { return }
    const on = () => setReduced(mq.matches)
    mq.addEventListener?.('change', on)
    return () => mq.removeEventListener?.('change', on)
  }, [])
  return reduced
}

/** Counts from 0 to `target` once per `runKey` (no animation when `still`). */
function useCountUp(target: number, runKey: string, still: boolean, delay = 0) {
  const [value, setValue] = useState(0)
  useEffect(() => {
    if (still) return
    let frame = 0
    const start = performance.now() + delay
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / 1100))
      setValue(target * (1 - Math.pow(1 - t, 3)))
      if (t < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [target, runKey, still, delay])
  return still ? target : value
}

/** One layer: a box built from bevelled cube cells, lit from the upper left, with a sheen that sweeps across. */
function Slab({ y, h, color, id, sheenDelay }: { y: number; h: number; color: string; id: string; sheenDelay: number }) {
  return (
    <g>
      <polygon points={left(y, h)} fill={color} />
      <polygon points={left(y, h)} fill="url(#pt-cells-l)" />
      <polygon points={left(y, h)} fill="url(#pt-light-l)" />
      <polygon points={right(y, h)} fill={mix(color, 0, 0.24)} />
      <polygon points={right(y, h)} fill="url(#pt-cells-r)" />
      <polygon points={right(y, h)} fill="url(#pt-light-r)" />
      <polygon points={top(y)} fill={mix(color, 255, 0.14)} />
      <polygon points={top(y)} fill="url(#pt-cells-t)" />
      <polygon points={top(y)} fill="url(#pt-light-t)" />
      <clipPath id={`pt-clip-${id}`}><polygon points={left(y, h)} /></clipPath>
      <g clipPath={`url(#pt-clip-${id})`}>
        <rect className="pt-sheen" style={{ animationDelay: `${sheenDelay}ms` }} x={CX - HW - 80} y={y} width={110} height={2 * HD + h + 10} fill="url(#pt-sheen)" />
      </g>
      {/* rounded, light-catching edges */}
      <polyline points={`${CX - HW},${y + HD} ${CX},${y + 2 * HD} ${CX + HW},${y + HD}`} fill="none" stroke="rgba(255,255,255,0.6)" strokeWidth="1.6" />
      <polyline points={`${CX - HW},${y + HD} ${CX},${y} ${CX + HW},${y + HD}`} fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth="1.2" />
      <line x1={CX} y1={y + 2 * HD} x2={CX} y2={y + 2 * HD + h} stroke="rgba(255,255,255,0.35)" strokeWidth="1.4" />
      <line x1={CX - HW} y1={y + HD} x2={CX - HW} y2={y + HD + h} stroke="rgba(255,255,255,0.25)" strokeWidth="1" />
      <polyline points={`${CX - HW},${y + HD + h} ${CX},${y + 2 * HD + h} ${CX + HW},${y + HD + h}`} fill="none" stroke="rgba(60,10,0,0.35)" strokeWidth="1.4" />
    </g>
  )
}

function Pill({ seconds, pct, runKey, still, delay }: { seconds: number; pct: number | null; runKey: string; still: boolean; delay: number }) {
  const s = useCountUp(seconds, runKey, still, delay)
  const p = useCountUp(pct ?? 0, runKey, still, delay)
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-gradient-to-b from-[#E8562E] to-[#C93C1E] px-2.5 py-1 text-[14px] font-bold tabular-nums leading-none text-white shadow-sm">
      {formatDuration(Math.round(s))}
      {pct !== null && <span className="text-[12px] font-semibold opacity-90">({Math.round(p)}%)</span>}
    </span>
  )
}

export function ProductivityTower({ overview, trendPoints, appsData, departments = null, loading = false, error = null, onRetry }: Props) {
  const [view, setView] = useState<'ops' | 'tower' | 'chart'>('ops')
  const [period, setPeriod] = useState<Period>('range')
  const [animate, setAnimate] = useState(true)
  const [active, setActive] = useState<string | null>(null)
  const [gl, setGl] = useState(() => webglAvailable())
  const reduced = usePrefersReducedMotion()
  const still = !animate || reduced

  const days = useMemo(
    () => trendPoints.filter((p) => p.attendance_seconds > 0 || p.active_seconds > 0 || p.idle_seconds > 0 || p.break_seconds > 0),
    [trendPoints],
  )
  // A day chip that no longer exists (filters changed) falls back to the whole range.
  const effective: Period = typeof period === 'number' && !days[period] ? 'range' : period

  const totals = useMemo(() => {
    if (typeof effective === 'number') {
      const d = days[effective]
      return { attendance: d.attendance_seconds, active: d.active_seconds, idle: d.idle_seconds, brk: d.break_seconds }
    }
    const src = overview
      ? { attendance: overview.attendance_seconds, active: overview.active_seconds, idle: overview.idle_seconds, brk: overview.break_seconds }
      : days.reduce((a, d) => ({ attendance: a.attendance + d.attendance_seconds, active: a.active + d.active_seconds, idle: a.idle + d.idle_seconds, brk: a.brk + d.break_seconds }),
        { attendance: 0, active: 0, idle: 0, brk: 0 })
    if (effective === 'avg') {
      const n = Math.max(1, days.length)
      return { attendance: src.attendance / n, active: src.active / n, idle: src.idle / n, brk: src.brk / n }
    }
    return src
  }, [effective, days, overview])

  const layers: Layer[] = useMemo(() => {
    const notRecorded = Math.max(0, totals.attendance - totals.active - totals.idle)
    const all: Omit<Layer, 'color'>[] = [
      { id: 'active', title: 'Active Time', icon: MonitorSmartphone, seconds: totals.active,
        description: 'Keyboard or mouse in use, recorded by the desktop app.' },
      { id: 'idle', title: 'Idle Time', icon: Moon, seconds: totals.idle,
        description: 'App running, but no input past the idle threshold.' },
      { id: 'unrecorded', title: 'No Activity Data', icon: CloudOff, seconds: notRecorded,
        description: 'Clocked in while the desktop app was not recording (closed, offline or policy not accepted).' },
      { id: 'break', title: 'Break Time', icon: Coffee, seconds: totals.brk,
        description: 'Breaks taken during work sessions.' },
    ]
    return all.filter((l) => l.seconds > 0).map((l, i) => ({ ...l, color: COLORS[i % COLORS.length] }))
  }, [totals])

  const total = layers.reduce((a, l) => a + l.seconds, 0)
  const runKey = `${String(effective)}|${Math.round(total)}|${String(still)}`

  // ---- layout ---------------------------------------------------------------------------------------------
  const geo = useMemo(() => {
    const heights = layers.map((l) => Math.max(MIN_H, (l.seconds / Math.max(1, total)) * BODY_H))
    const slabs: { y: number; h: number }[] = []
    let y = TOP + CROWN_H + GAP
    for (const h of heights) { slabs.push({ y, h }); y += h + GAP }
    const towerBottom = (slabs.at(-1)?.y ?? TOP) + 2 * HD + (slabs.at(-1)?.h ?? CROWN_H)

    // Callouts: crown on the left, then alternate right/left; same-side boxes never overlap.
    const nextFree = { left: 0, right: 0 }
    const place = (side: 'left' | 'right', anchorY: number) => {
      const yBox = Math.max(anchorY - CALLOUT_H / 2, nextFree[side])
      nextFree[side] = yBox + CALLOUT_H + 16
      return yBox
    }
    const crownAnchor = { x: CX - HW / 2, y: TOP + 1.5 * HD + CROWN_H / 2 }
    const crownBox = { side: 'left' as const, y: place('left', crownAnchor.y - 40) }
    const boxes = slabs.map((s, i) => {
      const side = i % 2 === 0 ? 'right' as const : 'left' as const
      const anchor = { x: side === 'left' ? CX - HW / 2 : CX + HW / 2, y: s.y + 1.5 * HD + s.h / 2 }
      return { side, anchor, y: place(side, anchor.y) }
    })
    const height = Math.max(towerBottom + 60, nextFree.left, nextFree.right) + 10
    return { slabs, boxes, crownAnchor, crownBox, towerBottom, height }
  }, [layers, total])

  const categories = useMemo(() => {
    if (!appsData || appsData.total_seconds <= 0) return null
    return [...appsData.categories]
      .filter((c) => c.total_seconds > 0)
      .sort((a, b) => (a.category === null ? 1 : b.category === null ? -1 : b.total_seconds - a.total_seconds))
  }, [appsData])
  const assigned = categories?.some((c) => c.category !== null) ?? false

  const sc = chartScale(Math.max(0, ...trendPoints.flatMap((p) => [p.attendance_seconds, p.active_seconds, p.idle_seconds, p.break_seconds])))
  const periodLabel = effective === 'range' ? 'Whole selected range' : effective === 'avg'
    ? `Average per day (${days.length} day${days.length === 1 ? '' : 's'} with data)` : formatBucket(days[effective].bucket, 'day')

  const crownCallout = (delay: number) => (
    <div className="pt-callout h-full" style={{ animationDelay: `${delay}ms` }}>
      <div className="pt-callout-box h-full rounded-xl px-1">
        <Pill seconds={total} pct={null} runKey={runKey} still={still} delay={delay} />
        <p className="mt-1.5 text-[18px] font-semibold leading-tight tracking-tight text-[#2E1A10]">Total Recorded Time</p>
        <p className="mt-0.5 text-[12.5px] leading-snug text-[#5A4636]">
          Attendance {formatDuration(Math.round(totals.attendance))} plus breaks {formatDuration(Math.round(totals.brk))}
          {overview && effective === 'range' ? ` · ${overview.employees_with_activity} employee(s) with activity data` : ''}.
        </p>
      </div>
    </div>
  )
  const layerCallout = (l: Layer, delay: number) => {
    const isActive = active === l.id
    return (
      <div className="pt-callout h-full" style={{ animationDelay: `${delay}ms` }}>
        <div className={cn('pt-callout-box h-full rounded-xl px-1', isActive && 'is-active', active && !isActive && 'is-dim')}>
          <Pill seconds={l.seconds} pct={(l.seconds / total) * 100} runKey={runKey} still={still} delay={delay} />
          <p className="mt-1.5 text-[18px] font-semibold leading-tight tracking-tight text-[#2E1A10]">{l.title}</p>
          <p className="mt-0.5 text-[12.5px] leading-snug text-[#5A4636]">{l.description}</p>
        </div>
      </div>
    )
  }
  const towerLabel = `Tower of ${formatDuration(Math.round(total))} recorded time: ` + layers.map((l) => `${l.title} ${formatDuration(Math.round(l.seconds))}`).join(', ')
  const use3d = gl && view === 'tower' && total > 0
  const sceneProps = {
    layers: layers.map((l) => ({ id: l.id, title: l.title, seconds: l.seconds, color: l.color, scene: l.id as SceneKind })),
    crownColor: CROWN, still, runKey, active, onActive: setActive, dropAt, landAt, ariaLabel: towerLabel,
    onFail: () => setGl(false),
    renderCallout: (id: string, delay: number) => {
      if (id === 'crown') return crownCallout(delay)
      const l = layers.find((x) => x.id === id)
      return l ? layerCallout(l, delay) : null
    },
  }

  const isDarkOps = view === 'ops'

  const chip = (on: boolean) => cn(
    'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
    on
      ? 'border-[#1d4ed8] bg-[#2563eb] text-white shadow-sm'
      : isDarkOps
        ? 'border-[#2a3a5c] bg-[#16223a] text-[#eef3fb] hover:border-[#3b82f6]'
        : 'border-[#dbe3ee] bg-white text-ink hover:border-[#3b82f6]',
  )

  const svgTower = (
              <svg key={runKey} viewBox={`0 0 ${VIEW_W} ${geo.height}`} className="h-auto w-full" role="img"
                aria-label={`Tower of ${formatDuration(Math.round(total))} recorded time: ` + layers.map((l) => `${l.title} ${formatDuration(Math.round(l.seconds))}`).join(', ')}>
                <defs>
                  {/* bevelled cube cells: a light edge on top/left, a dark edge on bottom/right of every cell */}
                  {([['l', 'skewY(26.565)'], ['r', 'skewY(-26.565)'], ['t', 'matrix(1 0.5 -1 0.5 0 0)']] as const).map(([k, tf]) => (
                    <pattern key={k} id={`pt-cells-${k}`} width={CELL} height={CELL} patternUnits="userSpaceOnUse" patternTransform={tf}>
                      <rect width={CELL} height={CELL} fill="url(#pt-cell-shade)" />
                      <path d={`M0.5 ${CELL - 0.5}V0.5H${CELL - 0.5}`} fill="none" stroke="rgba(255,255,255,0.26)" strokeWidth="1.2" />
                      <path d={`M${CELL - 0.5} 0.5V${CELL - 0.5}H0.5`} fill="none" stroke="rgba(70,15,0,0.22)" strokeWidth="1.2" />
                    </pattern>
                  ))}
                  <linearGradient id="pt-cell-shade" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#fff" stopOpacity="0.10" />
                    <stop offset="1" stopColor="#000" stopOpacity="0.08" />
                  </linearGradient>
                  {/* lighting across each face */}
                  <linearGradient id="pt-light-l" x1="0" y1="0" x2="0.35" y2="1">
                    <stop offset="0" stopColor="#fff" stopOpacity="0.20" />
                    <stop offset="0.55" stopColor="#fff" stopOpacity="0" />
                    <stop offset="1" stopColor="#3A0E00" stopOpacity="0.22" />
                  </linearGradient>
                  <linearGradient id="pt-light-r" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#3A0E00" stopOpacity="0.05" />
                    <stop offset="1" stopColor="#3A0E00" stopOpacity="0.32" />
                  </linearGradient>
                  <linearGradient id="pt-light-t" x1="0.5" y1="0" x2="0.5" y2="1">
                    <stop offset="0" stopColor="#fff" stopOpacity="0.30" />
                    <stop offset="1" stopColor="#fff" stopOpacity="0.02" />
                  </linearGradient>
                  {/* the shadow an upper layer casts on the one below */}
                  <linearGradient id="pt-ao" x1="0.5" y1="0" x2="0.5" y2="1">
                    <stop offset="0" stopColor="#3A0E00" stopOpacity="0.55" />
                    <stop offset="0.75" stopColor="#3A0E00" stopOpacity="0.10" />
                    <stop offset="1" stopColor="#3A0E00" stopOpacity="0" />
                  </linearGradient>
                  <linearGradient id="pt-glass" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#fff" stopOpacity="0.22" />
                    <stop offset="1" stopColor="#fff" stopOpacity="0" />
                  </linearGradient>
                  <linearGradient id="pt-sheen" x1="0" x2="1" y1="0" y2="0">
                    <stop offset="0" stopColor="#fff" stopOpacity="0" />
                    <stop offset="0.5" stopColor="#fff" stopOpacity="0.32" />
                    <stop offset="1" stopColor="#fff" stopOpacity="0" />
                  </linearGradient>
                  <radialGradient id="pt-floor">
                    <stop offset="0" stopColor="#7A2E12" stopOpacity="0.55" />
                    <stop offset="1" stopColor="#7A2E12" stopOpacity="0" />
                  </radialGradient>
                  <filter id="pt-blur" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.2" /></filter>
                  <radialGradient id="pt-dust">
                    <stop offset="0.55" stopColor="#FFF1E4" stopOpacity="0" />
                    <stop offset="0.8" stopColor="#FFF1E4" stopOpacity="0.85" />
                    <stop offset="1" stopColor="#FFF1E4" stopOpacity="0" />
                  </radialGradient>
                </defs>

                {/* floor shadow */}
                <ellipse className="pt-shadow" cx={CX} cy={geo.towerBottom + 8} rx={HW * 1.35} ry={HD * 0.75} fill="url(#pt-floor)" />

                <g>
                  {/* paint from the bottom up: each layer, its scene, then the next layer over them */}
                  {[...layers.keys()].reverse().map((i) => {
                    const l = layers[i]
                    const { y, h } = geo.slabs[i]
                    const delay = dropAt(layers.length - 1 - i)
                    const pct = (l.seconds / total) * 100
                    const Icon = l.icon
                    const isActive = active === l.id
                    return (
                      <g key={l.id}>
                        {/* dust and a darker contact shadow when the layer lands on the one below */}
                        <ellipse className="pt-dust" style={{ animationDelay: `${landAt(layers.length - 1 - i)}ms` }}
                          cx={CX} cy={y + HD + h} rx={HW * 1.02} ry={HD * 1.02} fill="url(#pt-dust)" />
                        <g className="pt-drop" style={{ animationDelay: `${delay}ms` }}>
                        <g className={cn('pt-lift', isActive && 'is-active')}
                          tabIndex={0} role="button" aria-label={`${l.title}: ${formatDuration(Math.round(l.seconds))}, ${Math.round(pct)}%`}
                          onMouseEnter={() => setActive(l.id)} onFocus={() => setActive(l.id)} onBlur={() => setActive(null)}
                          style={{ cursor: 'pointer', outline: 'none' }}>
                          <Slab y={y} h={h} color={l.color} id={l.id} sheenDelay={2000 + i * 500} />
                          {/* shadow cast by the layer above */}
                          <polygon points={top(y)} fill="url(#pt-ao)" />
                          {/* icon tile on the right face */}
                          {h >= 38 && (
                            <g transform={`matrix(1 -0.5 0 1 ${CX + HW * 0.55 - 21} ${y + 2 * HD - 0.5 * (HW * 0.55 - 21) + h / 2 - 21})`}>
                              <rect width="42" height="42" rx="9" fill={mix(l.color, 0, 0.42)} opacity="0.9" />
                              <rect width="42" height="21" rx="9" fill="#fff" opacity="0.08" />
                              <g transform="translate(10 10)"><Icon size={22} strokeWidth={2.2} color="#FFF4EA" aria-hidden /></g>
                            </g>
                          )}
                          <Scene kind={l.id as SceneKind} P={projector(CX, y)} size={HW} />
                        </g>
                        </g>
                      </g>
                    )
                  })}

                  {/* crown: total */}
                  <ellipse className="pt-dust" style={{ animationDelay: `${landAt(layers.length)}ms` }}
                    cx={CX} cy={TOP + HD + CROWN_H} rx={HW * 1.02} ry={HD * 1.02} fill="url(#pt-dust)" />
                  <g className="pt-drop" style={{ animationDelay: `${dropAt(layers.length)}ms` }}>
                    <Slab y={TOP} h={CROWN_H} color={CROWN} id="crown" sheenDelay={1600} />
                    {/* "Trackora" mark on the right face */}
                    <g transform={`matrix(1 -0.5 0 1 ${CX + 22} ${TOP + 2 * HD + CROWN_H / 2 - 18})`}>
                      <rect width="34" height="34" rx="8" fill="#F5873D" />
                      <rect width="34" height="17" rx="8" fill="#fff" opacity="0.15" />
                      <text x="17" y="25" textAnchor="middle" fontSize="22" fontWeight="800" fill="#fff">T</text>
                      <text x="44" y="20" fontSize="19" fontWeight="700" fill="#FFF4EA">Trackora</text>
                      <text x="44" y="33" fontSize="9.5" fill="#FFE2CC">Workforce Intelligence</text>
                    </g>
                    <Scene kind="crown" P={projector(CX, TOP)} size={HW} />
                  </g>
                </g>
                {/* connectors and callouts (hidden on small screens, where a list is shown instead) */}
                <g className="max-sm:hidden">
                  {[{ id: 'total', anchor: geo.crownAnchor, box: geo.crownBox, delay: landAt(layers.length) },
                    ...layers.map((l, i) => ({ id: l.id, anchor: geo.boxes[i].anchor, box: geo.boxes[i], delay: landAt(layers.length - 1 - i) }))]
                    .map(({ id, anchor, box, delay }) => {
                      const boxX = box.side === 'left' ? 20 : VIEW_W - 20 - CALLOUT_W
                      const edgeX = box.side === 'left' ? boxX + CALLOUT_W : boxX
                      const midY = box.y + 22
                      const elbowX = box.side === 'left' ? edgeX + 24 : edgeX - 24
                      return (
                        <path key={`line-${id}`} className="pt-line" pathLength={1} style={{ animationDelay: `${delay}ms` }}
                          d={`M${edgeX},${midY} H${elbowX} V${anchor.y} H${anchor.x}`} fill="none" stroke="#D9481F" strokeWidth="1.6" />
                      )
                    })}
                  {[geo.crownAnchor, ...geo.boxes.map((b) => b.anchor)].map((a, i) => (
                    <g key={`dot-${i}`}>
                      <circle cx={a.x} cy={a.y} r="7" fill="#fff" opacity="0.85" />
                      <circle className="pt-dot" style={{ animationDelay: `${i * 300}ms` }} cx={a.x} cy={a.y} r="4" fill="#D9481F" />
                    </g>
                  ))}

                  {/* crown callout */}
                  <foreignObject x={20} y={geo.crownBox.y} width={CALLOUT_W} height={CALLOUT_H}>
                    <div className="pt-callout h-full" style={{ animationDelay: `${landAt(layers.length)}ms` }}>
                      <div className="pt-callout-box h-full rounded-xl px-1">
                        <Pill seconds={total} pct={null} runKey={runKey} still={still} delay={landAt(layers.length)} />
                        <p className="mt-1.5 text-[18px] font-semibold leading-tight tracking-tight text-[#2E1A10]">Total Recorded Time</p>
                        <p className="mt-0.5 text-[12.5px] leading-snug text-[#5A4636]">
                          Attendance {formatDuration(Math.round(totals.attendance))} plus breaks {formatDuration(Math.round(totals.brk))}
                          {overview && effective === 'range' ? ` · ${overview.employees_with_activity} employee(s) with activity data` : ''}.
                        </p>
                      </div>
                    </div>
                  </foreignObject>

                  {layers.map((l, i) => {
                    const b = geo.boxes[i]
                    const x = b.side === 'left' ? 20 : VIEW_W - 20 - CALLOUT_W
                    const delay = landAt(layers.length - 1 - i)
                    const isActive = active === l.id
                    return (
                      <foreignObject key={`co-${l.id}`} x={x} y={b.y} width={CALLOUT_W} height={CALLOUT_H}>
                        <div className="pt-callout h-full" style={{ animationDelay: `${delay}ms` }}>
                          <div className={cn('pt-callout-box h-full rounded-xl px-1', isActive && 'is-active', active && !isActive && 'is-dim')}
                            onMouseEnter={() => setActive(l.id)}>
                            <Pill seconds={l.seconds} pct={(l.seconds / total) * 100} runKey={runKey} still={still} delay={delay} />
                            <p className="mt-1.5 text-[18px] font-semibold leading-tight tracking-tight text-[#2E1A10]">{l.title}</p>
                            <p className="mt-0.5 text-[12.5px] leading-snug text-[#5A4636]">{l.description}</p>
                          </div>
                        </div>
                      </foreignObject>
                    )
                  })}
                </g>
              </svg>
  )

  return (
    <section
      className={cn(
        'w-full overflow-hidden transition-colors',
        isDarkOps ? 'border-b border-[#1e2a44] bg-[#0b1220]' : 'border-b border-[#e2e8f0] bg-[#f8fafc]'
      )}
      aria-labelledby="pt-title"
    >
      {/* controls */}
      <div
        className={cn(
          'flex flex-wrap items-center gap-2 border-b px-4 py-3 sm:px-6 transition-colors',
          isDarkOps ? 'border-[#1e2a44] bg-[#0f1a2e] text-[#dbe4f3]' : 'border-[#e2e8f0] bg-[#f1f5f9]'
        )}
      >
        <span className={cn('mr-1 text-xs font-semibold tracking-wide uppercase', isDarkOps ? 'text-[#a9b6cc]' : 'text-ink-muted')}>Period:</span>
        <button type="button" className={chip(effective === 'range')} aria-pressed={effective === 'range'} onClick={() => setPeriod('range')}>Selected range</button>
        <button type="button" className={chip(effective === 'avg')} aria-pressed={effective === 'avg'} onClick={() => setPeriod('avg')} disabled={days.length === 0}>Per-day average</button>
        {days.map((d, i) => (
          <button key={d.bucket} type="button" className={chip(effective === i)} aria-pressed={effective === i} onClick={() => setPeriod(i)}>
            {formatBucket(d.bucket, 'day')}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-2">
          {view !== 'chart' && (
            <button type="button" onClick={() => setAnimate((a) => !a)} aria-pressed={animate}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                isDarkOps ? 'border-[#2a3a5c] bg-[#16223a] text-[#eef3fb] hover:border-[#3b82f6]' : 'border-[#dbe3ee] bg-white text-ink hover:border-[#3b82f6]'
              )}>
              {animate ? <Pause size={13} aria-hidden /> : <Play size={13} aria-hidden />} Animation {animate ? 'on' : 'off'}
            </button>
          )}
          <div className={cn(
            'inline-flex rounded-full border p-0.5 transition-colors',
            isDarkOps ? 'border-[#2a3a5c] bg-[#16223a]' : 'border-[#dbe3ee] bg-white'
          )} role="group" aria-label="View">
            <button type="button" aria-pressed={view === 'ops'} onClick={() => setView('ops')}
              className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors', view === 'ops' ? 'bg-[#2563eb] text-white shadow-sm' : isDarkOps ? 'text-[#a9b6cc] hover:text-white' : 'text-ink')}>
              <Building2 size={13} aria-hidden /> 3D office
            </button>
            <button type="button" aria-pressed={view === 'tower'} onClick={() => setView('tower')}
              className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors', view === 'tower' ? 'bg-[#2563eb] text-white shadow-sm' : isDarkOps ? 'text-[#a9b6cc] hover:text-white' : 'text-ink')}>
              <Boxes size={13} aria-hidden /> Tower
            </button>
            <button type="button" aria-pressed={view === 'chart'} onClick={() => setView('chart')}
              className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors', view === 'chart' ? 'bg-[#2563eb] text-white shadow-sm' : isDarkOps ? 'text-[#a9b6cc] hover:text-white' : 'text-ink')}>
              <BarChart3 size={13} aria-hidden /> Bar chart
            </button>
          </div>
          <Link to="/analytics"
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
              isDarkOps ? 'border-[#2a3a5c] bg-[#16223a] text-[#eef3fb] hover:border-[#3b82f6]' : 'border-[#dbe3ee] bg-white text-ink hover:border-[#3b82f6]'
            )}>
            <TrendingUp size={13} aria-hidden /> Analytics
          </Link>
        </div>
      </div>

      <DataState loading={loading} error={error} hasData={overview !== null || trendPoints.length > 0} onRetry={onRetry}
        empty={total === 0 && view !== 'ops'} emptyIcon={Boxes} emptyTitle="Nothing to chart yet">
        {view === 'chart' ? (
          <div className="p-5">
            <h2 id="pt-title" className="text-sm font-semibold text-ink">Daily comparison</h2>
            <p className="text-xs text-ink-muted">Per day, in {sc.word}: attendance, active, idle and break side by side</p>
            <div className="mt-3 h-72" data-testid="overview-chart">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={trendPoints.map((p) => ({
                  day: formatBucket(p.bucket, 'day'), Attendance: sc.to(p.attendance_seconds), Active: sc.to(p.active_seconds),
                  Idle: sc.to(p.idle_seconds), Break: sc.to(p.break_seconds) }))}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" vertical={false} />
                  <XAxis dataKey="day" tick={{ fontSize: 12, fill: '#6B7280' }} />
                  <YAxis tick={{ fontSize: 12, fill: '#6B7280' }} unit={sc.suffix} />
                  <Tooltip formatter={(v) => sc.fmt(v)} />
                  <Legend />
                  <Bar dataKey="Attendance" fill={CHART_COLORS.attendance} radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Active" fill={CHART_COLORS.active} radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Idle" fill={CHART_COLORS.idle} radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Break" fill={CHART_COLORS.break} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        ) : view === 'ops' ? (
          <>
          {total === 0 && (
            <div role="note" className="flex items-center gap-2 border-b border-[#2a3a5c] bg-[#16223a] px-5 py-2.5 text-xs text-[#a9b6cc]">
              <Boxes size={14} aria-hidden />
              <span><b className="font-semibold text-[#eef3fb]">Nothing to chart yet</b> · No activity was recorded for the selected dates. The office fills in once employees clock in with the desktop app.</span>
            </div>
          )}
          <OpsCenter overview={overview} layers={layers} activeSeconds={totals.active} idleSeconds={totals.idle}
            departments={departments} appsData={appsData} trendPoints={trendPoints} periodLabel={periodLabel} still={still} runKey={runKey} />
          </>
        ) : (
          <div className={cn('pt-scene px-4 pb-6 pt-5 sm:px-6', still && 'pt-still')} data-testid="productivity-tower">
            {/* heading, in the poster's style */}
            <div className="mx-auto flex max-w-5xl flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-base font-medium tracking-wide text-[#B4532A]">Visualizing the</p>
                <h2 id="pt-title" className="text-3xl font-bold leading-tight tracking-tight text-[#3B1F14] sm:text-4xl">Workforce Productivity</h2>
                <p className="text-sm font-medium text-[#8A5A3B]">with Trackora · {periodLabel}</p>
              </div>
              <p className="max-w-sm border-l-4 border-[#D9481F] pl-3 text-sm text-[#5A4636]">
                Each layer is real time recorded for your team in this period, drawn to scale. Layers without data are left out, nothing is estimated.
              </p>
            </div>

            {/* the tower */}
            <div className="mx-auto mt-2 max-w-5xl" onMouseLeave={() => setActive(null)}>
              {use3d
                ? <Suspense fallback={svgTower}><TowerScene {...sceneProps} /></Suspense>
                : svgTower}
            </div>

            {/* list: shown on small screens, read by screen readers everywhere */}
            <ul className="mx-auto mt-2 grid max-w-xl gap-2 sm:sr-only">
              <li className="flex items-center justify-between rounded-lg border border-[#F0DFCF] bg-white px-3 py-2 text-sm">
                <span className="font-semibold text-ink">Total recorded time</span><span>{formatDuration(Math.round(total))}</span>
              </li>
              {layers.map((l) => (
                <li key={`li-${l.id}`} className="flex items-center justify-between rounded-lg border border-[#F0DFCF] bg-white px-3 py-2 text-sm">
                  <span className="flex items-center gap-2 font-medium text-ink"><span className="h-3 w-3 rounded-sm" style={{ background: l.color }} />{l.title}</span>
                  <span>{formatDuration(Math.round(l.seconds))} ({Math.round((l.seconds / total) * 100)}%)</span>
                </li>
              ))}
            </ul>

            {/* application categories (admin-assigned only) */}
            <div className="mx-auto mt-6 max-w-5xl rounded-xl border border-[#F0DFCF] bg-white/70 p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-base font-semibold text-[#2E1A10]">Application time by category</h3>
                <p className="text-xs text-ink-muted">Whole selected range{typeof effective === 'number' || effective === 'avg' ? ' (not split per day)' : ''}</p>
              </div>
              {!categories || categories.length === 0 ? (
                <p className="mt-2 text-sm text-ink-muted">No application time was recorded in this range.</p>
              ) : (
                <>
                  <div className="mt-3 flex h-5 w-full overflow-hidden rounded-full bg-[#F5E6D8]" key={`bar-${runKey}`}>
                    {categories.map((c, i) => (
                      <div key={c.category ?? 'none'} className="pt-bar h-full" title={`${c.category ?? 'Uncategorised'}: ${formatDuration(c.total_seconds)}`}
                        style={{ width: `${c.percent}%`, background: c.category === null ? '#D6C3B2' : COLORS[i % COLORS.length], animationDelay: `${300 + i * 120}ms` }} />
                    ))}
                  </div>
                  <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
                    {categories.map((c, i) => (
                      <li key={`cat-${c.category ?? 'none'}`} className="flex items-center gap-2">
                        <span className="h-3 w-3 rounded-sm" style={{ background: c.category === null ? '#D6C3B2' : COLORS[i % COLORS.length] }} />
                        <span className="font-medium text-ink">{c.category ?? 'Uncategorised'}</span>
                        <span className="text-ink-muted">{formatDuration(c.total_seconds)} ({Math.round(c.percent)}%)</span>
                      </li>
                    ))}
                  </ul>
                  {!assigned && (
                    <p className="mt-2 text-xs text-ink-muted">
                      No categories are assigned yet. Trackora never labels an application productive or unproductive by itself; assign categories under Analytics → Applications to see layers such as Meetings or Communication here.
                    </p>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </DataState>
    </section>
  )
}
