/**
 * Procedural textures (generated once on a canvas, no image downloads):
 *  - leaf albedo: midrib, curved secondary veins, darker margins, fine mottling
 *  - leaf normal map: raised midrib/veins
 *  - bark normal map: long fibres and grooves, tileable
 * Albedo maps are near-white so per-instance leaf colours tint them.
 */
import * as THREE from 'three'

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** Tileable value noise on a w×h grid of `cells`. */
function valueNoise(w: number, h: number, cx: number, cy: number, seed: number) {
  const r = rng(seed)
  const grid = new Float32Array(cx * cy).map(() => r())
  const out = new Float32Array(w * h)
  const sm = (t: number) => t * t * (3 - 2 * t)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const gx = (x / w) * cx
      const gy = (y / h) * cy
      const x0 = Math.floor(gx)
      const y0 = Math.floor(gy)
      const fx = sm(gx - x0)
      const fy = sm(gy - y0)
      const g = (i: number, j: number) => grid[((j + cy) % cy) * cx + ((i + cx) % cx)]
      const a = g(x0, y0) + (g(x0 + 1, y0) - g(x0, y0)) * fx
      const b = g(x0, y0 + 1) + (g(x0 + 1, y0 + 1) - g(x0, y0 + 1)) * fx
      out[y * w + x] = a + (b - a) * fy
    }
  return out
}

/** Height field (0..1) → tangent-space normal map canvas. */
function heightToNormal(height: Float32Array, w: number, h: number, strength: number, wrap: boolean) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  const img = ctx.createImageData(w, h)
  const at = (x: number, y: number) => {
    if (wrap) return height[((y + h) % h) * w + ((x + w) % w)]
    return height[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))]
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength
      const len = Math.hypot(dx, dy, 1)
      const i = (y * w + x) * 4
      img.data[i] = ((-dx / len) * 0.5 + 0.5) * 255
      img.data[i + 1] = ((dy / len) * 0.5 + 0.5) * 255
      img.data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255
      img.data[i + 3] = 255
    }
  ctx.putImageData(img, 0, 0)
  return canvas
}

/* ------------------------------------------------------------------ */
/* Leaf                                                                */
/* ------------------------------------------------------------------ */

let leafCache: { map: THREE.Texture; normalMap: THREE.Texture } | null = null

/** UV layout: u = across the blade (0 left edge → 1 right edge), v = base → tip. */
export function getLeafTextures() {
  if (leafCache) return leafCache
  const W = 256
  const H = 512
  const color = document.createElement('canvas')
  color.width = W
  color.height = H
  const ctx = color.getContext('2d')!
  const height = new Float32Array(W * H)
  const mottle = valueNoise(W, H, 16, 32, 5)
  const fine = valueNoise(W, H, 64, 128, 9)

  // veins as a distance field: midrib + ~9 pairs of curved secondary veins
  const veinField = (u: number, v: number) => {
    const x = u - 0.5
    let d = Math.abs(x) * 1.0 // midrib
    let rib = Math.exp(-Math.pow(Math.abs(x) / (0.012 + 0.01 * (1 - v)), 2))
    let sec = 0
    const n = 9
    for (let k = 0; k < n; k++) {
      const v0 = 0.1 + (k / n) * 0.82
      // secondary vein leaves the midrib at v0 and curves toward the tip
      const ax = Math.abs(x)
      const vv = v0 + ax * 1.1 + ax * ax * 1.4
      const dist = Math.abs(v - vv)
      const fade = Math.max(0, 1 - ax / 0.46)
      sec = Math.max(sec, Math.exp(-Math.pow(dist / 0.007, 2)) * fade)
      d = Math.min(d, dist)
    }
    rib = Math.min(1, rib)
    return { rib, sec }
  }

  const img = ctx.createImageData(W, H)
  for (let y = 0; y < H; y++) {
    const v = 1 - y / H
    for (let x = 0; x < W; x++) {
      const u = x / W
      const { rib, sec } = veinField(u, v)
      const edge = Math.pow(Math.abs(u - 0.5) * 2, 3)
      const m = mottle[y * W + x]
      const f = fine[y * W + x]
      // base luminance: lighter centre, darker margins, gentle mottling
      let lum = 0.86 - 0.22 * edge + 0.08 * (m - 0.5) + 0.04 * (f - 0.5)
      lum += 0.16 * rib + 0.09 * sec
      // slightly lighter tip / base
      lum += 0.04 * Math.pow(v, 4)
      const i = (y * W + x) * 4
      const L = Math.min(1, lum)
      img.data[i] = L * 255 * (1 + 0.06 * rib) // veins a touch yellow
      img.data[i + 1] = L * 255
      img.data[i + 2] = L * 255 * (0.92 - 0.1 * rib)
      img.data[i + 3] = 255
      height[y * W + x] = 0.55 * rib + 0.3 * sec + 0.04 * f - 0.15 * edge
    }
  }
  ctx.putImageData(img, 0, 0)

  const map = new THREE.CanvasTexture(color)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 8
  const normalMap = new THREE.CanvasTexture(heightToNormal(height, W, H, 6, false))
  normalMap.anisotropy = 8
  leafCache = { map, normalMap }
  return leafCache
}

/* ------------------------------------------------------------------ */
/* Bark                                                                */
/* ------------------------------------------------------------------ */

let barkCache: THREE.Texture | null = null

/** Tileable bark normal map. u runs along the branch, v around it. */
export function getBarkNormalMap() {
  if (barkCache) return barkCache
  const W = 512
  const H = 256
  // long fibres: low frequency along the branch, high frequency around it
  const fibres = valueNoise(W, H, 6, 48, 21)
  const grooves = valueNoise(W, H, 12, 20, 33)
  const grain = valueNoise(W, H, 64, 64, 47)
  const knots = valueNoise(W, H, 4, 4, 59)
  const height = new Float32Array(W * H)
  for (let i = 0; i < W * H; i++) {
    const g = grooves[i]
    const groove = Math.pow(Math.abs(g - 0.5) * 2, 0.6) // sharp creases
    height[i] = 0.55 * fibres[i] + 0.3 * groove + 0.08 * grain[i] + 0.2 * Math.pow(knots[i], 6)
  }
  const tex = new THREE.CanvasTexture(heightToNormal(height, W, H, 4, true))
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.anisotropy = 8
  tex.channel = 1 // sampled with the uv1 set (metric bark coordinates)
  barkCache = tex
  return tex
}
