import type { ActivitySnapshot, ApplicationActivity, ProductivityClass } from './types'

/** "2h 36m" | "48m" | "1h" | "90s" -> minutes */
export function parseDuration(value: string | undefined): number {
  if (!value) return 0
  let minutes = 0
  const h = /(\d+(?:\.\d+)?)\s*h/i.exec(value)
  const m = /(\d+(?:\.\d+)?)\s*m(?!s)/i.exec(value)
  const s = /(\d+(?:\.\d+)?)\s*s/i.exec(value)
  if (h) minutes += parseFloat(h[1]) * 60
  if (m) minutes += parseFloat(m[1])
  if (s) minutes += parseFloat(s[1]) / 60
  if (!h && !m && !s && /^\d+$/.test(value.trim())) minutes = parseInt(value, 10)
  return minutes
}

export function formatMinutes(total: number): string {
  const t = Math.round(total)
  const h = Math.floor(t / 60)
  const m = t % 60
  if (h === 0) return `${m}m`
  if (m === 0) return `${h}h`
  return `${h}h ${m}m`
}

export const CATEGORY_COLORS: Record<string, string> = {
  Development: '#2F7BF5',
  Communication: '#6D5CF6',
  'Web & Research': '#19C39A',
  'Media & Others': '#F4511E',
  'AI Tools': '#8B5CF6',
  Research: '#14B8A6',
  Media: '#F97316',
  Productivity: '#EAB308',
}

export function categoryColor(category: string): string {
  return CATEGORY_COLORS[category] ?? '#94A3B8'
}

export const PRODUCTIVITY_META: Record<ProductivityClass, { label: string; color: string }> = {
  productive: { label: 'Productive', color: '#16A34A' },
  neutral: { label: 'Neutral', color: '#64748B' },
  unproductive: { label: 'Unproductive', color: '#DC2626' },
}

export interface CategorySummary {
  category: string
  minutes: number
  share: number
  color: string
  apps: ApplicationActivity[]
}

export function totalMinutes(snapshot: ActivitySnapshot): number {
  return snapshot.applications.reduce((sum, a) => sum + parseDuration(a.usage), 0)
}

export function categorySummaries(snapshot: ActivitySnapshot): CategorySummary[] {
  const total = totalMinutes(snapshot) || 1
  const map = new Map<string, CategorySummary>()
  for (const app of snapshot.applications) {
    const entry =
      map.get(app.category) ??
      { category: app.category, minutes: 0, share: 0, color: categoryColor(app.category), apps: [] }
    entry.minutes += parseDuration(app.usage)
    entry.apps.push(app)
    map.set(app.category, entry)
  }
  const list = [...map.values()]
  list.forEach((c) => (c.share = c.minutes / total))
  return list.sort((a, b) => b.minutes - a.minutes)
}

export function productivityPercent(snapshot: ActivitySnapshot): number {
  const total = totalMinutes(snapshot)
  if (!total) return 0
  const productive = snapshot.applications
    .filter((a) => a.productivity === 'productive')
    .reduce((s, a) => s + parseDuration(a.usage), 0)
  const neutral = snapshot.applications
    .filter((a) => a.productivity === 'neutral')
    .reduce((s, a) => s + parseDuration(a.usage), 0)
  // Neutral time counts half — tweak to match Trackora's scoring policy.
  return Math.round(((productive + neutral * 0.5) / total) * 100)
}

export function topApps(snapshot: ActivitySnapshot, count = 5): ApplicationActivity[] {
  return [...snapshot.applications]
    .sort((a, b) => parseDuration(b.usage) - parseDuration(a.usage))
    .slice(0, count)
}

export function activeIdleTotals(snapshot: ActivitySnapshot) {
  let active = 0
  let idle = 0
  for (const a of snapshot.applications) {
    active += parseDuration(a.activeDuration ?? a.usage)
    idle += parseDuration(a.idleDuration)
  }
  return { active, idle, sessions: snapshot.applications.reduce((s, a) => s + (a.sessions ?? 0), 0) }
}

/* Day summary: prefer server-computed figures, fall back to per-app derivation. */

export function trackedTimeLabel(snapshot: ActivitySnapshot): string {
  return snapshot.summary?.trackedTime ?? formatMinutes(totalMinutes(snapshot))
}

export function dayProductivity(snapshot: ActivitySnapshot): number {
  return snapshot.summary?.productivity ?? productivityPercent(snapshot)
}

export function activitySplit(snapshot: ActivitySnapshot): { category: string; share: number; color: string }[] {
  const split = snapshot.summary?.split
  if (split?.length) {
    const sum = split.reduce((a, b) => a + b.percent, 0) || 1
    return split.map((s) => ({ category: s.category, share: s.percent / sum, color: s.color ?? categoryColor(s.category) }))
  }
  return categorySummaries(snapshot).map((c) => ({ category: c.category, share: c.share, color: c.color }))
}
