import { AnimatePresence, motion } from 'framer-motion'
import { useEffect } from 'react'
import type { ActivitySnapshot, ApplicationActivity, TimelineSegment } from './data/types'
import { categoryColor, parseDuration } from './data/selectors'
import { AppIcon } from './AppIcon'
import { useTreeStore } from './treeStore'

const DAY_START = 8 * 60
const DAY_END = 20 * 60
const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

function Timeline({ segments, color }: { segments: TimelineSegment[]; color: string }) {
  const span = DAY_END - DAY_START
  return (
    <div className="ap-timeline">
      <div className="ap-timeline__track">
        {segments.map((s, i) => {
          const a = (toMin(s.start) - DAY_START) / span
          const b = (toMin(s.end) - DAY_START) / span
          return (
            <span
              key={i}
              className={`ap-timeline__seg is-${s.state}`}
              style={{ left: `${a * 100}%`, width: `${Math.max(0.6, (b - a) * 100)}%`, background: s.state === 'active' ? color : undefined }}
              title={`${s.start}–${s.end} · ${s.state}`}
            />
          )
        })}
      </div>
      <div className="ap-timeline__axis">
        {[8, 10, 12, 14, 16, 18, 20].map((h) => (
          <span key={h}>{h}:00</span>
        ))}
      </div>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="ap-stat">
      <div className="ap-stat__value">{value}</div>
      <div className="ap-stat__label">{label}</div>
    </div>
  )
}

function PopupBody({ app, source, total }: { app: ApplicationActivity; source: ActivitySnapshot['source']; total: number }) {
  const select = useTreeStore((s) => s.select)
  const color = categoryColor(app.category)
  const share = parseDuration(app.usage) / Math.max(1, total)
  return (
    <>
      <div className="ap-head">
        <AppIcon app={app} size={46} />
        <div className="ap-head__text">
          <div className="ap-title">{app.name}</div>
          <div className="ap-chips">
            <span className="chip" style={{ color, background: `${color}1a` }}>
              {app.category}
            </span>
          </div>
        </div>
        <button className="ap-close" onClick={() => select(null)} aria-label="Close">
          ×
        </button>
      </div>

      {source === 'sample' && <div className="ap-sample">Sample data — not live employee activity</div>}

      <div className="ap-stats">
        <Stat label="Total usage" value={app.usage} />
        <Stat label="Share of app time" value={`${Math.round(share * 100)}%`} />
        <Stat label="Sessions" value={app.sessions != null ? String(app.sessions) : '—'} />
      </div>

      <div className="ap-bar">
        <span style={{ width: `${share * 100}%`, background: color }} />
      </div>

      {app.timeline?.length ? (
        <>
          <div className="ap-section">Activity timeline</div>
          <Timeline segments={app.timeline} color={color} />
        </>
      ) : null}
    </>
  )
}

export function ActivityPopup({ snapshot, right = 24 }: { snapshot: ActivitySnapshot; right?: number }) {
  const selectedId = useTreeStore((s) => s.selectedId)
  const select = useTreeStore((s) => s.select)
  const app = snapshot.applications.find((a) => a.id === selectedId)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && select(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [select])

  return (
    <AnimatePresence>
      {app && (
        <motion.aside
          key={app.id}
          className="activity-popup glass"
          style={{ right }}
          initial={{ opacity: 0, y: 24, scale: 0.96, filter: 'blur(6px)' }}
          animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
          exit={{ opacity: 0, y: 16, scale: 0.97, filter: 'blur(4px)' }}
          transition={{ type: 'spring', stiffness: 260, damping: 26 }}
        >
          <PopupBody app={app} source={snapshot.source} total={snapshot.applications.reduce((s, a) => s + parseDuration(a.usage), 0)} />
        </motion.aside>
      )}
    </AnimatePresence>
  )
}
