import type { KeyboardEvent } from 'react'
import { colorFor, initials, type StageProps } from '@/components/analytics/orbitShared'
import { CHART_COLORS, formatDuration } from '@/utils/analytics'

/** Flat SVG version of the orbit. It is the fallback when WebGL is unavailable (and the first paint while the 3D scene loads). */

const W = 1200
const H = 700
const CX = 600
// tier rings, from the cap down to the base of the dome
const CAP = { cy: 112, rx: 150, ry: 22 }
const DEPT = { cy: 215, rx: 300, ry: 46 }
const EMP = { cy: 372, rx: 450, ry: 70 }
const BASE = { cy: 532, rx: 540, ry: 72 }
const RINGS = [CAP, DEPT, EMP, BASE]
const DEG = Math.PI / 180

const front = (ring: { cy: number; ry: number }) => ring.cy + ring.ry

/** Position on a ring for a slot `offset` steps from the front (negative = left). */
function slot(ring: { cy: number; rx: number; ry: number }, offset: number, step: number) {
  const theta = offset * step * DEG
  const depth = Math.cos(theta) // 1 at the front, -1 at the back
  return { x: CX + ring.rx * Math.sin(theta), y: ring.cy + ring.ry * depth, near: (depth + 1) / 2 }
}

/** Signed distance of item `i` from the selected item, wrapping around the ring. */
const offsetOf = (i: number, sel: number, n: number) => ((i - sel + n + Math.floor(n / 2)) % n) - Math.floor(n / 2)

const CSS = `
.orb-float{animation:orb-float 6s ease-in-out infinite alternate}
.orb-pulse{transform-box:fill-box;transform-origin:center;animation:orb-pulse 2.8s ease-in-out infinite}
.orb-twinkle{animation:orb-twinkle 4.5s ease-in-out infinite}
.orb-flow{stroke-dasharray:.07 .93;animation:orb-flow 2.4s linear infinite}
.orb-draw{stroke-dasharray:1;animation:orb-draw 1s cubic-bezier(.3,.7,.2,1) both}
.orb-in{animation:orb-in .75s cubic-bezier(.2,.8,.2,1) both}
.orb-glow{animation:orb-glow 3.2s ease-in-out infinite}
.orb-node{transition:transform .9s cubic-bezier(.22,.9,.2,1),opacity .6s}
@keyframes orb-float{from{transform:translateY(-2.5px)}to{transform:translateY(2.5px)}}
@keyframes orb-pulse{0%,100%{transform:scale(1);opacity:.55}50%{transform:scale(1.22);opacity:.1}}
@keyframes orb-twinkle{0%,100%{opacity:.35}50%{opacity:1}}
@keyframes orb-flow{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}
@keyframes orb-draw{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}
@keyframes orb-in{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:translateY(0)}}
@keyframes orb-glow{0%,100%{opacity:.55}50%{opacity:.95}}
@media (prefers-reduced-motion:reduce){.orb-float,.orb-pulse,.orb-twinkle,.orb-flow,.orb-draw,.orb-in,.orb-glow{animation:none!important}.orb-node{transition:none!important}}
`

/** A glass-rimmed circular badge drawn at the origin (the caller positions and scales it). */
function Badge({ label, color, glow, selected }: { label: string; color: string; glow?: 'red' | 'blue'; selected?: boolean }) {
  return (
    <>
      {glow && <circle r="46" fill={`url(#orb-halo-${glow})`} className="orb-glow" />}
      {selected && glow && <circle r="36" fill="none" stroke={glow === 'red' ? '#F87171' : '#3B82F6'} strokeWidth="2" className="orb-pulse" />}
      <circle r="35" fill="#FFFFFF" stroke="url(#orb-rim)" strokeWidth="2.5" filter="url(#orb-drop)" />
      <circle r="29" fill={color} />
      <circle r="29" fill="url(#orb-gloss)" />
      <path d="M-20,-9 A22,22 0 0 1 8,-21" fill="none" stroke="#FFFFFF" strokeOpacity=".55" strokeWidth="3" strokeLinecap="round" />
      <text y="7" textAnchor="middle" fontSize="19" fontWeight="700" fill="#FFFFFF">{label}</text>
    </>
  )
}

export function OrbitSvg({ items, selected, selIndex, departments, apps: appList, status, onSelect, onOpen }: StageProps) {
  const n = items.length
  const step = Math.min(33, 360 / n)
  const empFront = { x: CX, y: front(EMP) }
  const deptFront = { x: CX, y: front(DEPT) }
  const others = departments.filter((d) => d.id !== selected.department_id).slice(0, 8)
  const deptName = selected.department_name

  const apps = appList.slice(0, 5)
  const appNodes = apps.map((a, j) => {
    const dx = (j - (apps.length - 1) / 2) * 152
    return { app: a, x: CX + dx, y: BASE.cy + BASE.ry * Math.sqrt(Math.max(0, 1 - (dx / BASE.rx) ** 2)) }
  })
  const fromY = empFront.y + 50
  const press = (id: string) => (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (id === selected.employee_id) onOpen(id); else onSelect(id) }
  }

  // meridians: where they cross each ring, used for the grid dots and the glass network lines
  const meridians = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((m) => RINGS.map((r) => {
    const x = CX + (m / 4.6) * r.rx
    return { x, y: r.cy + r.ry * Math.sqrt(Math.max(0, 1 - ((x - CX) / r.rx) ** 2)) }
  }))
  const band = (a: typeof CAP, b: typeof CAP) =>
    `M${CX - a.rx},${a.cy} Q${CX - b.rx - 14},${(a.cy + b.cy) / 2} ${CX - b.rx},${b.cy} A${b.rx},${b.ry} 0 0 0 ${CX + b.rx},${b.cy} Q${CX + b.rx + 14},${(a.cy + b.cy) / 2} ${CX + a.rx},${a.cy} A${a.rx},${a.ry} 0 0 1 ${CX - a.rx},${a.cy}Z`
  const deptLine = `M${CX},${deptFront.y + 44} L${CX},${empFront.y - 50}`
  const msgY = BASE.cy + 100

  return (
    <>
      <style>{CSS}</style>
        <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="group" aria-label="Employee orbit view">
          <defs>
            <linearGradient id="orb-glass" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#FFFFFF" stopOpacity=".85" />
              <stop offset="1" stopColor="#C9D7EA" stopOpacity=".28" />
            </linearGradient>
            <linearGradient id="orb-edge" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#FFFFFF" stopOpacity=".2" /><stop offset=".5" stopColor="#FFFFFF" /><stop offset="1" stopColor="#FFFFFF" stopOpacity=".2" />
            </linearGradient>
            <linearGradient id="orb-rim" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#FFFFFF" /><stop offset="1" stopColor="#CBD5E1" />
            </linearGradient>
            <radialGradient id="orb-gloss" cx=".35" cy=".25" r=".9">
              <stop offset="0" stopColor="#FFFFFF" stopOpacity=".42" /><stop offset=".6" stopColor="#FFFFFF" stopOpacity="0" /><stop offset="1" stopColor="#000000" stopOpacity=".18" />
            </radialGradient>
            <radialGradient id="orb-halo-red"><stop offset=".55" stopColor="#F87171" stopOpacity=".55" /><stop offset="1" stopColor="#F87171" stopOpacity="0" /></radialGradient>
            <radialGradient id="orb-halo-blue"><stop offset=".55" stopColor="#3B82F6" stopOpacity=".5" /><stop offset="1" stopColor="#3B82F6" stopOpacity="0" /></radialGradient>
            <radialGradient id="orb-floor"><stop offset="0" stopColor="#FB923C" stopOpacity=".5" /><stop offset="1" stopColor="#FB923C" stopOpacity="0" /></radialGradient>
            <radialGradient id="orb-shine" cx=".5" cy=".12" r=".7"><stop offset="0" stopColor="#FFFFFF" stopOpacity=".9" /><stop offset="1" stopColor="#FFFFFF" stopOpacity="0" /></radialGradient>
            <filter id="orb-drop" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="0" dy="7" stdDeviation="6" floodColor="#334155" floodOpacity=".28" /></filter>
            <filter id="orb-blur" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="5" /></filter>
            <filter id="orb-line-glow" x="-30%" y="-10%" width="160%" height="120%">
              <feGaussianBlur stdDeviation="3.2" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
            </filter>
          </defs>

          {/* soft floor shadow and the warm light under the base ring */}
          <ellipse cx={CX} cy={BASE.cy + 62} rx="560" ry="38" fill="#94A3B8" opacity=".18" filter="url(#orb-blur)" />
          <ellipse cx={CX} cy={BASE.cy + 58} rx="470" ry="26" fill="url(#orb-floor)" className="orb-glow" />

          {/* glass shells: cap, then three tiers */}
          <ellipse cx={CX} cy={CAP.cy} rx={CAP.rx} ry={CAP.ry} fill="url(#orb-glass)" stroke="#FFFFFF" strokeWidth="2" />
          {[[CAP, DEPT], [DEPT, EMP], [EMP, BASE]].map(([a, b], i) => (
            <path key={i} d={band(a, b)} fill="url(#orb-glass)" stroke="#D5E0EE" strokeWidth="1.2" />
          ))}
          <ellipse cx={CX} cy={DEPT.cy - 40} rx="210" ry="70" fill="url(#orb-shine)" opacity=".7" />

          {/* network of glass lines and glowing nodes (decoration) */}
          {meridians.map((pts, mi) => (
            <polyline key={mi} points={pts.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke="#FFFFFF" strokeOpacity=".9" strokeWidth="1" />
          ))}
          {meridians.flatMap((pts, mi) => pts.slice(1).map((p, k) => (
            <circle key={`${mi}-${k}`} cx={p.x} cy={p.y} r="2.4" fill="#FFFFFF" stroke="#BFD6F2" strokeWidth=".8" className="orb-twinkle" style={{ animationDelay: `${((mi * 7 + k * 3) % 11) * 0.4}s` }} />
          )))}

          {/* bright glass rims: the front arc of each ring */}
          {RINGS.map((r, i) => (
            <path key={i} d={`M${CX - r.rx},${r.cy} A${r.rx},${r.ry} 0 0 0 ${CX + r.rx},${r.cy}`} fill="none"
              stroke="url(#orb-edge)" strokeWidth={i === 3 ? 5 : 3} strokeLinecap="round" />
          ))}
          <path d={`M${CX - BASE.rx},${BASE.cy} A${BASE.rx},${BASE.ry} 0 0 0 ${CX + BASE.rx},${BASE.cy}`} fill="none" stroke="#BFD6F2" strokeWidth="9" strokeOpacity=".28" filter="url(#orb-blur)" />

          {/* top ring: the other departments (small, not interactive) */}
          {others.map((d, i) => {
            const p = slot(DEPT, offsetOf(i + 1, 0, others.length + 1), Math.min(38, 360 / (others.length + 1)))
            return (
              <g key={d.id} style={{ transform: `translate(${p.x}px,${p.y}px) scale(${0.34 + 0.16 * p.near})`, opacity: 0.55 + 0.4 * p.near }} pointerEvents="none">
                <g className="orb-float" style={{ animationDelay: `${i * 0.5}s` }}>
                  <Badge label={initials(d.name).slice(0, 2)} color="#94A3B8" />
                </g>
                <title>{d.name}</title>
              </g>
            )
          })}

          {/* selected department, and the line down to the selected employee */}
          <g style={{ transform: `translate(${deptFront.x}px,${deptFront.y}px) scale(1.12)` }}>
            <Badge label={deptName ? initials(deptName).slice(0, 2) : '—'} color={deptName ? '#2563EB' : '#9CA3AF'} glow="blue" selected />
          </g>
          <text x={deptFront.x + 56} y={deptFront.y + 6} fontSize="17" fontWeight="600" fill="#1F2937">{deptName ?? 'No department'}</text>

          <g key={`line-${selected.employee_id}`}>
            <path d={deptLine} fill="none" stroke="#F87171" strokeWidth="2.2" pathLength="1" className="orb-draw" filter="url(#orb-line-glow)" />
            <path d={deptLine} fill="none" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" pathLength="1" className="orb-flow" />
            <circle cx={CX} cy={deptFront.y + 44} r="4" fill="#EF4444" />
            <circle cx={CX} cy={empFront.y - 50} r="4" fill="#EF4444" />
          </g>

          {/* employees on the middle ring: stable DOM order so positions animate smoothly */}
          {items.map((row, i) => {
            const isSel = row.employee_id === selected.employee_id
            const p = slot(EMP, offsetOf(i, selIndex, n), step)
            const scale = isSel ? 1.25 : 0.46 + 0.34 * p.near
            return (
              <g key={row.employee_id} className="orb-node" role="button" tabIndex={0} aria-pressed={isSel}
                aria-label={`${row.employee_name}, ${row.department_name ?? 'no department'}`}
                style={{ transform: `translate(${p.x}px,${p.y}px) scale(${scale})`, opacity: isSel ? 1 : 0.5 + 0.5 * p.near, cursor: 'pointer', outline: 'none' }}
                onClick={() => (isSel ? onOpen(row.employee_id) : onSelect(row.employee_id))} onKeyDown={press(row.employee_id)}>
                <g className="orb-float" style={{ animationDelay: `${(i % 5) * 0.6}s` }}>
                  <Badge label={initials(row.employee_name)} color={colorFor(row.employee_name)} glow={isSel ? 'red' : undefined} selected={isSel} />
                  <circle cx="25" cy="24" r="7" fill={row.has_activity ? '#16A34A' : '#9CA3AF'} stroke="#FFFFFF" strokeWidth="2.5" />
                </g>
                {!isSel && <title>{row.employee_name}</title>}
              </g>
            )
          })}
          <text x={empFront.x + 62} y={empFront.y + 6} fontSize="18" fontWeight="700" fill="#1F2937">{selected.employee_name}</text>

          {/* applications: lines fan out from the selected employee to the bottom ring */}
          {appNodes.map(({ app, x, y }, j) => {
            const d = `M${CX},${fromY} C${CX},${fromY + 70} ${x},${y - 120} ${x},${y - 40}`
            return (
              <g key={`${selected.employee_id}-${app.app_name}`}>
                <path d={d} fill="none" stroke="#F87171" strokeWidth="2" pathLength="1" className="orb-draw" style={{ animationDelay: `${j * 0.08}s` }} filter="url(#orb-line-glow)" />
                <path d={d} fill="none" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" pathLength="1" className="orb-flow" style={{ animationDelay: `${j * 0.35}s` }} />
                <circle cx={x} cy={y - 40} r="4" fill="#EF4444" />
                <ellipse cx={x} cy={y + 34} rx="48" ry="9" fill="url(#orb-floor)" className="orb-glow" style={{ animationDelay: `${j * 0.4}s` }} />
                <g className="orb-in" style={{ animationDelay: `${0.25 + j * 0.09}s` }}>
                  <g style={{ transform: `translate(${x}px,${y}px) scale(.95)` }}>
                    <g className="orb-float" style={{ animationDelay: `${j * 0.45}s` }}>
                      <Badge label={initials(app.app_name).slice(0, 1)} color={CHART_COLORS.apps[j % CHART_COLORS.apps.length]} />
                    </g>
                  </g>
                  <text x={x} y={y + 60} textAnchor="middle" fontSize="15" fontWeight="600" fill="#1F2937">{app.app_name.length > 15 ? `${app.app_name.slice(0, 14)}…` : app.app_name}</text>
                  <text x={x} y={y + 79} textAnchor="middle" fontSize="13" fill="#6B7280">{formatDuration(app.total_seconds)} · {app.percent}%</text>
                </g>
              </g>
            )
          })}

          {status === 'loading' && <text x={CX} y={msgY} textAnchor="middle" fontSize="14" fill="#6B7280">Loading applications…</text>}
          {status === 'empty' && (
            <text x={CX} y={msgY} textAnchor="middle" fontSize="14" fill="#6B7280">No application activity recorded for {selected.employee_name.split(' ')[0]} in this period</text>
          )}
          {status === 'error' && <text x={CX} y={msgY} textAnchor="middle" fontSize="14" fill="#B91C1C">Could not load applications</text>}
        </svg>
    </>
  )
}
