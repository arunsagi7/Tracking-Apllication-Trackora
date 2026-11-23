import { ChevronLeft, ChevronRight } from 'lucide-react'
import { lazy, Suspense, useMemo, useState } from 'react'
import { OrbitSvg } from '@/components/analytics/OrbitSvg'
import { webglAvailable, type StageProps } from '@/components/analytics/orbitShared'
import { Button } from '@/components/common/Button'
import type { AnalyticsFilters } from '@/hooks/useAnalyticsFilters'
import { useDepartments } from '@/hooks/useDepartments'
import { useRemote } from '@/hooks/useRemote'
import { analyticsService } from '@/services/analyticsService'
import { useAuthStore } from '@/stores/authStore'
import type { EmployeeRow } from '@/types/analytics'
import type { Department } from '@/types/employee'
import { formatDuration, formatStamp } from '@/utils/analytics'

// three.js is large, so the 3D stage is only downloaded when the browser can draw it.
const OrbitScene = lazy(() => import('@/components/analytics/OrbitScene'))
const NO_DEPARTMENTS: Department[] = []

interface Props {
  items: EmployeeRow[]
  zone: string
  filters: AnalyticsFilters
  selectedId: string | null
  onSelect: (id: string) => void
  onOpen: (id: string) => void
}

/**
 * Employee orbit: the table's rows on a glass dome. It fetches the selected employee's applications and the
 * department list, then hands the same data to either the WebGL stage (when available) or the SVG stage.
 */
export function EmployeeOrbit({ items, zone, filters, selectedId, onSelect, onOpen }: Props) {
  const role = useAuthStore((s) => s.user?.role)
  const { departments } = useDepartments(role !== 'MANAGER')
  const [gl, setGl] = useState(() => webglAvailable())
  const selected = items.find((i) => i.employee_id === selectedId) ?? items[0] ?? null
  const detail = useRemote(`orbit:${selected?.employee_id}:${filters.key}`,
    () => analyticsService.employee(selected!.employee_id, filters.params), selected !== null && !filters.customIncomplete)
  const apps = useMemo(() => (detail.data?.apps ?? []).slice(0, 5), [detail.data])

  if (!selected) return null
  const n = items.length
  const selIndex = items.findIndex((i) => i.employee_id === selected.employee_id)
  const move = (d: number) => onSelect(items[(selIndex + d + n) % n].employee_id)
  const status: StageProps['status'] = detail.loading ? 'loading' : detail.error ? 'error' : apps.length === 0 ? 'empty' : 'ready'
  const stage: StageProps = { items, selected, selIndex, departments: departments.length ? departments : NO_DEPARTMENTS, apps, status, onSelect, onOpen }
  const flat = <OrbitSvg {...stage} />

  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-gradient-to-b from-[#F8FAFC] to-[#E8EDF5]">
      <div className="relative">
        {gl ? <Suspense fallback={flat}><OrbitScene {...stage} onFail={() => setGl(false)} /></Suspense> : flat}
        <button type="button" onClick={() => move(-1)} aria-label="Previous employee"
          className="absolute left-4 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-line bg-white/90 text-ink-muted shadow-card backdrop-blur hover:text-ink">
          <ChevronLeft size={20} aria-hidden />
        </button>
        <button type="button" onClick={() => move(1)} aria-label="Next employee"
          className="absolute right-4 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-ink text-white shadow-card hover:opacity-90">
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
