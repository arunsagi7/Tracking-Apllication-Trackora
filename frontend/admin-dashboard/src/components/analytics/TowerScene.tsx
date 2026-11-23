import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import type { SceneKind } from '@/components/analytics/towerProps'

/**
 * WebGL version of the workforce tower: every layer is a slab of rounded cubes, lit by a warm key light with
 * soft shadows; small furnished scenes stand in the gaps. Layers fall one by one under gravity, land with a
 * squash, a bounce and a puff of dust. Heights and numbers come from the parent (real data); the furniture,
 * light and motion are decoration.
 */

export interface TowerLayer {
  id: string
  title: string
  seconds: number
  color: string
  scene: SceneKind
}

interface Props {
  layers: TowerLayer[] // top to bottom, as in the parent
  crownColor: string
  still: boolean
  runKey: string
  active: string | null
  onActive: (id: string | null) => void
  dropAt: (order: number) => number
  landAt: (order: number) => number
  renderCallout: (id: string, delayMs: number, side: 'left' | 'right') => ReactNode
  ariaLabel: string
  onFail: () => void
}

// ---- world (1 unit = one cube cell) --------------------------------------------------------------------
const N = 8 // cells per side
const HALF = N / 2
const BODY_CELLS = 14 // cells shared by the layers in proportion to their time
const CROWN_CELLS = 3
const GAP = 5.4 // open space between layers, where the scenes stand
const FALL = 16 // drop height
const DROP_S = 1.15
const LAND = 0.62
const CALLOUT_W = 270
const CALLOUT_H = 118

interface Built {
  dispose(): void
  anchors(): { id: string; x: number; y: number }[]
  setActive(id: string | null): void
  height: number
}

type Mat = THREE.MeshStandardMaterial

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const g = c.getContext('2d')!
  draw(g)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

function screenTexture(kind: 'code' | 'chart' | 'sleep'): THREE.CanvasTexture {
  if (kind === 'code') {
    const t = canvasTexture(512, 640, (g) => {
      g.fillStyle = '#0F172A'; g.fillRect(0, 0, 512, 640)
      const cols = ['#7DD3FC', '#FCA5A5', '#86EFAC', '#FDE68A', '#C4B5FD']
      for (let i = 0; i < 40; i++) {
        const indent = [0, 1, 2, 1, 2, 3][i % 6] * 26
        let x = 28 + indent
        for (let k = 0; k < 1 + (i * 7) % 3; k++) {
          const w = 30 + ((i * 37 + k * 53) % 120)
          g.fillStyle = cols[(i + k) % cols.length]
          g.fillRect(x, 20 + i * 15.5, w, 7)
          x += w + 12
        }
      }
    })
    t.wrapT = THREE.RepeatWrapping
    t.repeat.set(1, 0.5)
    return t
  }
  if (kind === 'chart') {
    return canvasTexture(512, 320, (g) => {
      g.fillStyle = '#111827'; g.fillRect(0, 0, 512, 320)
      g.fillStyle = '#F97316'; g.fillRect(36, 30, 300, 18)
      g.fillStyle = '#374151'; g.fillRect(36, 60, 180, 10)
      const hs = [70, 110, 95, 150, 190]
      hs.forEach((h, i) => { g.fillStyle = i === 4 ? '#F97316' : '#FDBA74'; g.fillRect(60 + i * 80, 290 - h, 46, h) })
    })
  }
  return canvasTexture(512, 320, (g) => {
    const grd = g.createLinearGradient(0, 0, 0, 320)
    grd.addColorStop(0, '#1E2A5A'); grd.addColorStop(1, '#0F1736')
    g.fillStyle = grd; g.fillRect(0, 0, 512, 320)
    g.fillStyle = '#FDE68A'
    g.beginPath(); g.arc(240, 160, 62, 0, Math.PI * 2); g.fill()
    g.fillStyle = '#18224A'
    g.beginPath(); g.arc(270, 140, 56, 0, Math.PI * 2); g.fill()
    g.fillStyle = '#BFDBFE'; g.font = 'bold 44px system-ui, sans-serif'; g.fillText('z', 330, 120); g.font = 'bold 30px system-ui, sans-serif'; g.fillText('z', 372, 84)
  })
}

function softDot(): THREE.CanvasTexture {
  return canvasTexture(64, 64, (g) => {
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32)
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = r; g.fillRect(0, 0, 64, 64)
  })
}

function build(canvas: HTMLCanvasElement, width: number, small: boolean, p: Props, onFrameStill: () => boolean): Built {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.98
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap

  const scene = new THREE.Scene()
  const disposables: { dispose(): void }[] = []
  const own = <T extends { dispose(): void }>(x: T): T => { disposables.push(x); return x }
  const pmrem = own(new THREE.PMREMGenerator(renderer))
  const envRT = own(pmrem.fromScene(new RoomEnvironment(), 0.04))
  scene.environment = envRT.texture
  scene.environmentIntensity = 0.3

  // ---- light: warm key from the upper left (lights the left faces), soft fill from the right ----------
  scene.add(new THREE.HemisphereLight(0xfff4ea, 0xa8502f, 0.62))
  const key = new THREE.DirectionalLight(0xfff0de, 2.4)
  key.castShadow = true
  key.shadow.mapSize.set(2048, 2048)
  key.shadow.bias = -0.0004
  key.shadow.normalBias = 0.03
  key.shadow.radius = 6
  scene.add(key, key.target)
  const fill = new THREE.DirectionalLight(0xffd9c2, 0.45)
  scene.add(fill)

  // ---- shared geometry / materials ----------------------------------------------------------------
  const cellGeo = own(new RoundedBoxGeometry(0.97, 0.97, 0.97, 2, 0.06))
  const mats = new Map<string, Mat>()
  const mat = (color: string, o: Partial<THREE.MeshStandardMaterialParameters> = {}): Mat => {
    const k = color + JSON.stringify(o)
    let m = mats.get(k)
    if (!m) { m = own(new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0, ...o })); mats.set(k, m) }
    return m
  }
  const rb = (w: number, h: number, d: number, color: string, r = 0.04, o: Partial<THREE.MeshStandardMaterialParameters> = {}) => {
    const m = new THREE.Mesh(own(new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2, h / 2, d / 2))), mat(color, o))
    m.castShadow = true; m.receiveShadow = true
    return m
  }
  const cyl = (rt: number, rbm: number, h: number, color: string, o: Partial<THREE.MeshStandardMaterialParameters> = {}) => {
    const m = new THREE.Mesh(own(new THREE.CylinderGeometry(rt, rbm, h, 28)), mat(color, o))
    m.castShadow = true; m.receiveShadow = true
    return m
  }
  const dotTex = own(softDot())

  // ---- layout, bottom to top ----------------------------------------------------------------------
  const bodyLayers = [...p.layers].reverse()
  const total = bodyLayers.reduce((a, l) => a + l.seconds, 0) || 1
  const heights = bodyLayers.map((l) => Math.max(1, Math.round((l.seconds / total) * BODY_CELLS)))
  type Slab = { id: string; color: string; base: number; h: number; order: number; scene: SceneKind; group: THREE.Group; lift: number; vel: number; landed: boolean }
  const slabs: Slab[] = []
  let y = 0
  bodyLayers.forEach((l, k) => {
    slabs.push({ id: l.id, color: l.color, base: y, h: heights[k], order: k, scene: l.scene, group: new THREE.Group(), lift: 0, vel: 0, landed: false })
    y += heights[k] + GAP
  })
  slabs.push({ id: 'crown', color: p.crownColor, base: y, h: CROWN_CELLS, order: bodyLayers.length, scene: 'crown', group: new THREE.Group(), lift: 0, vel: 0, landed: false })
  const topY = y + CROWN_CELLS + 2.6

  const pickables: THREE.Object3D[] = []
  const animated: ((t: number, dt: number) => void)[] = []

  // ---- one slab of rounded cubes --------------------------------------------------------------------
  for (const s of slabs) {
    const cells: [number, number, number][] = []
    for (let iy = 0; iy < s.h; iy++)
      for (let ix = 0; ix < N; ix++)
        for (let iz = 0; iz < N; iz++)
          if (iy === s.h - 1 || ix === N - 1 || iz === N - 1) cells.push([ix, iy, iz]) // the only faces the camera sees
    const im = new THREE.InstancedMesh(cellGeo, own(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.68, metalness: 0 })), cells.length)
    const m4 = new THREE.Matrix4()
    const base = new THREE.Color(s.color)
    const c = new THREE.Color()
    cells.forEach(([ix, iy, iz], i) => {
      m4.makeTranslation(ix - HALF + 0.5, iy + 0.5, iz - HALF + 0.5)
      im.setMatrixAt(i, m4)
      const v = ((ix * 73856093) ^ (iy * 19349663) ^ (iz * 83492791)) % 1000 / 1000 // stable per-cell variation
      c.copy(base).offsetHSL(0, (v - 0.5) * 0.04, (v - 0.5) * 0.05)
      im.setColorAt(i, c)
    })
    im.castShadow = true; im.receiveShadow = true
    im.userData.layer = s.id
    s.group.add(im)
    pickables.push(im)
    s.group.position.y = s.base
    scene.add(s.group)
  }

  // ---- furniture ----------------------------------------------------------------------------------
  const desk = (g: THREE.Group, x: number, z: number, w: number, d: number) => {
    const top = rb(w, 0.12, d, '#E2A86E', 0.04, { roughness: 0.45 })
    top.position.set(x, 1.1, z); g.add(top)
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const leg = rb(0.11, 1.05, 0.11, '#7A4B2A', 0.02)
      leg.position.set(x + dx * (w / 2 - 0.15), 0.525, z + dz * (d / 2 - 0.15)); g.add(leg)
    }
    return 1.16
  }
  const monitor = (g: THREE.Group, x: number, deskTop: number, z: number, kind: 'code' | 'chart' | 'sleep', w = 1.45) => {
    const foot = rb(0.42, 0.04, 0.5, '#2B303B', 0.02); foot.position.set(x, deskTop + 0.02, z); g.add(foot)
    const neck = rb(0.08, 0.42, 0.1, '#2B303B', 0.02); neck.position.set(x - 0.05, deskTop + 0.25, z); g.add(neck)
    const body = rb(0.09, 0.9, w, '#1F232C', 0.03, { roughness: 0.35, metalness: 0.3 }); body.position.set(x, deskTop + 0.86, z); g.add(body)
    const tex = own(screenTexture(kind))
    const screen = new THREE.Mesh(own(new THREE.PlaneGeometry(w - 0.12, 0.78)),
      own(new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.85, roughness: 0.25, metalness: 0 })))
    screen.rotation.y = Math.PI / 2
    screen.position.set(x + 0.047, deskTop + 0.86, z)
    g.add(screen)
    if (kind === 'code') animated.push((_, dt) => { tex.offset.y = (tex.offset.y + dt * 0.035) % 1 })
  }
  const keyboard = (g: THREE.Group, x: number, deskTop: number, z: number) => {
    const k = rb(0.38, 0.04, 1.0, '#E5E7EB', 0.02); k.position.set(x, deskTop + 0.02, z); g.add(k)
  }
  const steam = (g: THREE.Group, x: number, y0: number, z: number) => {
    const mats2: THREE.SpriteMaterial[] = []
    const puffs: THREE.Sprite[] = []
    for (let i = 0; i < 6; i++) {
      const m = own(new THREE.SpriteMaterial({ map: dotTex, color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }))
      const sp = new THREE.Sprite(m); sp.scale.setScalar(0.22)
      g.add(sp); mats2.push(m); puffs.push(sp)
    }
    animated.push((t) => {
      puffs.forEach((sp, i) => {
        const u = ((t * 0.45 + i / puffs.length) % 1)
        sp.position.set(x + Math.sin(u * 6 + i) * 0.06, y0 + u * 1.1, z + Math.cos(u * 5 + i) * 0.05)
        sp.scale.setScalar(0.14 + u * 0.32)
        mats2[i].opacity = Math.sin(u * Math.PI) * 0.42
      })
    })
  }
  const mug = (g: THREE.Group, x: number, base: number, z: number, hot: boolean) => {
    const cup = cyl(0.17, 0.15, 0.34, '#FBF8F4', { roughness: 0.3 }); cup.position.set(x, base + 0.17, z); g.add(cup)
    const coffee = new THREE.Mesh(own(new THREE.CircleGeometry(0.145, 24)), mat('#5A2E14', { roughness: 0.2 }))
    coffee.rotation.x = -Math.PI / 2; coffee.position.set(x, base + 0.31, z); g.add(coffee)
    const handle = new THREE.Mesh(own(new THREE.TorusGeometry(0.08, 0.025, 8, 16)), mat('#FBF8F4', { roughness: 0.3 }))
    handle.position.set(x + 0.18, base + 0.18, z); handle.castShadow = true; g.add(handle)
    if (hot) steam(g, x, base + 0.4, z)
  }
  const plant = (g: THREE.Group, x: number, base: number, z: number, s = 1) => {
    const pot = cyl(0.3 * s, 0.24 * s, 0.55 * s, '#EFE6DC', { roughness: 0.7 }); pot.position.set(x, base + 0.275 * s, z); g.add(pot)
    const soil = new THREE.Mesh(own(new THREE.CircleGeometry(0.27 * s, 20)), mat('#4A2E1E')); soil.rotation.x = -Math.PI / 2; soil.position.set(x, base + 0.54 * s, z); g.add(soil)
    const leaves = new THREE.Group(); leaves.position.set(x, base + 0.52 * s, z); g.add(leaves)
    const leafGeo = own(new THREE.SphereGeometry(1, 16, 12))
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + (i % 2) * 0.3
      const lf = new THREE.Mesh(leafGeo, mat(i % 3 === 0 ? '#2E8B45' : i % 3 === 1 ? '#3FA556' : '#256F38', { roughness: 0.5 }))
      lf.scale.set(0.11 * s, 0.5 * s, 0.035 * s)
      lf.position.set(Math.cos(a) * 0.16 * s, 0.38 * s, Math.sin(a) * 0.16 * s)
      lf.rotation.set(Math.sin(a) * 0.55, -a, -Math.cos(a) * 0.55)
      lf.castShadow = true
      leaves.add(lf)
    }
    const phase = x * 3 + z
    animated.push((t) => { leaves.rotation.z = Math.sin(t * 0.9 + phase) * 0.04; leaves.rotation.x = Math.cos(t * 0.7 + phase) * 0.03 })
  }
  const laptop = (g: THREE.Group, x: number, base: number, z: number) => {
    const b = rb(0.85, 0.06, 1.25, '#B9BFCA', 0.03, { roughness: 0.3, metalness: 0.6 }); b.position.set(x, base + 0.03, z); g.add(b)
    const lid = rb(0.85, 0.04, 1.25, '#A7AEBB', 0.03, { roughness: 0.3, metalness: 0.6 }); lid.position.set(x, base + 0.08, z); g.add(lid)
  }
  const clock = (g: THREE.Group, x: number, base: number, z: number) => {
    const stand = rb(0.3, 0.12, 0.5, '#E7DED5', 0.04); stand.position.set(x, base + 0.06, z); g.add(stand)
    const face = cyl(0.42, 0.42, 0.08, '#FDF6EC', { roughness: 0.4 }); face.rotation.z = Math.PI / 2; face.position.set(x, base + 0.55, z); g.add(face)
    const ring = new THREE.Mesh(own(new THREE.TorusGeometry(0.42, 0.045, 10, 40)), mat('#E2542C', { roughness: 0.4 }))
    ring.rotation.y = Math.PI / 2; ring.position.set(x, base + 0.55, z); g.add(ring)
    const pivot = new THREE.Group(); pivot.position.set(x + 0.05, base + 0.55, z); g.add(pivot)
    const hand = rb(0.02, 0.3, 0.035, '#2E1A10', 0.01); hand.position.y = 0.14; pivot.add(hand)
    const hour = rb(0.02, 0.035, 0.22, '#2E1A10', 0.01); hour.position.set(x + 0.05, base + 0.55, z - 0.1); g.add(hour)
    animated.push((t) => { pivot.rotation.x = -t * 0.8 })
  }
  const sandwich = (g: THREE.Group, x: number, base: number, z: number) => {
    const plate = cyl(0.55, 0.5, 0.05, '#FFFFFF', { roughness: 0.25 }); plate.position.set(x, base + 0.025, z); g.add(plate)
    const layers: [string, number][] = [['#E8B46C', 0.12], ['#5DB548', 0.04], ['#E0452F', 0.05], ['#F3D36B', 0.04], ['#E8B46C', 0.12]]
    let yy = base + 0.05
    for (const [col, h] of layers) { const b = rb(0.62, h, 0.62, col, Math.min(0.04, h / 2)); b.position.set(x, yy + h / 2, z); b.rotation.y = 0.5; g.add(b); yy += h }
  }

  const furnish = (s: Slab) => {
    const g = new THREE.Group()
    g.position.y = s.h
    g.scale.setScalar(s.scene === 'crown' ? 1.55 : 1.3) // furniture a little larger than life, so it reads at this size
    s.group.add(g)
    // scenes stand toward the front corner (+x, +z), in view under the next layer
    const fx = s.scene === 'crown' ? 0 : 1.45
    const fz = s.scene === 'crown' ? 0 : 1.45
    switch (s.scene) {
      case 'crown': {
        const d = desk(g, fx - 0.4, fz - 0.2, 1.7, 3.0)
        monitor(g, fx - 0.95, d, fz - 0.4, 'chart', 1.6)
        keyboard(g, fx - 0.25, d, fz - 0.4)
        mug(g, fx - 0.1, d, fz + 0.85, true)
        plant(g, -1.7, 0, -1.6, 1.1)
        plant(g, 1.7, 0, 1.6, 0.85)
        break
      }
      case 'active': {
        const d = desk(g, fx, fz, 1.6, 3.2)
        monitor(g, fx - 0.5, d, fz - 0.78, 'code', 1.35)
        monitor(g, fx - 0.5, d, fz + 0.78, 'code', 1.35)
        keyboard(g, fx + 0.2, d, fz)
        mug(g, fx + 0.45, d, fz + 1.2, false)
        plant(g, fx - 2.1, 0, fz + 1.2, 0.9)
        break
      }
      case 'idle': {
        const d = desk(g, fx, fz, 1.5, 2.6)
        monitor(g, fx - 0.45, d, fz - 0.2, 'sleep', 1.5)
        mug(g, fx + 0.3, d, fz + 0.95, false)
        plant(g, fx + 1.2, 0, fz - 2.1, 0.85)
        break
      }
      case 'unrecorded': {
        const d = desk(g, fx, fz, 1.5, 2.4)
        laptop(g, fx, d, fz)
        clock(g, fx - 2.1, 0, fz + 1.1)
        break
      }
      case 'break': {
        const tray = rb(2.1, 0.14, 2.6, '#E9B27A', 0.05, { roughness: 0.5 }); tray.position.set(fx - 0.2, 0.07, fz - 0.2); g.add(tray)
        mug(g, fx - 0.6, 0.14, fz - 0.8, true)
        sandwich(g, fx + 0.1, 0.14, fz + 0.4)
        plant(g, fx - 2.2, 0, fz + 1.1, 0.9)
        break
      }
    }
  }
  slabs.forEach(furnish)

  // "Trackora" mark on the crown's right face (+x)
  {
    const crown = slabs[slabs.length - 1]
    const tex = own(canvasTexture(1024, 256, (g) => {
      g.fillStyle = '#F5873D'
      const r = 34; const x0 = 20; const y0 = 40; const s = 176
      g.beginPath(); g.moveTo(x0 + r, y0); g.arcTo(x0 + s, y0, x0 + s, y0 + s, r); g.arcTo(x0 + s, y0 + s, x0, y0 + s, r); g.arcTo(x0, y0 + s, x0, y0, r); g.arcTo(x0, y0, x0 + s, y0, r); g.fill()
      g.fillStyle = '#fff'; g.font = '800 128px "Segoe UI", system-ui, sans-serif'; g.textAlign = 'center'; g.fillText('T', x0 + s / 2, y0 + 134)
      g.textAlign = 'left'; g.fillStyle = '#FFF4EA'; g.font = '700 112px "Segoe UI", system-ui, sans-serif'; g.fillText('Trackora', 230, 140)
      g.fillStyle = '#FFE2CC'; g.font = '500 46px "Segoe UI", system-ui, sans-serif'; g.fillText('Workforce Intelligence', 236, 200)
    }))
    const logo = new THREE.Mesh(own(new THREE.PlaneGeometry(7.2, 1.8)), own(new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.5 })))
    logo.rotation.y = Math.PI / 2
    logo.position.set(HALF + 0.005, crown.h / 2, 0)
    crown.group.add(logo)
  }

  // ---- ground: real shadow + a soft contact shadow ------------------------------------------------
  const contactTex = own(canvasTexture(256, 256, (g) => {
    const r = g.createRadialGradient(128, 128, 20, 128, 128, 128)
    r.addColorStop(0, 'rgba(90,30,10,0.6)'); r.addColorStop(0.55, 'rgba(90,30,10,0.22)'); r.addColorStop(1, 'rgba(90,30,10,0)')
    g.fillStyle = r; g.fillRect(0, 0, 256, 256)
  }))
  const contact = new THREE.Mesh(own(new THREE.PlaneGeometry(19, 19)), own(new THREE.MeshBasicMaterial({ map: contactTex, transparent: true, depthWrite: false })))
  contact.rotation.x = -Math.PI / 2; contact.position.y = 0.01
  scene.add(contact)

  // ---- camera: orthographic, isometric angle, fitted so the tower fills the middle column -------------
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400)
  const center = new THREE.Vector3(0, topY / 2, 0)
  const dir = new THREE.Vector3(1, 0.78, 1).normalize()
  camera.position.copy(center).addScaledVector(dir, 120)
  camera.lookAt(center)
  camera.updateMatrixWorld()
  const inv = camera.matrixWorldInverse
  let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity
  for (const xx of [-HALF, HALF]) for (const zz of [-HALF, HALF]) for (const yy of [0, topY]) {
    const v = new THREE.Vector3(xx, yy, zz).applyMatrix4(inv)
    minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x); minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y)
  }
  const towerW = maxX - minX
  const towerH = maxY - minY
  const share = small ? 0.78 : 0.36 // part of the width the tower takes
  const viewW = towerW / share
  const pxPerUnit = width / viewW
  const height = Math.round(towerH * pxPerUnit * 1.1 + 40)
  const viewH = height / pxPerUnit
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2 - viewH * 0.02
  camera.left = cx - viewW / 2; camera.right = cx + viewW / 2
  camera.top = cy + viewH / 2; camera.bottom = cy - viewH / 2
  camera.updateProjectionMatrix()
  renderer.setSize(width, height, false)

  key.position.set(-9, topY + 30, 14); key.target.position.set(0, topY / 2, 0)
  const sc = key.shadow.camera as THREE.OrthographicCamera
  sc.left = -topY * 0.75; sc.right = topY * 0.75; sc.top = topY * 0.75; sc.bottom = -topY * 0.75; sc.near = 1; sc.far = topY * 4
  sc.updateProjectionMatrix()
  fill.position.set(16, topY * 0.4, -6)

  // ---- dust when a layer lands --------------------------------------------------------------------
  const bursts: { pts: THREE.Points; vel: Float32Array; born: number; mat: THREE.PointsMaterial }[] = []
  const burst = (yy: number, t: number) => {
    const n = 70
    const pos = new Float32Array(n * 3)
    const vel = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      const side = i % 4
      const u = Math.random() * N - HALF
      const px = side === 0 ? HALF : side === 1 ? -HALF : u
      const pz = side === 2 ? HALF : side === 3 ? -HALF : u
      pos.set([px, yy + 0.1, pz], i * 3)
      const out = new THREE.Vector3(px, 0, pz).normalize()
      vel.set([out.x * (1.2 + Math.random() * 1.6), 0.4 + Math.random() * 0.9, out.z * (1.2 + Math.random() * 1.6)], i * 3)
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    const m = new THREE.PointsMaterial({ map: dotTex, color: 0xf3dcc8, size: 16, sizeAttenuation: false, transparent: true, opacity: 0.85, depthWrite: false })
    const pts = new THREE.Points(geo, m)
    scene.add(pts)
    bursts.push({ pts, vel, born: t, mat: m })
  }

  // ---- interaction ----------------------------------------------------------------------------------
  let active: string | null = p.active
  const ray = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  const onMove = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect()
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
    ray.setFromCamera(ndc, camera)
    const hit = ray.intersectObjects(pickables, false)[0]
    const id = hit ? (hit.object.userData.layer as string) : null
    const next = id === 'crown' ? null : id
    canvas.style.cursor = next ? 'pointer' : 'default'
    if (next !== active) p.onActive(next)
  }
  const onLeave = () => { if (active) p.onActive(null) }
  canvas.addEventListener('pointermove', onMove)
  canvas.addEventListener('pointerleave', onLeave)

  // ---- animation ------------------------------------------------------------------------------------
  const clock0 = performance.now()
  let last = clock0
  const g = (2 * FALL) / Math.pow(DROP_S * LAND, 2)
  const builtAt = p.dropAt(slabs.length) / 1000 + DROP_S + 0.5
  let skip = false
  renderer.setAnimationLoop(() => {
    const now = performance.now()
    if ((now - clock0) / 1000 > builtAt && bursts.length === 0) { skip = !skip; if (skip) return }
    const t = (now - clock0) / 1000
    const dt = Math.min(0.05, (now - last) / 1000)
    last = now
    const still = onFrameStill()
    for (const s of slabs) {
      // hover lift on a spring
      const target = active === s.id ? 0.6 : 0
      s.vel += ((target - s.lift) * 140 - s.vel * 16) * dt
      s.lift += s.vel * dt
      let off = 0
      let sy = 1
      if (!still) {
        const start = p.dropAt(s.order) / 1000
        const tl = t - start
        const tLand = DROP_S * LAND
        if (tl < 0) off = FALL
        else if (tl < tLand) off = FALL - 0.5 * g * tl * tl
        else {
          const a = tl - tLand
          off = Math.abs(Math.sin(a * 13)) * 0.45 * Math.exp(-a * 6.5)
          sy = 1 - 0.05 * Math.exp(-a * 9) * Math.cos(a * 22)
          if (!s.landed) { s.landed = true; burst(s.base, t) }
        }
      }
      s.group.position.y = s.base + off + s.lift
      s.group.scale.set(1 + (1 - sy) * 0.5, sy, 1 + (1 - sy) * 0.5)
      s.group.visible = still || t >= p.dropAt(s.order) / 1000 - 0.02
    }
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i]
      const age = t - b.born
      const pos = b.pts.geometry.getAttribute('position') as THREE.BufferAttribute
      for (let k = 0; k < pos.count; k++) {
        pos.setXYZ(k, pos.getX(k) + b.vel[k * 3] * dt, pos.getY(k) + b.vel[k * 3 + 1] * dt, pos.getZ(k) + b.vel[k * 3 + 2] * dt)
        b.vel[k * 3] *= 0.96; b.vel[k * 3 + 2] *= 0.96; b.vel[k * 3 + 1] -= 0.6 * dt
      }
      pos.needsUpdate = true
      b.mat.opacity = Math.max(0, 0.85 * (1 - age / 1.1))
      if (age > 1.1) { scene.remove(b.pts); b.pts.geometry.dispose(); b.mat.dispose(); bursts.splice(i, 1) }
    }
    if (!still) for (const f of animated) f(t, dt)
    renderer.render(scene, camera)
  })

  const project = (v: THREE.Vector3) => {
    const q = v.clone().project(camera)
    return { x: (q.x + 1) / 2 * width, y: (1 - q.y) / 2 * height }
  }

  return {
    height,
    anchors() {
      // middle of the left face (+z) for left callouts, right face (+x) for right ones; crown on the left
      return slabs.map((s, k) => {
        const leftSide = s.id === 'crown' || (slabs.length - 2 - k) % 2 === 1
        const v = leftSide ? new THREE.Vector3(-0.6, s.base + s.h / 2, HALF) : new THREE.Vector3(HALF, s.base + s.h / 2, 0.6)
        return { id: s.id, ...project(v) }
      })
    },
    setActive(id) { active = id },
    dispose() {
      renderer.setAnimationLoop(null)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerleave', onLeave)
      for (const b of bursts) { b.pts.geometry.dispose(); b.mat.dispose() }
      for (const d of disposables) d.dispose()
      renderer.dispose()
    },
  }
}

export default function TowerScene(p: Props) {
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const api = useRef<Built | null>(null)
  const props = useRef(p)
  const stillRef = useRef(p.still)
  const [width, setWidth] = useState(0)
  const [layout, setLayout] = useState<{ height: number; anchors: { id: string; x: number; y: number }[] } | null>(null)

  useLayoutEffect(() => {
    props.current = p
    stillRef.current = p.still
  })

  useLayoutEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(Math.round(el.clientWidth)))
    ro.observe(el)
    setWidth(Math.round(el.clientWidth))
    return () => ro.disconnect()
  }, [])

  const layersKey = p.layers.map((l) => `${l.id}:${Math.round(l.seconds)}`).join('|')
  useEffect(() => {
    if (!canvas.current || width < 50) return
    let built: Built
    try {
      built = build(canvas.current, width, width < 640, { ...props.current, onActive: (id) => props.current.onActive(id) }, () => stillRef.current)
    } catch {
      props.current.onFail()
      return
    }
    api.current = built
    setLayout({ height: built.height, anchors: built.anchors() })
    return () => { built.dispose(); api.current = null }
  }, [width, layersKey, p.runKey])

  useEffect(() => { api.current?.setActive(p.active) }, [p.active])

  const small = width < 640
  const height = layout?.height ?? 600
  // callouts: crown + layers, same alternating sides as the anchors, never overlapping on one side
  const items = layout ? layout.anchors.map((a) => {
    const k = a.id === 'crown' ? p.layers.length : p.layers.length - 1 - p.layers.findIndex((l) => l.id === a.id)
    const side: 'left' | 'right' = a.id === 'crown' || (p.layers.length - 1 - k) % 2 === 1 ? 'left' : 'right'
    return { ...a, side, order: k }
  }).sort((a, b) => a.y - b.y) : []
  const free = { left: 0, right: 0 }
  const placed = items.map((it) => {
    const y = Math.max(it.y - CALLOUT_H / 2, free[it.side])
    free[it.side] = y + CALLOUT_H + 14
    return { ...it, boxY: y }
  })
  const fullH = Math.max(height, free.left, free.right)

  return (
    <div ref={wrap} className="relative w-full" style={{ height: fullH }} role="img" aria-label={p.ariaLabel}>
      <canvas ref={canvas} className="absolute left-0 top-0 h-auto w-full" style={{ height }} />
      {!small && layout && (
        <>
          <svg className="pointer-events-none absolute left-0 top-0" width={width} height={fullH} aria-hidden>
            {placed.map((it) => {
              const edgeX = it.side === 'left' ? CALLOUT_W + 12 : width - CALLOUT_W - 12
              const elbow = it.side === 'left' ? edgeX + 22 : edgeX - 22
              const delay = p.landAt(it.order)
              return (
                <g key={`l-${it.id}`}>
                  <path className="pt-line" pathLength={1} style={{ animationDelay: `${delay}ms` }}
                    d={`M${edgeX},${it.boxY + 22} H${elbow} V${it.y} H${it.x}`} fill="none" stroke="#D9481F" strokeWidth="1.6" />
                  <circle cx={it.x} cy={it.y} r="7" fill="#fff" opacity="0.9" />
                  <circle className="pt-dot" cx={it.x} cy={it.y} r="4" fill="#D9481F" />
                </g>
              )
            })}
          </svg>
          {placed.map((it) => (
            <div key={`c-${it.id}`} className="absolute" style={{ top: it.boxY, width: CALLOUT_W, ...(it.side === 'left' ? { left: 12 } : { right: 12 }), height: CALLOUT_H }}
              onMouseEnter={() => it.id !== 'crown' && p.onActive(it.id)} onMouseLeave={() => p.onActive(null)}>
              {p.renderCallout(it.id, p.landAt(it.order), it.side)}
            </div>
          ))}
        </>
      )}
    </div>
  )
}
