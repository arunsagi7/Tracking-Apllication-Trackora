/**
 * Procedural tree layout, composed to match the Trackora reference design:
 * a thick sculpted trunk that splits into four big limbs (upper/lower × left/right),
 * twelve glass mangoes hanging from them on thin stems, and a broad leaf dome.
 * Pure function of the data → positions & curves.
 */
import * as THREE from 'three'
import type { CategoryDatum, MangoDatum } from './activityData'

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)

export function seeded(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

export const PLATFORM_TOP = 0.3
export const TRUNK_BASE = 0.2
export const TRUNK_TOP = 6.2
export const MANGO_HALF_HEIGHT = 0.75
export const MAX_MANGOES = 12
/** Height of the profile photo centre on the trunk. */
export const PROFILE_AVATAR_Y = 4.35

/** Trunk radius at height y: wide root flare, slim waist, swelling where the limbs split. */
export function trunkRadius(y: number): number {
  const t = THREE.MathUtils.clamp((y - TRUNK_BASE) / (TRUNK_TOP - TRUNK_BASE), 0, 1)
  return 0.98 + 1.35 * Math.pow(1 - t, 5) + 0.45 * THREE.MathUtils.smoothstep(t, 0.78, 1)
}

/**
 * Mango slots in the reference composition, ordered by rank (largest usage first).
 * Coordinates come from the design (1672×941 frame, 70 px per world unit).
 */
const px = (x: number, y: number) => V((x - 805) / 70, (820 - y) / 70 + PLATFORM_TOP, 0)
const SLOTS: { pos: THREE.Vector3; limb: LimbId }[] = [
  { pos: px(330, 600), limb: 'lowerLeft' }, // 1  Chrome
  { pos: px(395, 372), limb: 'upperLeft' }, // 2  VS Code
  { pos: px(953, 365), limb: 'upperRight' }, // 3  Gmail
  { pos: px(548, 338), limb: 'upperLeft' }, // 4  GitHub
  { pos: px(483, 605), limb: 'lowerLeft' }, // 5  LinkedIn
  { pos: px(670, 360), limb: 'upperLeft' }, // 6  Python
  { pos: px(607, 600), limb: 'lowerLeft' }, // 7  Google
  { pos: px(1087, 355), limb: 'upperRight' }, // 8  Slack
  { pos: px(1210, 362), limb: 'upperRight' }, // 9  Teams
  { pos: px(1000, 608), limb: 'lowerRight' }, // 10 YouTube
  { pos: px(1117, 610), limb: 'lowerRight' }, // 11 Spotify
  { pos: px(1228, 600), limb: 'lowerRight' }, // 12 Notion
]

export type LimbId = 'upperLeft' | 'upperRight' | 'lowerLeft' | 'lowerRight' | 'center'

export interface MangoLayout {
  id: string
  datum: MangoDatum
  category: string
  color: string
  index: number
  scale: number
  limb: LimbId
  center: THREE.Vector3
  /** Point on the limb the stem hangs from (swing pivot). */
  stemTop: THREE.Vector3
  stemLength: number
  /** Polyline trunk → limb → stem → mango, for particles & highlight. */
  flowPath: THREE.Vector3[]
}

export interface BranchLayout {
  id: LimbId
  index: number
  main: THREE.CatmullRomCurve3
  mainRadius: [number, number]
  /** Short side shoots that carry foliage. */
  shoots: { curve: THREE.CatmullRomCurve3; radius: [number, number] }[]
  /** Fine twigs ending in leaf rosettes. */
  twigs: { curve: THREE.CatmullRomCurve3; radius: [number, number] }[]
}

/** A whorl of leaves at a twig tip (mango leaves grow in terminal rosettes). */
export interface Rosette {
  pos: THREE.Vector3
  dir: THREE.Vector3
  size: number
}

export interface TreeLayout {
  mangoes: MangoLayout[]
  /** Apps that did not fit on the tree (shown in panels only). */
  overflow: MangoDatum[]
  branches: BranchLayout[]
  canopy: { curve: THREE.CatmullRomCurve3; radius: [number, number]; delay: number }[]
  strands: { curve: THREE.CatmullRomCurve3; radius: (t: number) => number }[]
  roots: { curve: THREE.CatmullRomCurve3; radius: [number, number]; delay: number }[]
  trunkCore: THREE.CatmullRomCurve3
  rosettes: Rosette[]
}

function curve(points: THREE.Vector3[]) {
  return new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.5)
}

function resample(points: THREE.Vector3[], count: number): THREE.Vector3[] {
  const clean = points.filter((p, i) => i === 0 || p.distanceToSquared(points[i - 1]) > 1e-6)
  const lengths = [0]
  for (let i = 1; i < clean.length; i++) lengths.push(lengths[i - 1] + clean[i].distanceTo(clean[i - 1]))
  const total = lengths[lengths.length - 1]
  const out: THREE.Vector3[] = []
  let j = 1
  for (let i = 0; i < count; i++) {
    const d = (i / (count - 1)) * total
    while (j < lengths.length - 1 && lengths[j] < d) j++
    const seg = lengths[j] - lengths[j - 1] || 1
    out.push(clean[j - 1].clone().lerp(clean[j], (d - lengths[j - 1]) / seg))
  }
  return out
}

/** Limb skeletons (left side; the right side is mirrored with slight variation). */
function limbPoints(id: LimbId): THREE.Vector3[] {
  const m = id.endsWith('Right') ? -1 : 1
  const j = id.endsWith('Right') ? 1 : 0
  if (id.startsWith('upper'))
    return [V(-0.35 * m, 5.5, 0), V(-0.95 * m, 7.5 + j * 0.05, 0.45), V(-2.2 * m, 8.95, 1.05), V(-4.3 * m, 9.45, 1.3), V(-6.4 * m, 9.3 - j * 0.1, 1.15), V(-7.6 * m, 8.75, 0.8)]
  if (id.startsWith('lower'))
    return [V(-0.5 * m, 4.85, 0.1), V(-1.6 * m, 5.85, 0.8), V(-3.4 * m, 6.5, 1.25), V(-5.5 * m, 6.6, 1.35), V(-7.7 * m, 6.15, 0.9)]
  return [V(0, 5.6, -0.2), V(0.25, 7.6, -0.7), V(-0.1, 9.6, -1.1), V(0.05, 10.9, -1.3)]
}

export function computeTreeLayout(categories: CategoryDatum[]): TreeLayout {
  const rnd = seeded(7)

  /* ---- limbs ---- */
  const limbIds: LimbId[] = ['upperLeft', 'upperRight', 'lowerLeft', 'lowerRight', 'center']
  const limbCurves = new Map<LimbId, THREE.CatmullRomCurve3>()
  limbIds.forEach((id) => limbCurves.set(id, curve(limbPoints(id))))

  /* ---- mangoes ---- */
  const ranked = categories.flatMap((c) => c.mangoes.map((m) => ({ m, c }))).sort((a, b) => b.m.minutes - a.m.minutes)
  const placed = ranked.slice(0, MAX_MANGOES)
  const overflow = ranked.slice(MAX_MANGOES).map((r) => r.m)

  const mangoes: MangoLayout[] = placed.map(({ m, c }, i) => {
    const slot = SLOTS[i]
    const limb = limbCurves.get(slot.limb)!
    // find the limb point directly above the slot
    let best = 0
    let bestD = Infinity
    const P = new THREE.Vector3()
    for (let k = 0; k <= 200; k++) {
      limb.getPointAt(k / 200, P)
      const d = Math.abs(P.x - slot.pos.x)
      if (d < bestD) {
        bestD = d
        best = k / 200
      }
    }
    const hang = limb.getPointAt(best)
    const scale = 1.22 + 0.36 * m.weight
    const top = slot.pos.y + MANGO_HALF_HEIGHT * scale
    let stemLength = hang.y - top
    const center = V(hang.x, slot.pos.y, hang.z + 0.12)
    if (stemLength < 0.3) {
      stemLength = 0.3
      center.y = hang.y - stemLength - MANGO_HALF_HEIGHT * scale
    }
    const stemTop = V(hang.x, hang.y - 0.05, hang.z + 0.12)

    // flow path: trunk (front surface) → limb → stem → fruit
    const path: THREE.Vector3[] = []
    const side = Math.sign(hang.x) || 1
    const limbStart = limb.getPointAt(0)
    for (let k = 0; k <= 18; k++) {
      const t = k / 18
      const y = PLATFORM_TOP + 0.3 + t * (limbStart.y - PLATFORM_TOP - 0.3)
      const ang = Math.PI / 2 - side * (0.35 + 0.25 * t)
      const r = trunkRadius(y) + 0.04
      path.push(V(Math.cos(ang) * r * (1 - 0.55 * t * t), y, Math.sin(ang) * r))
    }
    const up = V(0, 0.7, 0.7).normalize()
    for (let k = 1; k <= 30; k++) {
      const t = (k / 30) * best
      const r = THREE.MathUtils.lerp(0.62, 0.18, t)
      path.push(limb.getPointAt(t).addScaledVector(up, r * 1.02))
    }
    path.push(stemTop.clone(), V(stemTop.x, stemTop.y - stemLength, stemTop.z))
    return {
      id: m.app.id, datum: m, category: c.name, color: c.color, index: i, scale, limb: slot.limb,
      center, stemTop, stemLength, flowPath: resample(path, 160),
    }
  })

  /* ---- trunk ---- */
  const trunkCore = curve([V(0, TRUNK_BASE, 0), V(0.03, 2.2, 0), V(-0.03, 4.2, -0.02), V(0, TRUNK_TOP, -0.08)])
  const strands: TreeLayout['strands'] = []
  const STRANDS = 10
  for (let s = 0; s < STRANDS; s++) {
    const a0 = (s / STRANDS) * Math.PI * 2 + rnd() * 0.25
    const pts: THREE.Vector3[] = []
    for (let k = 0; k <= 14; k++) {
      const t = k / 14
      const y = TRUNK_BASE + 0.05 + t * (TRUNK_TOP - TRUNK_BASE - 0.3)
      const ang = a0 + Math.sin(t * Math.PI) * 0.55
      const r = trunkRadius(y) * 0.8
      pts.push(V(Math.cos(ang) * r, y, Math.sin(ang) * r))
    }
    const base = 0.24 + rnd() * 0.06
    strands.push({ curve: curve(pts), radius: (t) => base * (1 - 0.3 * t) + 0.32 * Math.pow(1 - t, 5) })
  }

  /* ---- roots ---- */
  const roots: TreeLayout['roots'] = []
  const ROOTS = 12
  for (let r = 0; r < ROOTS; r++) {
    const a = (r / ROOTS) * Math.PI * 2 + (rnd() - 0.5) * 0.35
    const len = 3.0 + rnd() * 1.3
    const dir = (d: number, y: number, wob = 0) => V(Math.cos(a + wob) * d, y, Math.sin(a + wob) * d)
    roots.push({
      curve: curve([dir(1.1, 1.3), dir(1.9, 0.62, 0.05), dir(len * 0.72, PLATFORM_TOP + 0.08, 0.12), dir(len, PLATFORM_TOP - 0.03, 0.2)]),
      radius: [0.46 + rnd() * 0.1, 0.04],
      delay: rnd() * 0.4,
    })
  }

  /* ---- limbs + foliage shoots ---- */
  const branches: BranchLayout[] = limbIds.map((id, index) => {
    const main = limbCurves.get(id)!
    const shoots: BranchLayout['shoots'] = []
    const n = id === 'center' ? 4 : 5
    for (let k = 0; k < n; k++) {
      const t = 0.25 + (k / n) * 0.7
      const from = main.getPointAt(t)
      const sx = id === 'center' ? (k % 2 ? 1 : -1) * (1.2 + rnd() * 1.6) : (rnd() - 0.4) * 1.6 * Math.sign(from.x)
      const to = from.clone().add(V(sx, 1.0 + rnd() * 1.4, -0.6 - rnd() * 1.1))
      shoots.push({ curve: curve([from, from.clone().lerp(to, 0.5).add(V(0, 0.3, 0)), to]), radius: [0.12, 0.03] })
    }
    return { id, index, main, mainRadius: id === 'center' ? [0.7, 0.14] : [0.62, 0.17], shoots, twigs: [] as BranchLayout['twigs'] }
  })

  /* ---- canopy structure ---- */
  const canopy: TreeLayout['canopy'] = []
  ;[V(-3.3, 10.7, -1.6), V(3.4, 10.7, -1.5), V(-6.6, 9.9, -1.8), V(6.7, 9.8, -1.7), V(-1.6, 11.3, -1.6), V(1.7, 11.3, -1.7)].forEach(
    (target, i) => {
      const src = branches[i % 2 === 0 ? 0 : 1].main.getPointAt(0.3 + (i >> 1) * 0.15)
      const start = i >= 4 ? branches[4].main.getPointAt(0.6) : src
      canopy.push({ curve: curve([start, start.clone().lerp(target, 0.5).add(V(0, 0.6, -0.2)), target]), radius: [0.2, 0.05], delay: i * 0.1 })
    },
  )

  /* ---- fine twigs + leaf rosettes ---- */
  const rosettes: Rosette[] = []
  const canopyCenter = V(0, 8.0, -1.3)
  const outward = (p: THREE.Vector3) => p.clone().sub(canopyCenter).normalize().add(V(0, 0.45, 0.15)).normalize()
  const sprout = (from: THREE.Vector3, dir: THREE.Vector3, len: number, out: BranchLayout['twigs']) => {
    const bend = V((rnd() - 0.5) * 0.4, 0.25 + rnd() * 0.2, (rnd() - 0.5) * 0.4)
    const to = from.clone().addScaledVector(dir.clone().add(bend).normalize(), len)
    const mid = from.clone().lerp(to, 0.5).add(V(0, len * 0.12, 0))
    const c = curve([from, mid, to])
    out.push({ curve: c, radius: [0.045, 0.014] })
    rosettes.push({ pos: to, dir: c.getTangentAt(1).normalize(), size: 0.9 + rnd() * 0.3 })
  }
  branches.forEach((b) => {
    const carriers = [...b.shoots.map((s) => s.curve)]
    for (const c of carriers) {
      rosettes.push({ pos: c.getPointAt(1), dir: c.getTangentAt(1).normalize(), size: 1.05 })
      const n = 2 + Math.floor(rnd() * 2)
      for (let k = 0; k < n; k++) {
        const t = 0.3 + rnd() * 0.6
        const from = c.getPointAt(t)
        const side = V(rnd() - 0.5, 0, rnd() - 0.5).normalize()
        sprout(from, outward(from).add(side.multiplyScalar(0.8)).normalize(), 0.55 + rnd() * 0.5, b.twigs)
      }
    }
    // twigs straight off the limb, above the fruit line
    for (let k = 0; k < 6; k++) {
      const t = 0.3 + (k / 6) * 0.68
      const from = b.main.getPointAt(t)
      sprout(from, outward(from), 0.6 + rnd() * 0.5, b.twigs)
    }
  })
  canopy.forEach((c) => {
    rosettes.push({ pos: c.curve.getPointAt(1), dir: c.curve.getTangentAt(1).normalize(), size: 1.1 })
    for (let k = 0; k < 4; k++) {
      const from = c.curve.getPointAt(0.35 + k * 0.17)
      // canopy twigs are attached to the nearest limb so highlights stay per limb
      sprout(from, outward(from), 0.55 + rnd() * 0.5, branches[4].twigs)
    }
  })

  return { mangoes, overflow, branches, canopy, strands, roots, trunkCore, rosettes }
}
