import * as THREE from 'three'

/** Mango body: lathe profile, then bent into a beaked, slightly flattened fruit. Height ≈ 1.5. */
export function createMangoGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = []
  const N = 48
  for (let i = 0; i <= N; i++) {
    const s = i / N
    const y = -Math.cos(Math.PI * s)
    let r = Math.pow(Math.sin(Math.PI * s), 0.82) * 0.6
    r *= 1 + 0.12 * -y // fuller lower body
    pts.push(new THREE.Vector2(Math.max(r, 0.0005), y * 0.75))
  }
  const geo = new THREE.LatheGeometry(pts, 64)
  const p = geo.attributes.position as THREE.BufferAttribute
  const colors = new Float32Array(p.count * 3)
  const bottom = new THREE.Color('#ffb02e')
  const mid = new THREE.Color('#ffe782')
  const top = new THREE.Color('#cfe25a')
  const blush = new THREE.Color('#ff8a2a')
  const c = new THREE.Color()
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i)
    const y = p.getY(i)
    let z = p.getZ(i)
    const ny = y / 0.75
    const low = Math.max(0, -ny)
    const high = Math.max(0, ny)
    x += 0.17 * low * low * low // beak
    x -= 0.05 * high * high
    z *= 0.84
    p.setXYZ(i, x, y, z)

    if (ny < 0) c.copy(mid).lerp(bottom, Math.pow(-ny, 1.4))
    else c.copy(mid).lerp(top, Math.pow(ny, 2.2))
    const side = Math.max(0, x / 0.7) * Math.max(0, 1 - Math.abs(ny + 0.2))
    c.lerp(blush, side * 0.18)
    colors[i * 3] = c.r
    colors[i * 3 + 1] = c.g
    colors[i * 3 + 2] = c.b
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geo.computeVertexNormals()
  return geo
}

/**
 * Mango leaf: short petiole + lanceolate blade, cupped along the midrib, arching and
 * drooping toward the tip with a slight twist. Pivot at the petiole base, blade along +Y
 * facing +Z. UVs: u across the blade, v base → tip (for the vein texture).
 */
export function createLeafGeometry(length = 0.62, width = 0.2): THREE.BufferGeometry {
  const segL = 14
  const segW = 3 // per side
  const petiole = 0.1 // fraction of length
  const pos: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  const rowLen = segW * 2 + 1
  for (let i = 0; i <= segL; i++) {
    const t = i / segL
    const bt = Math.max(0, (t - petiole) / (1 - petiole)) // blade parameter
    // lanceolate outline: widest just below the middle, long acuminate tip
    const outline = t < petiole ? 0.06 : Math.pow(Math.sin(Math.PI * Math.pow(bt, 0.85)), 0.9) * (1 - 0.35 * bt * bt)
    const w = Math.max(0.012, outline * width * 0.5)
    const y = t * length
    const arch = -0.07 * Math.sin(Math.PI * t) * length + 0.16 * Math.pow(t, 3) * length // up, then droop back
    const twist = 0.35 * bt
    for (let j = -segW; j <= segW; j++) {
      const u = j / segW
      const x0 = u * w
      const cup = Math.pow(Math.abs(u), 1.6) * w * 0.55 // V-fold along the midrib
      const z0 = cup + arch
      const x = x0 * Math.cos(twist) - z0 * Math.sin(twist) * 0.3
      const z = z0 + x0 * Math.sin(twist) * 0.3
      pos.push(x, y, z)
      uv.push(u * 0.5 + 0.5, bt)
    }
  }
  for (let i = 0; i < segL; i++) {
    for (let j = 0; j < rowLen - 1; j++) {
      const a = i * rowLen + j
      const b = (i + 1) * rowLen + j
      idx.push(a, b, a + 1, b, b + 1, a + 1)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geo.setIndex(idx)
  geo.computeVertexNormals()
  return geo
}

/** Plane bent around the Y axis so a label hugs the mango's curved front. */
export function createCurvedPlane(width: number, height: number, bend: number): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(width, height, 20, 4)
  const p = geo.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i)
    const y = p.getY(i)
    p.setZ(i, -bend * (x * x + 0.35 * y * y))
  }
  geo.computeVertexNormals()
  return geo
}
