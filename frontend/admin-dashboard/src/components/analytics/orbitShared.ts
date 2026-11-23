import type { Department } from '@/types/employee'
import type { AppRow, EmployeeRow } from '@/types/analytics'

/** What every orbit stage (SVG fallback or WebGL) needs to draw the same picture. */
export interface StageProps {
  items: EmployeeRow[]
  selected: EmployeeRow
  selIndex: number
  /** All departments the user may see (empty when none are available). */
  departments: Department[]
  apps: AppRow[]
  status: 'loading' | 'error' | 'empty' | 'ready'
  onSelect: (id: string) => void
  onOpen: (id: string) => void
}

export const AVATARS = ['#2563EB', '#16A34A', '#F59E0B', '#8B5CF6', '#0EA5E9', '#EC4899', '#14B8A6', '#EF4444']

export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || '?'
export const colorFor = (name: string) => AVATARS[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATARS.length]

let cached: boolean | null = null
/** True when this browser can create a WebGL2 context (needed for glass transmission). */
export function webglAvailable(): boolean {
  if (cached !== null) return cached
  try {
    if (typeof WebGL2RenderingContext === 'undefined') return (cached = false)
    cached = !!document.createElement('canvas').getContext('webgl2')
  } catch {
    cached = false
  }
  return cached
}
