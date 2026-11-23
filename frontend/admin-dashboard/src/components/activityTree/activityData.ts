/**
 * Adapter between the Trackora data layer and the 3D tree.
 * Converts an ActivitySnapshot into render-ready nodes (size, colours, grouping).
 */
import type { ActivitySnapshot, ApplicationActivity } from './data/types'
import { categoryColor, parseDuration } from './data/selectors'

export interface MangoDatum {
  app: ApplicationActivity
  minutes: number
  /** 0..1 normalised usage, drives mango scale */
  weight: number
  color: string
}

export interface CategoryDatum {
  name: string
  color: string
  mangoes: MangoDatum[]
}

/** Preferred left→right order of category branches around the canopy. */
const CATEGORY_ORDER = ['Research', 'Development', 'AI Tools', 'Productivity', 'Communication', 'Media']

export function toTreeData(snapshot: ActivitySnapshot): CategoryDatum[] {
  const max = Math.max(1, ...snapshot.applications.map((a) => parseDuration(a.usage)))
  const groups = new Map<string, CategoryDatum>()
  for (const app of snapshot.applications) {
    const minutes = parseDuration(app.usage)
    const g = groups.get(app.category) ?? { name: app.category, color: categoryColor(app.category), mangoes: [] }
    g.mangoes.push({ app, minutes, weight: Math.sqrt(minutes / max), color: g.color })
    groups.set(app.category, g)
  }
  const rank = (n: string) => {
    const i = CATEGORY_ORDER.indexOf(n)
    return i === -1 ? CATEGORY_ORDER.length : i
  }
  const list = [...groups.values()].sort((a, b) => rank(a.name) - rank(b.name))
  list.forEach((g) => g.mangoes.sort((a, b) => b.minutes - a.minutes))
  return list
}
