import type { Granularity } from '@/types/analytics'

/** 45 -> "45s", 125 -> "2m", 27300 -> "7h 35m". Short stretches keep their seconds so small amounts are not shown as 0. */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  if (total > 0 && total < 60) return `${total}s`
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  return h > 0 ? `${h}h ${m}m` : `${m}m`
}

/** Chart unit that fits the data: seconds below 2 minutes, minutes below 2 hours, otherwise hours. */
export function chartScale(maxSeconds: number) {
  const [suffix, div] = maxSeconds < 120 ? (['s', 1] as const) : maxSeconds < 7200 ? (['m', 60] as const) : (['h', 3600] as const)
  return {
    suffix,
    word: suffix === 's' ? 'seconds' : suffix === 'm' ? 'minutes' : 'hours',
    to: (seconds: number) => Math.round((seconds / div) * 100) / 100,
    fmt: (value: unknown) => formatDuration(Number(value ?? 0) * div),
  }
}

export type Preset = 'today' | '7d' | '30d' | 'month' | 'custom'

export const PRESET_LABELS: Record<Preset, string> = {
  today: 'Today',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  month: 'This month',
  custom: 'Custom range',
}

const pad = (n: number) => String(n).padStart(2, '0')
export const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/**
 * Date range of a preset. "Today" sends no dates so the server uses today in the ORGANIZATION's time zone;
 * the other presets count back from the browser's calendar date.
 */
export function presetRange(preset: Preset, from: string, to: string, now = new Date()): { date_from?: string; date_to?: string } {
  if (preset === 'today') return {}
  if (preset === 'custom') return { date_from: from || undefined, date_to: to || undefined }
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const start = new Date(end)
  if (preset === '7d') start.setDate(end.getDate() - 6)
  else if (preset === '30d') start.setDate(end.getDate() - 29)
  else start.setDate(1)
  return { date_from: isoDate(start), date_to: isoDate(end) }
}

/** Seconds as hours with two decimals, for chart axes (tooltips show h/m text). */
export const toHours = (seconds: number) => Math.round((seconds / 3600) * 100) / 100

export function formatBucket(iso: string, granularity: Granularity): string {
  const [y, m, d] = iso.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  if (granularity === 'month') return date.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
  if (granularity === 'week') return `Wk ${date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

export function formatStamp(iso: string | null, timeZone: string): string {
  if (!iso) return '—'
  try {
    return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(iso))
  } catch {
    return new Date(iso).toLocaleString()
  }
}

export const CHART_COLORS = {
  attendance: '#2563EB',
  active: '#16A34A',
  idle: '#F59E0B',
  break: '#8B5CF6',
  apps: ['#2563EB', '#16A34A', '#F59E0B', '#8B5CF6', '#EF4444', '#0EA5E9', '#EC4899', '#14B8A6'],
  other: '#9CA3AF',
}
