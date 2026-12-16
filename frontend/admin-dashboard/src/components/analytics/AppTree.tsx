import { motion } from 'framer-motion'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Suspense, useEffect, useMemo, useRef, useState, type WheelEvent } from 'react'
import { colorFor, initials } from '@/components/analytics/orbitShared'
import { EmployeeActivityTree, WebGLFallback, hasWebGL, useTreeStore } from '@/components/activityTree'
import type { ActivitySnapshot, ApplicationActivity, PresenceStatus } from '@/components/activityTree/data/types'
import { Foliage } from '@/components/activityTree/Foliage'
import { Icon } from '@/components/activityTree/icons'
import { RightPanel } from '@/components/activityTree/RightPanel'
import '@/components/activityTree/shell.css'
import { Button } from '@/components/common/Button'
import type { AnalyticsFilters } from '@/hooks/useAnalyticsFilters'
import { useRemote } from '@/hooks/useRemote'
import { analyticsService } from '@/services/analyticsService'
import { attendanceService } from '@/services/attendanceService'
import type { EmployeeRow } from '@/types/analytics'
import { formatDuration, formatStamp } from '@/utils/analytics'

/** Right panel width + margin (px), as in the design. The detail popup opens just left of it. */
const RIGHT = 345
const MAX_MANGOES = 12

interface Props {
  items: EmployeeRow[]
  zone: string
  filters: AnalyticsFilters
  selectedId: string | null
  onSelect: (id: string) => void
  onOpen: (id: string) => void
}

const fmtDay = (iso: string, opts: Intl.DateTimeFormatOptions) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', opts)
function rangeText(from: string, to: string) {
  if (from === to) return fmtDay(from, { month: 'short', day: 'numeric', year: 'numeric' })
  return `${fmtDay(from, { month: 'short', day: 'numeric' })} – ${fmtDay(to, { month: 'short', day: 'numeric', year: 'numeric' })}`
}

function TreeLoader({ text = 'Growing activity tree…' }: { text?: string }) {
  return (
    <div className="tree-loader">
      <div className="tree-loader__ring" />
      {text}
    </div>
  )
}

/**
 * Employee Activity Tree (approved design): the selected employee on the trunk and one mango per application they
 * used in the selected range. Every figure comes from the analytics API; the live state from today's attendance.
 */
export function AppTree({ items, zone, filters, selectedId, onSelect, onOpen }: Props) {
  const [webgl] = useState(hasWebGL)
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(1200)
  useEffect(() => {
    const el = box.current; if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el); return () => ro.disconnect()
  }, [])

  const selected = items.find((i) => i.employee_id === selectedId) ?? items[0] ?? null
  const detail = useRemote(`tree:${selected?.employee_id}:${filters.key}`,
    () => analyticsService.employee(selected!.employee_id, filters.params), selected !== null && !filters.customIncomplete)
  // icons rarely change: one request for the whole organization
  const icons = useRemote('app-icons', () => analyticsService.appIcons(), true, { live: false })
  const iconFor = useMemo(() => new Map((icons.data?.items ?? []).map((i) => [i.app_name.toLowerCase(), i])), [icons.data])
  const live = useRemote(`tree-live:${selected?.employee_id}`, async () => {
    const page = await attendanceService.list({ page: 1, page_size: 20, search: selected!.employee_code })
    return page.items.find((r) => r.employee_id === selected!.employee_id)?.live_state ?? null
  }, selected !== null)

  // a new employee regrows the tree and closes any open detail panel
  const replay = useTreeStore((s) => s.replayIntro)
  const empId = selected?.employee_id
  useEffect(() => { if (empId) replay() }, [empId, replay])

  const worked = selected ? selected.active_seconds + selected.idle_seconds : 0
  const activeShare = selected && selected.has_activity && worked > 0 ? Math.round((selected.active_seconds / worked) * 100) : null

  const snapshot: ActivitySnapshot | null = useMemo(() => {
    if (!selected || !detail.data) return null
    const d = detail.data
    const sorted = [...d.apps].sort((a, b) => b.total_seconds - a.total_seconds)
    const appTotal = sorted.reduce((s, a) => s + a.total_seconds, 0)
    // the tree has room for 12 mangoes; the split and total still use every application
    const byCat = new Map<string, number>()
    for (const a of sorted) byCat.set(a.category ?? 'Uncategorised', (byCat.get(a.category ?? 'Uncategorised') ?? 0) + a.total_seconds)
    const split = [...byCat.entries()].sort((x, y) => y[1] - x[1]).map(([category, sec]) => ({ category, percent: appTotal > 0 ? (sec / appTotal) * 100 : 0 }))
    const applications: ApplicationActivity[] = sorted.slice(0, MAX_MANGOES).map((a) => ({
      id: a.app_name, name: iconFor.get(a.app_name.toLowerCase())?.display_name || a.app_name,
      logo: iconFor.get(a.app_name.toLowerCase())?.icon, usage: formatDuration(a.total_seconds), category: a.category ?? 'Uncategorised',
      status: 'inactive', productivity: 'neutral', sessions: a.sessions,
      brandColor: colorFor(a.app_name), monogram: (a.app_name.trim()[0] ?? '?').toUpperCase(),
    }))
    const shares = d.days.filter((x) => x.active_seconds + x.idle_seconds > 0)
      .map((x) => Math.round((x.active_seconds / (x.active_seconds + x.idle_seconds)) * 100))
    const status: PresenceStatus = live.data === 'WORKING' ? 'online' : live.data === 'ON_BREAK' ? 'away' : 'offline'
    return {
      source: 'live', generatedAt: new Date().toISOString(), date: d.date_to,
      employee: {
        id: selected.employee_id, name: selected.employee_name, status,
        designation: [selected.department_name ?? 'No department', selected.employee_code].join(' · '),
      },
      applications,
      productivityTrend: shares.length >= 2 ? shares : undefined,
      productivityDelta: shares.length >= 2 ? shares[shares.length - 1] - shares[shares.length - 2] : undefined,
      summary: { trackedTime: formatDuration(appTotal), split: split.length ? split : undefined },
    }
  }, [selected, detail.data, live.data, iconFor])

  if (!selected) return null
  const n = items.length
  const selIndex = items.findIndex((i) => i.employee_id === selected.employee_id)
  const move = (dlt: number) => onSelect(items[(selIndex + dlt + n) % n].employee_id)
  const range = detail.data ? rangeText(detail.data.date_from, detail.data.date_to)
    : filters.params.date_from && filters.params.date_to ? rangeText(filters.params.date_from, filters.params.date_to) : ''
  // the design places the tree slightly left of centre; keep it clear of the right panel
  const wide = width >= 1000
  const offset = wide ? RIGHT / 2 - 40 : 0
  // the page keeps scrolling with the wheel; Ctrl/Cmd + wheel zooms the tree
  const onWheelCapture = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) e.stopPropagation() }
  const summary = snapshot && snapshot.applications.length
    ? `${selected.employee_name}: ${snapshot.applications.map((a) => `${a.name} ${a.usage}`).join(', ')}`
    : `${selected.employee_name}: no applications recorded`

  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-white">
      <div ref={box} className={`eat-shell${wide ? '' : ' is-narrow'}`} role="group" aria-label="Employee app tree">
        <div className="stage" role="img" aria-label={summary} onWheelCapture={onWheelCapture}>
          {detail.error ? <TreeLoader text="Could not load applications" />
            : !snapshot ? <TreeLoader />
            : webgl ? (
              <Suspense fallback={<TreeLoader />}>
                <EmployeeActivityTree key={selected.employee_id} snapshot={snapshot} viewOffsetX={offset} popupRight={wide ? RIGHT + 14 : 16} />
              </Suspense>
            ) : <WebGLFallback snapshot={snapshot} />}
          {snapshot && snapshot.applications.length === 0 && (
            <p className="eat-empty">No applications were recorded for {selected.employee_name} in this range.</p>
          )}
        </div>

        <Foliage />

        <div className="eat-people glass" role="group" aria-label="Employees">
          {items.map((it) => (
            <button key={it.employee_id} type="button" aria-pressed={it.employee_id === selected.employee_id}
              aria-label={`${it.employee_name}, ${it.department_name ?? 'No department'}`} onClick={() => onSelect(it.employee_id)} title={it.employee_name}>
              <span style={{ background: colorFor(it.employee_name) }}>{initials(it.employee_name)}</span>
              <em>{it.employee_name.split(/\s+/)[0]}</em>
            </button>
          ))}
        </div>

        {range && (
          <div className="date-pill glass">
            <Icon name="calendar" size={19} />
            {range}
          </div>
        )}

        {snapshot && <RightPanel snapshot={snapshot} activeShare={activeShare} />}

        <motion.div className="overall" key={selected.employee_id} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}
          transition={{ delay: webgl ? 4.4 : 0.2, duration: 0.8 }}>
          <div className="overall__head">
            <Icon name="leaf" size={34} />
            <div className="overall__label">Overall<br />Active Share</div>
          </div>
          <div className="overall__value">{activeShare === null ? '—' : <>{activeShare}%</>}</div>
        </motion.div>

        <button type="button" onClick={() => move(-1)} aria-label="Previous employee" className="eat-arrow prev"><ChevronLeft size={20} aria-hidden /></button>
        <button type="button" onClick={() => move(1)} aria-label="Next employee" className="eat-arrow next" style={wide ? { right: RIGHT + 14 } : undefined}>
          <ChevronRight size={20} aria-hidden />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-line bg-white px-5 py-4">
        <div className="min-w-[10rem]">
          <p className="font-semibold text-ink">{selected.employee_name}</p>
          <p className="text-xs text-ink-muted">{selected.employee_code} · {selected.department_name ?? 'No department'}</p>
        </div>
        {[['Attendance', selected.attendance_seconds, true], ['Active', selected.active_seconds, selected.has_activity],
          ['Idle', selected.idle_seconds, selected.has_activity], ['Break', selected.break_seconds, true]].map(([label, v, show]) => (
          <div key={label as string}>
            <p className="text-xs text-ink-muted">{label as string}</p>
            <p className="text-sm font-semibold tabular-nums text-ink">{show ? formatDuration(v as number) : '—'}</p>
          </div>
        ))}
        <div>
          <p className="text-xs text-ink-muted">Last activity</p>
          <p className="text-sm font-semibold text-ink">{formatStamp(selected.last_activity_at, zone)}</p>
        </div>
        <Button className="ml-auto" onClick={() => onOpen(selected.employee_id)}>View details</Button>
      </div>
    </div>
  )
}
