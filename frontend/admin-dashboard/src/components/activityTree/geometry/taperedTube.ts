import * as THREE from 'three'

export interface TubeOptions {
  /** Relative radial unevenness (0 = perfect cylinder). Gives bark ridges, swellings and an oval section. */
  roughness?: number
  /** Seed so each branch gets its own irregularities. */
  seed?: number
  /** Bark texture density (repeats per world unit). */
  barkDensity?: number
}

/**
 * Tube along a curve whose radius varies along its length.
 * Indices are ordered from start to end so `setDrawRange` can "grow" the tube.
 *  - uv  : x = position along the curve (0..1), y = around (0..1)  → energy veins
 *  - uv1 : metric coordinates (world units along × around)          → bark normal map
 */
export function taperedTube(
  curve: THREE.Curve<THREE.Vector3>,
  segments: number,
  radial: number,
  radius: (t: number) => number,
  opts: TubeOptions = {},
): THREE.BufferGeometry {
  const { roughness = 0, seed = 1, barkDensity = 0.9 } = opts
  const frames = curve.computeFrenetFrames(segments, false)
  const count = (segments + 1) * (radial + 1)
  const pos = new Float32Array(count * 3)
  const nor = new Float32Array(count * 3)
  const uv = new Float32Array(count * 2)
  const uv1 = new Float32Array(count * 2)
  const idx: number[] = []
  const P = new THREE.Vector3()
  const prev = new THREE.Vector3()
  const N = new THREE.Vector3()
  const length = curve.getLength()
  // integer repeats around so the bark texture wraps without a seam
  const aroundRepeats = Math.max(1, Math.round(2 * Math.PI * radius(0) * barkDensity))
  const ph = [seed * 1.7, seed * 2.9, seed * 4.3, seed * 0.7]

  let k = 0
  let s = 0
  for (let i = 0; i <= segments; i++) {
    const t = i / segments
    curve.getPointAt(t, P)
    if (i > 0) s += P.distanceTo(prev)
    prev.copy(P)
    const r = radius(t)
    const n = frames.normals[i]
    const b = frames.binormals[i]
    for (let j = 0; j <= radial; j++) {
      const v = (j / radial) * Math.PI * 2
      const sn = Math.sin(v)
      const cs = -Math.cos(v)
      N.set(cs * n.x + sn * b.x, cs * n.y + sn * b.y, cs * n.z + sn * b.z).normalize()
      let rr = r
      if (roughness > 0) {
        const along = s
        const ridge = Math.sin(v * 7 + along * 1.3 + ph[0]) * 0.35 + Math.sin(v * 13 - along * 2.1 + ph[1]) * 0.15
        const swell = Math.sin(along * 2.4 + ph[2]) * 0.35 + Math.sin(along * 5.7 + ph[3]) * 0.15
        const oval = Math.cos(2 * v + ph[0]) * 0.25
        rr = r * (1 + roughness * (ridge + swell + oval))
      }
      pos[k * 3] = P.x + rr * N.x
      pos[k * 3 + 1] = P.y + rr * N.y
      pos[k * 3 + 2] = P.z + rr * N.z
      nor[k * 3] = N.x
      nor[k * 3 + 1] = N.y
      nor[k * 3 + 2] = N.z
      uv[k * 2] = t
      uv[k * 2 + 1] = j / radial
      uv1[k * 2] = s * barkDensity * 0.5
      uv1[k * 2 + 1] = (j / radial) * aroundRepeats
      k++
    }
  }
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j
      const b = (i + 1) * (radial + 1) + j
      idx.push(a, b, a + 1, b, b + 1, a + 1)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  geo.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2))
  geo.setIndex(idx)
  if (roughness > 0) smoothNormalsKeepSeam(geo, segments, radial)
  geo.userData = { segments, radial, length }
  geo.computeBoundingSphere()
  return geo
}

/** Recompute normals for the uneven surface, averaging across the wrap seam. */
function smoothNormalsKeepSeam(geo: THREE.BufferGeometry, segments: number, radial: number) {
  geo.computeVertexNormals()
  const n = geo.attributes.normal as THREE.BufferAttribute
  for (let i = 0; i <= segments; i++) {
    const a = i * (radial + 1)
    const b = a + radial
    const x = (n.getX(a) + n.getX(b)) / 2
    const y = (n.getY(a) + n.getY(b)) / 2
    const z = (n.getZ(a) + n.getZ(b)) / 2
    const l = Math.hypot(x, y, z) || 1
    n.setXYZ(a, x / l, y / l, z / l)
    n.setXYZ(b, x / l, y / l, z / l)
  }
  n.needsUpdate = true
}

/** Reveal a tapered tube from its start to `progress` (0..1). */
export function setTubeGrowth(geo: THREE.BufferGeometry, progress: number) {
  const { segments, radial } = geo.userData as { segments: number; radial: number }
  const p = Math.min(1, Math.max(0, progress))
  geo.setDrawRange(0, Math.ceil(segments * p) * radial * 6)
}
