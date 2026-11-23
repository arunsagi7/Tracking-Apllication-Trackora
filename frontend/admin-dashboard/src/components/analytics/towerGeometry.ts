/** Isometric helpers for the tower scenes. World: x, y on a slab's top, z up. Screen: sx = cx + x - y, sy = y0 + (x + y) / 2 - z. */

export type Pt = (x: number, y: number, z: number) => [number, number]

export function projector(cx: number, y0: number): Pt {
  return (x, y, z) => [cx + x - y, y0 + (x + y) / 2 - z]
}

export const pts = (list: [number, number][]) => list.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(' ')

export function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16)
  const target = amount < 0 ? 0 : 255
  const a = Math.abs(amount)
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(c + (target - c) * a))
  return `#${ch.map((c) => c.toString(16).padStart(2, '0')).join('')}`
}

/** Transform for drawing flat on a right face (plane x = const, facing +x), origin at P(x, y, z). */
export function onRight(P: Pt, x: number, y: number, z: number) {
  const [ox, oy] = P(x, y, z)
  return `matrix(1 -0.5 0 1 ${ox.toFixed(1)} ${oy.toFixed(1)})`
}
