import type { Vector3 } from 'three'
import { create } from 'zustand'

interface TreeState {
  hoveredId: string | null
  selectedId: string | null
  /** Bumped to replay the entrance animation. */
  introKey: number
  setHovered: (id: string | null) => void
  select: (id: string | null) => void
  replayIntro: () => void
}

export const useTreeStore = create<TreeState>((set) => ({
  hoveredId: null,
  selectedId: null,
  introKey: 0,
  setHovered: (hoveredId) => set({ hoveredId }),
  select: (selectedId) => set({ selectedId }),
  replayIntro: () => set((s) => ({ introKey: s.introKey + 1, selectedId: null, hoveredId: null })),
}))

/** World positions of mango centres, written by MangoNode, read by the camera. */
export const mangoWorld = new Map<string, Vector3>()

/* Entrance timeline -------------------------------------------------- */

const intro = { start: -1, key: -1 }

/** Seconds since the entrance animation started. */
export function introTime(elapsed: number): number {
  const key = useTreeStore.getState().introKey
  if (intro.start < 0 || intro.key !== key) {
    intro.start = elapsed
    intro.key = key
  }
  return elapsed - intro.start
}

export const INTRO = {
  platform: [0, 1.0],
  roots: [0.3, 1.3],
  trunk: [0.9, 1.6],
  profile: [2.2, 0.9],
  branches: [2.0, 1.3],
  twigs: [2.9, 1.0],
  canopy: [2.3, 1.4],
  leaves: [3.0, 2.0],
  mangoes: [3.9, 0.9],
  camera: [0, 5.2],
} as const

export const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
export const phase = (t: number, [start, dur]: readonly [number, number], delay = 0) =>
  clamp01((t - start - delay) / dur)
export const easeOutCubic = (x: number) => 1 - Math.pow(1 - x, 3)
export const easeInOutCubic = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2)
export const easeOutBack = (x: number) => {
  const c1 = 1.70158
  const c3 = c1 + 1
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2)
}
