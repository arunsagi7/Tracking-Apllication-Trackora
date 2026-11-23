import { motion } from 'framer-motion'
import type { ActivitySnapshot } from './data/types'
import { AppIcon } from './AppIcon'
import { useTreeStore } from './treeStore'
import { activitySplit, parseDuration, topApps, trackedTimeLabel } from './data/selectors'

const BAR_GRADIENTS = [
  'linear-gradient(90deg, #3554f5, #3fb2ff)',
  'linear-gradient(90deg, #a24bf6, #3e7bfa)',
  'linear-gradient(90deg, #2b62f0, #4f9bff)',
  'linear-gradient(90deg, #f59e0b, #fb8c3c)',
  'linear-gradient(90deg, #b9bff2, #9aa6ef)',
]

function Donut({ snapshot }: { snapshot: ActivitySnapshot }) {
  const split = activitySplit(snapshot)
  const R = 50
  const C = 2 * Math.PI * R
  let acc = 0
  return (
    <div className="split">
      <svg width="122" height="122" viewBox="0 0 132 132">
        <circle cx="66" cy="66" r={R} fill="none" stroke="#e8ebf3" strokeWidth="17" />
        {split.map((c) => {
          const len = c.share * C
          const el = (
            <circle
              key={c.category}
              cx="66"
              cy="66"
              r={R}
              fill="none"
              stroke={c.color}
              strokeWidth="17"
              strokeDasharray={`${Math.max(0, len - 1.5)} ${C}`}
              strokeDashoffset={-acc}
              transform="rotate(-90 66 66)"
            />
          )
          acc += len
          return el
        })}
        <text x="66" y="66" textAnchor="middle" className="split__total">
          {trackedTimeLabel(snapshot)}
        </text>
        <text x="66" y="84" textAnchor="middle" className="split__label">
          Total
        </text>
      </svg>
      <ul className="legend">
        {split.map((c) => (
          <li key={c.category}>
            <i style={{ background: c.color }} />
            <span>{c.category}</span>
            <b>{Math.round(c.share * 100)}%</b>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Sparkline({ values }: { values: number[] }) {
  const w = 128
  const h = 60
  const min = Math.min(...values) - 6
  const max = Math.max(...values) + 4
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - ((v - min) / (max - min)) * h] as const)
  // smooth path (Catmull-Rom → Bézier)
  let d = `M${pts[0][0]},${pts[0][1]}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]
    const p1 = pts[i]
    const p2 = pts[i + 1]
    const p3 = pts[i + 2] ?? p2
    d += ` C${p1[0] + (p2[0] - p0[0]) / 6},${p1[1] + (p2[1] - p0[1]) / 6} ${p2[0] - (p3[0] - p1[0]) / 6},${p2[1] - (p3[1] - p1[1]) / 6} ${p2[0]},${p2[1]}`
  }
  const last = pts[pts.length - 1]
  return (
    <svg width={w + 10} height={h + 10} viewBox={`-5 -5 ${w + 10} ${h + 10}`}>
      <defs>
        <linearGradient id="spark" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#22c55e" stopOpacity="0.32" />
          <stop offset="1" stopColor="#22c55e" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${d} L${w},${h} L0,${h} Z`} fill="url(#spark)" />
      <path d={d} fill="none" stroke="#1fb35a" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx={last[0]} cy={last[1]} r="5" fill="#fff" stroke="#1fb35a" strokeWidth="2.8" />
    </svg>
  )
}

const enter = (i: number) => ({
  initial: { opacity: 0, y: 18 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.6, delay: 0.15 + i * 0.1, ease: [0.22, 1, 0.36, 1] as const },
})

/** `activeShare` is active ÷ (active + idle) time in percent, null when no activity was recorded. */
export function RightPanel({ snapshot, activeShare }: { snapshot: ActivitySnapshot; activeShare: number | null }) {
  const select = useTreeStore((s) => s.select)
  const selectedId = useTreeStore((s) => s.selectedId)
  const top = topApps(snapshot, 5)
  const max = parseDuration(top[0]?.usage)
  const delta = snapshot.productivityDelta

  return (
    <aside className="right-panel">
      <motion.section className="card glass" {...enter(0)}>
        <h3>Activity Split</h3>
        <Donut snapshot={snapshot} />
      </motion.section>

      <motion.section className="card glass" {...enter(1)}>
        <h3>Top Used Apps</h3>
        <ul className="top-apps">
          {top.map((a, i) => (
            <li key={a.id}>
              <button className={selectedId === a.id ? 'is-selected' : ''} onClick={() => select(selectedId === a.id ? null : a.id)}>
                <AppIcon app={a} size={28} bare />
                <span className="top-apps__name">{a.name}</span>
                <span className="top-apps__bar">
                  <span style={{ width: `${(parseDuration(a.usage) / max) * 100}%`, background: BAR_GRADIENTS[i] }} />
                </span>
                <span className="top-apps__dur" style={i === 0 ? { color: '#2563eb' } : undefined}>
                  {a.usage}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </motion.section>

      <motion.section className="card glass" {...enter(2)}>
        <h3>Active Share</h3>
        <div className="prod">
          <div>
            <div className="prod__value">
              {activeShare === null ? '—' : `${activeShare}%`}
              {delta != null && delta !== 0 && <span>{delta > 0 ? '↑' : '↓'}</span>}
            </div>
            {delta != null && (
              <div className="prod__delta">
                {delta >= 0 ? '↑ +' : '↓ −'}
                {Math.abs(delta)} pts vs previous day
              </div>
            )}
            {activeShare === null && <div className="prod__delta">No activity recorded</div>}
          </div>
          {snapshot.productivityTrend && snapshot.productivityTrend.length >= 2 && <Sparkline values={snapshot.productivityTrend} />}
        </div>
      </motion.section>
    </aside>
  )
}
