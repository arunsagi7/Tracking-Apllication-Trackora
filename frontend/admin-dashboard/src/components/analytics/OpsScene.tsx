import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'

/**
 * WebGL "operations center": one office pod per department around a central hub. Pod names, employee counts,
 * the number of occupied desks and the active share come from the analytics API; the furniture, people,
 * glowing paths and light are decoration. Daily active time drives the holographic chart.
 */

export interface PodData {
  name: string
  employees: number
  withActivity: number
  activePct: number | null // active / (active + idle) in the selected range, null without data
  note?: string // optional: replaces the percentage on the label (platform dashboard: "3 working now")
  noteTitle?: string // optional tooltip for the note
}

interface Props {
  pods: PodData[] // at most 6 are drawn
  daily: number[] // active seconds per day, for the hologram
  dailyTitle?: string // hologram heading; defaults to "Active time per day"
  workingNow: number // people seated in the hub (live)
  still: boolean
  onFail: () => void
  onFocus?: (focused: boolean) => void
  onReady?: () => void
}

const ICONS: Record<string, string> = {
  code: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 12l9 5 9-5M3 16l9 5 9-5"/>',
  palette: '<circle cx="12" cy="12" r="9"/><circle cx="7.5" cy="11" r="1.2"/><circle cx="10" cy="7" r="1.2"/><circle cx="14.5" cy="7" r="1.2"/>',
  mega: '<path d="M3 10v4h3l7 4V6L6 10z"/><path d="M16 9a4 4 0 0 1 0 6"/>',
  chart: '<path d="M4 20h16M6 16v-4M10 16V8M14 16v-6M18 16V5"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c1-3.5 3.5-5.5 6.5-5.5s5.5 2 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5c2 .8 3.2 2.6 3.7 5.5"/>',
}

function iconFor(name: string): string {
  const n = name.toLowerCase()
  if (/eng|dev|tech|it\b|software/.test(n)) return 'code'
  if (/design|creative|ux|ui/.test(n)) return 'palette'
  if (/market|brand|growth/.test(n)) return 'mega'
  if (/sales|finance|account/.test(n)) return 'chart'
  if (/product/.test(n)) return 'layers'
  return 'users'
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

/** Deterministic random numbers, so the office looks the same on every visit. */
function seeded(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const POD_SPOTS: [number, number][] = [[-1, -12.6], [-12.8, -4.6], [12.8, -6.2], [-12.2, 7.4], [12.6, 6.0], [0.4, 13.6]]
const HOME_TARGET = new THREE.Vector3(-1.9, 0, -1.6)

function build(host: HTMLDivElement, labels: HTMLDivElement, p: Props, stillRef: { current: boolean }) {
  const rand = seeded(7)
  const rnd = <T,>(a: T[]): T => a[Math.floor(rand() * a.length)]
  let W = host.clientWidth
  let H = host.clientHeight

  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75))
  renderer.setSize(W, H)
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.92
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.domElement.style.display = 'block'
  host.appendChild(renderer.domElement)

  const labelRenderer = new CSS2DRenderer({ element: labels })
  labelRenderer.setSize(W, H)

  const disposables: { dispose(): void }[] = []
  const own = <T extends { dispose(): void }>(x: T): T => { disposables.push(x); return x }

  const scene = new THREE.Scene()
  const pmrem = own(new THREE.PMREMGenerator(renderer))
  const envRT = own(pmrem.fromScene(new RoomEnvironment(), 0.04))
  scene.environment = envRT.texture
  scene.environmentIntensity = 0.45

  const canvasTex = (w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, srgb = true) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h
    draw(c.getContext('2d')!, w, h)
    const t = own(new THREE.CanvasTexture(c)); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8
    return t
  }
  scene.background = canvasTex(1024, 1024, (g, w, h) => {
    const r = g.createRadialGradient(w * 0.5, h * 0.48, 0, w * 0.5, h * 0.5, w * 0.75)
    r.addColorStop(0, '#31466e'); r.addColorStop(0.45, '#1c2a46'); r.addColorStop(1, '#0a1122')
    g.fillStyle = r; g.fillRect(0, 0, w, h)
  })

  const camera = new THREE.PerspectiveCamera(30, W / H, 0.5, 400)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true; controls.dampingFactor = 0.06
  controls.minPolarAngle = 0.35; controls.maxPolarAngle = 1.2
  controls.minDistance = 12; controls.maxDistance = 110
  controls.screenSpacePanning = false
  controls.enablePan = false
  // the wheel scrolls the page; Ctrl/Cmd + wheel zooms the office
  const onWheel = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) e.stopImmediatePropagation() }
  renderer.domElement.addEventListener('wheel', onWheel, { capture: true })
  const homeDistance = () => { const a = W / H; return a >= 1.75 ? 69 : Math.min(140, (69 * 1.75) / a) }
  const homeCam = () => { const D = homeDistance(); const ph = 0.86; return new THREE.Vector3(0, Math.cos(ph) * D, Math.sin(ph) * D).add(HOME_TARGET) }
  camera.position.copy(homeCam()); controls.target.copy(HOME_TARGET)

  // ---- lights ----
  scene.add(new THREE.HemisphereLight(0xe6efff, 0x1e2a44, 0.3))
  const sun = new THREE.DirectionalLight(0xf4f8ff, 1.7)
  sun.position.set(-16, 30, 14); sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, { left: -24, right: 24, top: 24, bottom: -24, near: 5, far: 80 })
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03
  scene.add(sun)
  const rim = new THREE.DirectionalLight(0x6aa8ff, 0.8); rim.position.set(18, 10, -20); scene.add(rim)

  // ---- textures & materials ----
  const woodTexture = (hex: number, planks = 8) => {
    const base = new THREE.Color(hex)
    const t = canvasTex(512, 512, (g, S) => {
      const ph = S / planks
      for (let r = 0; r < planks; r++) {
        let x = -rand() * 200
        while (x < S) {
          const len = 170 + rand() * 230
          const col = base.clone().offsetHSL((rand() - 0.5) * 0.015, (rand() - 0.5) * 0.08, (rand() - 0.5) * 0.07)
          g.fillStyle = '#' + col.getHexString(); g.fillRect(x, r * ph, len, ph)
          for (let k = 0; k < 16; k++) {
            g.strokeStyle = `rgba(70,35,10,${rand() * 0.13})`; g.lineWidth = rand() * 1.6 + 0.3
            const y = r * ph + rand() * ph; g.beginPath(); g.moveTo(x, y)
            g.bezierCurveTo(x + len * 0.3, y + (rand() - 0.5) * 5, x + len * 0.6, y + (rand() - 0.5) * 5, x + len, y); g.stroke()
          }
          g.fillStyle = 'rgba(35,18,6,.4)'; g.fillRect(x, r * ph, 1.5, ph); x += len
        }
        g.fillStyle = 'rgba(35,18,6,.45)'; g.fillRect(0, r * ph, S, 1.5)
      }
    })
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    return t
  }
  const floorTex = woodTexture(0xc49568, 10); floorTex.repeat.set(0.2, 0.2)
  const deskTex = woodTexture(0xd4ad82, 4)
  const wallTex = woodTexture(0xb98a5e, 14)
  const std = (color: number, roughness = 0.6, metalness = 0, extra: THREE.MeshStandardMaterialParameters = {}) =>
    own(new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra }))
  const M = {
    body: std(0x3a332f, 0.32, 0.65), foot: std(0x221d1a, 0.45, 0.5),
    floor: std(0xffffff, 0.5, 0, { map: floorTex }), desk: std(0xffffff, 0.45, 0, { map: deskTex }), wall: std(0xffffff, 0.6, 0, { map: wallTex }),
    white: std(0xece6df, 0.5), offwhite: std(0xd8d0c6, 0.55), black: std(0x141414, 0.3, 0.4), metal: std(0x8a8580, 0.3, 0.8), fabric: std(0x262629, 0.85),
    glass: own(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.13, side: THREE.DoubleSide, depthWrite: false })),
    glow: own(new THREE.MeshStandardMaterial({ color: 0x3b82f6, emissive: 0x2563eb, emissiveIntensity: 4, roughness: 0.4 })),
    soil: std(0x2b1d14, 0.95),
    leaves: [std(0x4b8a30, 0.5, 0, { side: THREE.DoubleSide }), std(0x2f6a22, 0.55, 0, { side: THREE.DoubleSide }), std(0x6aa23c, 0.5, 0, { side: THREE.DoubleSide })],
    pots: [std(0xe9e3dc, 0.45), std(0xb5653a, 0.7), std(0x3a3532, 0.4, 0.2), std(0xcbbba8, 0.6)],
  }
  const books = [0xc2452d, 0x2f5d8a, 0xe0b04a, 0x5a7d4f, 0xe8e1d6, 0x7a4a7e, 0x333333].map((c) => std(c, 0.7))

  const screenTex = (kind: number) => canvasTex(320, 200, (g, w, h) => {
    g.fillStyle = kind === 2 ? '#0d1117' : '#0e1a2e'; g.fillRect(0, 0, w, h)
    if (kind === 2) {
      g.fillStyle = '#161b22'; g.fillRect(0, 0, 46, h)
      const cols = ['#ff7b72', '#79c0ff', '#d2a8ff', '#a5d6ff', '#7ee787', '#ffa657']
      for (let y = 14; y < h - 6; y += 11) {
        let x = 58 + Math.floor(rand() * 4) * 12
        for (let k = 0; k < 1 + rand() * 4; k++) { const l = 12 + rand() * 50; g.fillStyle = rnd(cols); g.fillRect(x, y, l, 5); x += l + 6 }
      }
      return
    }
    g.fillStyle = '#16294a'; g.fillRect(0, 0, 52, h); g.fillStyle = '#1b3358'; g.fillRect(52, 0, w, 22)
    g.fillStyle = '#60a5fa'; g.fillRect(8, 30, 36, 6)
    for (let i = 0; i < 6; i++) { g.fillStyle = '#3a5a8a'; g.fillRect(8, 46 + i * 14, 30, 5) }
    if (kind === 0) {
      for (let i = 0; i < 9; i++) { const bh = 20 + rand() * 90; g.fillStyle = i % 3 ? '#4fa3ff' : '#60a5fa'; g.fillRect(70 + i * 26, h - 18 - bh, 16, bh) }
    } else {
      g.strokeStyle = '#6ee7b7'; g.lineWidth = 3; g.beginPath(); let y = 140
      for (let x = 66; x < w - 10; x += 22) { y = Math.max(40, Math.min(170, y + (rand() - 0.55) * 40)); g.lineTo(x, y) }
      g.stroke(); g.fillStyle = '#ffffff22'; g.fillRect(66, 32, 110, 40); g.fillRect(186, 32, 120, 40)
    }
  })
  const screenMats = [0, 1, 2].map((k) => { const t = screenTex(k); return own(new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 1.15, roughness: 0.15 })) })

  // ---- geometry helpers ----
  const V2 = THREE.Vector2
  const roundedRectShape = (w: number, d: number, r: number) => {
    const s = new THREE.Shape(); const x = -w / 2; const y = -d / 2
    s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + d - r)
    s.quadraticCurveTo(x + w, y + d, x + w - r, y + d); s.lineTo(x + r, y + d); s.quadraticCurveTo(x, y + d, x, y + d - r)
    s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y); return s
  }
  const polyVerts = (R: number, n: number, rot: number) => { const pts: THREE.Vector2[] = []; for (let i = 0; i < n; i++) { const a = rot + (i * Math.PI * 2) / n; pts.push(new V2(Math.cos(a) * R, Math.sin(a) * R)) } return pts }
  const roundedPolyShape = (R: number, n: number, r: number, rot = 0) => {
    const pts = polyVerts(R, n, rot); const s = new THREE.Shape()
    pts.forEach((v, i) => {
      const prev = pts[(i + n - 1) % n]; const next = pts[(i + 1) % n]
      const a = v.clone().add(prev.clone().sub(v).normalize().multiplyScalar(r))
      const b = v.clone().add(next.clone().sub(v).normalize().multiplyScalar(r))
      if (i === 0) s.moveTo(a.x, a.y); else s.lineTo(a.x, a.y)
      s.quadraticCurveTo(v.x, v.y, b.x, b.y)
    })
    s.closePath(); return s
  }
  const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[]) => {
    const m = new THREE.Mesh(own(geo), mat); m.castShadow = true; m.receiveShadow = true; return m
  }
  const slab = (shape: THREE.Shape, h: number, mat: THREE.Material, y: number, bevel = 0.05) => {
    const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 14 })
    geo.rotateX(-Math.PI / 2)
    const m = mesh(geo, mat); m.position.y = y; return m
  }
  const box = (w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0, r = 0) => {
    const m = mesh(r > 0 ? new RoundedBoxGeometry(w, h, d, 2, r) : new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); return m
  }
  const cyl = (rt: number, rb: number, h: number, mat: THREE.Material, x = 0, y = 0, z = 0, seg = 24) => {
    const m = mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat); m.position.set(x, y, z); return m
  }

  const platform = (shapeFn: (o: number) => THREE.Shape, h: number, glowMat: THREE.Material) => {
    const g = new THREE.Group()
    g.add(slab(shapeFn(0.22), 0.16, M.foot, 0.05))
    const body = slab(shapeFn(0), h, M.body, 0.26); g.add(body)
    const glow = slab(shapeFn(0.05), 0.045, glowMat, 0.26 + h - 0.16, 0.03); glow.castShadow = false; g.add(glow)
    const fl = slab(shapeFn(-0.14), 0.03, M.floor, 0.26 + h + 0.04, 0.04); g.add(fl)
    g.userData.top = 0.26 + h + 0.11; g.userData.pick = [body, fl]
    return g
  }

  // ---- props ----
  const desk = (monitors: number, screen: number, w = 1.5) => {
    const g = new THREE.Group()
    g.add(box(w, 0.05, 0.72, M.desk, 0, 0.75, 0, 0.02))
    for (const s of [-1, 1]) g.add(box(0.04, 0.72, 0.66, M.white, s * (w / 2 - 0.07), 0.37, 0))
    g.add(box(w - 0.16, 0.32, 0.025, M.white, 0, 0.5, -0.3))
    const xs = monitors === 1 ? [0] : [-0.34, 0.34]
    xs.forEach((x, i) => {
      const m = new THREE.Group(); m.position.set(x, 0.775, -0.16)
      if (monitors > 1) m.rotation.y = i ? -0.18 : 0.18
      m.add(box(0.2, 0.012, 0.13, M.black, 0, 0.006, 0)); m.add(box(0.04, 0.2, 0.03, M.black, 0, 0.1, -0.01)); m.add(box(0.64, 0.39, 0.03, M.black, 0, 0.36, 0, 0.01))
      const scr = new THREE.Mesh(own(new THREE.PlaneGeometry(0.6, 0.35)), screenMats[(screen + i) % 3]); scr.position.set(0, 0.36, 0.0155); m.add(scr)
      g.add(m)
    })
    g.add(box(0.44, 0.014, 0.13, M.offwhite, 0, 0.782, 0.18, 0.005)); g.add(box(0.06, 0.02, 0.1, M.offwhite, 0.34, 0.785, 0.2, 0.008))
    if (rand() < 0.6) g.add(cyl(0.035, 0.032, 0.09, rnd(M.pots), -w / 2 + 0.18, 0.82, 0.12, 14))
    return g
  }
  const chair = () => {
    const g = new THREE.Group()
    g.add(cyl(0.26, 0.28, 0.035, M.black, 0, 0.05, 0)); g.add(cyl(0.025, 0.025, 0.36, M.metal, 0, 0.25, 0, 10)); g.add(box(0.48, 0.08, 0.46, M.fabric, 0, 0.46, 0, 0.03))
    const back = box(0.46, 0.56, 0.07, M.fabric, 0, 0.8, 0.23, 0.03); back.rotation.x = -0.12; g.add(back)
    return g
  }
  const SK = [0xf1c7a5, 0xe0ac85, 0xc68a62, 0x9a6646, 0x7a4e33]
  const HAIR = [0x1c130e, 0x2a1c14, 0x3d2a1e, 0x101010, 0x5a3a22]
  const SHIRT = [0xf4f1ec, 0xbcd6f0, 0x2c3e5c, 0x8b8f96, 0x3a3a3e, 0x6d8fb3, 0xd9cfc2]
  const people: THREE.Group[] = []
  const person = () => {
    const g = new THREE.Group()
    const mS = std(rnd(SHIRT), 0.8); const mP = std(rnd([0x23262e, 0x3b3f48, 0x2e3a52, 0x4a4038]), 0.8); const mSk = std(rnd(SK), 0.55); const mH = std(rnd(HAIR), 0.6)
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rx = 0) => { const m = mesh(geo, mat); m.position.set(x, y, z); m.rotation.x = rx; g.add(m); return m }
    const capsule = (r: number, l: number) => new THREE.CapsuleGeometry(r, l, 6, 14)
    for (const s of [-1, 1]) {
      add(new RoundedBoxGeometry(0.15, 0.15, 0.44, 2, 0.05), mP, s * 0.1, 0.56, -0.16)
      add(new RoundedBoxGeometry(0.13, 0.44, 0.13, 2, 0.05), mP, s * 0.1, 0.31, -0.36)
      add(new RoundedBoxGeometry(0.13, 0.08, 0.22, 2, 0.03), M.black, s * 0.1, 0.05, -0.42)
      add(capsule(0.056, 0.22), mS, s * 0.235, 0.97, -0.07, 0.54)
      add(capsule(0.05, 0.2), mS, s * 0.215, 0.83, -0.28, 1.39)
      add(new THREE.SphereGeometry(0.048, 12, 10), mSk, s * 0.2, 0.8, -0.43)
    }
    const torso = add(capsule(0.18, 0.32), mS, 0, 0.93, 0.02, -0.1); torso.scale.set(1, 1, 0.78)
    add(new THREE.CylinderGeometry(0.05, 0.055, 0.08, 12), mSk, 0, 1.17, 0)
    const head = add(new THREE.SphereGeometry(0.125, 24, 18), mSk, 0, 1.3, -0.02)
    const hair = add(new THREE.SphereGeometry(0.134, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.56), mH, 0, 1.31, 0.005, 0.42)
    if (rand() < 0.4) { const lh = add(capsule(0.11, 0.2), mH, 0, 1.17, 0.07, -0.15); lh.scale.set(1.15, 1, 0.7) }
    g.userData = { torso, head, hair, phase: rand() * 10 }
    people.push(g)
    return g
  }
  const station = (monitors: number, screen: number, seated: boolean) => {
    const g = new THREE.Group()
    const d = desk(monitors, screen); d.position.z = -0.74; g.add(d)
    const c = chair(); c.position.z = seated ? 0 : 0.05; c.rotation.y = seated ? 0 : (rand() - 0.5) * 0.8; g.add(c)
    if (seated) g.add(person())
    return g
  }
  const leafGeo = (kind: number) => {
    const parts: THREE.BufferGeometry[] = []
    const n = kind === 0 ? 16 : kind === 1 ? 11 : 22
    for (let i = 0; i < n; i++) {
      const l = new THREE.SphereGeometry(1, 9, 6)
      if (kind === 2) { l.scale(0.045, 0.01, 0.48); l.translate(0, 0, 0.48); l.rotateX(-1.25 - rand() * 0.2) }
      else { const L = kind === 0 ? 0.34 : 0.42; l.scale(kind === 0 ? 0.1 : 0.14, 0.012, L); l.translate(0, 0, L); l.rotateX(-(0.35 + rand() * 0.75)) }
      l.rotateY(i * 2.399 + rand() * 0.3)
      l.translate(0, (kind === 2 ? 0.05 : 0.15) + rand() * (kind === 2 ? 0.1 : 0.55), 0)
      parts.push(l)
    }
    const merged = own(mergeGeometries(parts)); parts.forEach((x) => x.dispose()); return merged
  }
  const LEAVES = [leafGeo(0), leafGeo(1), leafGeo(2)]
  const plant = (s: number, kind: number) => {
    const g = new THREE.Group()
    g.add(cyl(0.21, 0.16, 0.38, rnd(M.pots), 0, 0.19, 0)); g.add(cyl(0.19, 0.19, 0.02, M.soil, 0, 0.37, 0))
    const leaves = new THREE.Mesh(LEAVES[kind], rnd(M.leaves)); leaves.position.y = 0.32; leaves.castShadow = true; leaves.receiveShadow = true; leaves.scale.setScalar(1.25); g.add(leaves)
    g.scale.setScalar(s); g.rotation.y = rand() * 6.28
    return g
  }
  const backWall = (len: number, h = 1.75) => {
    const g = new THREE.Group()
    g.add(box(len, h, 0.1, M.wall, 0, h / 2, 0))
    const sw = len * 0.42
    for (let x = -len / 2 + 0.08; x < -len / 2 + sw; x += 0.13) g.add(box(0.06, h - 0.1, 0.05, M.desk, x, h / 2, 0.07))
    const sx = len * 0.18; const shw = len * 0.5
    for (const y of [0.55, 1.0, 1.42]) {
      g.add(box(shw, 0.035, 0.28, M.white, sx, y, 0.17))
      let x = sx - shw / 2 + 0.06
      while (x < sx + shw / 2 - 0.1) {
        const bw = 0.03 + rand() * 0.05; const bh = 0.18 + rand() * 0.14
        if (rand() < 0.8) g.add(box(bw, bh, 0.2, rnd(books), x + bw / 2, y + 0.018 + bh / 2, 0.17))
        x += bw + 0.008
      }
    }
    const top = box(len, 0.035, 0.12, M.glow, 0, h, 0); top.castShadow = false; g.add(top)
    return g
  }
  const glassWall = (len: number, h = 1.55) => {
    const g = new THREE.Group()
    const pane = new THREE.Mesh(own(new THREE.BoxGeometry(len, h, 0.03)), M.glass); pane.position.y = h / 2; pane.renderOrder = 2; g.add(pane)
    for (const x of [-len / 2, len / 2]) g.add(box(0.05, h, 0.05, M.black, x, h / 2, 0))
    g.add(box(len, 0.04, 0.05, M.black, 0, 0.02, 0))
    const top = box(len, 0.03, 0.06, M.glow, 0, h, 0); top.castShadow = false; g.add(top)
    return g
  }

  // ---- pods (one per department) ----
  type Pod = { group: THREE.Group; glowMat: THREE.MeshStandardMaterial; el: HTMLElement | null; hover: number; center: THREE.Vector3 }
  const pods: Pod[] = []
  const pickables: THREE.Object3D[] = []
  let hovered: Pod | null = null
  const STATION_LAYOUTS = [
    [{ x: -1.05, z: -0.62, m: 2 }, { x: 1.2, z: -0.62, m: 2 }, { x: -0.9, z: 1.6, m: 1 }],
    [{ x: -0.95, z: -0.62, m: 2 }, { x: 1.2, z: -0.62, m: 1 }, { x: 0.2, z: 1.55, m: 1 }],
  ]
  const shown = p.pods.slice(0, POD_SPOTS.length)
  shown.forEach((d, i) => {
    const [x, z] = POD_SPOTS[i]
    const w = 5.4; const dd = 4.4
    const g = new THREE.Group(); g.position.set(x, 0, z); scene.add(g)
    const glowMat = M.glow.clone(); own(glowMat)
    const plat = platform((o) => roundedRectShape(w + 2 * o, dd + 2 * o, 0.5 + o), 0.55, glowMat); g.add(plat)
    const inner = new THREE.Group(); inner.position.y = plat.userData.top; g.add(inner)
    const bw = backWall(w - 0.7); bw.position.set(0.1, 0, -dd / 2 + 0.32); inner.add(bw)
    const sw = glassWall(dd - 1.0); sw.rotation.y = Math.PI / 2; sw.position.set(-w / 2 + 0.32, 0, 0.15); inner.add(sw)
    // desks: one per employee up to three; a person sits at a desk for each employee with activity data
    const desks = Math.min(3, Math.max(1, d.employees))
    const seated = Math.min(desks, d.withActivity)
    STATION_LAYOUTS[i % 2].slice(0, desks).forEach((s, k) => {
      const st = station(s.m, (i + k) % 3, k < seated); st.position.set(s.x, 0, s.z); inner.add(st)
    })
    ;[[2.15, 1.5, 1.5, 0], [-2.0, -1.55, 1.15, 2], [2.2, -1.4, 1.1, 1]].forEach(([px, pz, s, k]) => { const pl = plant(s, k); pl.position.set(px, 0, pz); inner.add(pl) })
    const lamp = new THREE.PointLight(0xfff2e0, 4, 6, 1.8); lamp.position.set(0.3, 2.6, 0.4); inner.add(lamp)

    const el = document.createElement('div'); el.className = 'ops-tag'
    const pct = d.note ?? (d.activePct === null ? 'no data' : `${Math.round(d.activePct)}%`)
    el.innerHTML = `<svg class="i" viewBox="0 0 24 24">${ICONS[iconFor(d.name)]}</svg><div><b>${esc(d.name)}</b><span>${d.employees} Employee${d.employees === 1 ? '' : 's'} <em>•</em> <em>${esc(pct)}</em></span></div>`
    el.title = d.noteTitle ?? (d.activePct === null ? 'No activity data in this period' : 'Active share: active ÷ (active + idle) time')
    const lab = new CSS2DObject(el); lab.position.set(-0.4, 3.0, -dd / 2 + 0.2); inner.add(lab)
    const pod: Pod = { group: g, glowMat, el, hover: 0, center: new THREE.Vector3(x, 0, z) }
    ;(plat.userData.pick as THREE.Object3D[]).forEach((m) => { m.userData.pod = pod; pickables.push(m) })
    el.style.pointerEvents = 'auto'; el.style.cursor = 'pointer'
    el.addEventListener('mouseenter', () => { hovered = pod }); el.addEventListener('mouseleave', () => { hovered = null })
    el.addEventListener('click', () => focusPod(pod))
    pods.push(pod)
  })

  // ---- central hub ----
  const HUB_R = 6.7
  const hub = new THREE.Group(); scene.add(hub)
  const hubGlow = own(M.glow.clone())
  const hubPlat = platform((o) => roundedPolyShape(HUB_R + o, 6, 1.1, Math.PI / 6), 0.8, hubGlow); hub.add(hubPlat)
  const hubIn = new THREE.Group(); hubIn.position.y = hubPlat.userData.top; hub.add(hubIn)
  {
    const v = polyVerts(HUB_R * 0.9, 6, Math.PI / 6).map((q) => new THREE.Vector3(q.x, 0, -q.y))
    for (let i = 0; i < 6; i++) {
      const a = v[i]; const b = v[(i + 1) % 6]; const mid = a.clone().add(b).multiplyScalar(0.5)
      if (mid.z > 2.5) continue
      const wall = glassWall(a.distanceTo(b) - 0.9, 1.7); wall.position.copy(mid); wall.rotation.y = Math.atan2(-(b.z - a.z), b.x - a.x); hubIn.add(wall)
    }
  }
  hubIn.add(box(3.4, 1.9, 1.4, M.body, 0, 0.95, -0.9, 0.12)); hubIn.add(box(3.5, 0.04, 1.5, M.body, 0, 1.92, -0.9))
  const font = getComputedStyle(host).fontFamily || 'system-ui, sans-serif'
  const signTex = canvasTex(1024, 320, (g, w, h) => {
    g.fillStyle = '#0e1628'; g.fillRect(0, 0, w, h)
    const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, 'rgba(96, 165, 250,.12)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h)
    g.fillStyle = '#ffffff'; g.font = `800 128px ${font}`; g.fillText('Trackora', 70, 170)
    g.fillStyle = '#dbe4f3'; g.font = `500 54px ${font}`; g.fillText('Workforce Intelligence', 74, 250)
    g.lineWidth = 22; g.strokeStyle = '#22324f'; g.beginPath(); g.arc(880, 160, 70, 0, Math.PI * 2); g.stroke()
    g.strokeStyle = '#2563eb'; g.beginPath(); g.arc(880, 160, 70, -Math.PI / 2, Math.PI * 1.1); g.stroke()
    g.fillStyle = '#93c5fd'; g.beginPath(); g.arc(880, 160, 26, 0, Math.PI * 2); g.fill()
  })
  const sign = new THREE.Mesh(own(new THREE.PlaneGeometry(3.1, 0.97)), own(new THREE.MeshStandardMaterial({ map: signTex, emissive: 0xffffff, emissiveMap: signTex, emissiveIntensity: 0.32, roughness: 0.25, metalness: 0.2 })))
  sign.position.set(0, 1.05, -0.19); sign.rotation.x = -0.04; hubIn.add(sign)
  const tCube = new THREE.Group(); tCube.position.set(0, 3.25, -0.9); hubIn.add(tCube)
  const orange = own(new THREE.MeshPhysicalMaterial({ color: 0x2563eb, emissive: 0x1d4ed8, emissiveIntensity: 0.7, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.15 }))
  tCube.add(box(1.35, 1.35, 1.35, orange, 0, 0, 0, 0.24))
  const tW = own(new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.35, roughness: 0.3 }))
  for (const rot of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const f = new THREE.Group(); f.rotation.y = rot
    f.add(box(0.82, 0.22, 0.06, tW, 0, 0.27, 0.68, 0.04)); f.add(box(0.24, 0.72, 0.06, tW, 0, -0.1, 0.68, 0.04)); tCube.add(f)
  }
  const tLight = new THREE.PointLight(0x3b82f6, 14, 9, 1.8); tCube.add(tLight)
  const halo = new THREE.Mesh(own(new THREE.CircleGeometry(1.6, 48)), own(new THREE.MeshBasicMaterial({ color: 0x3b82f6, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false })))
  halo.rotation.x = -Math.PI / 2; halo.position.set(0, 1.97, -0.9); hubIn.add(halo)
  ;[{ x: -3.7, z: -0.5, m: 2 }, { x: -3.9, z: 2.4, m: 1 }, { x: 3.7, z: -0.5, m: 2 }, { x: 3.9, z: 2.4, m: 1 }, { x: -1.3, z: 4.4, m: 2 }, { x: 1.3, z: 4.4, m: 1 }]
    .forEach((s, i) => { const st = station(s.m, i % 3, i < Math.min(6, p.workingNow)); st.position.set(s.x, 0, s.z); hubIn.add(st) })
  hubIn.add(cyl(0.75, 0.75, 0.05, M.desk, 0, 0.74, -3.6, 40)); hubIn.add(cyl(0.06, 0.25, 0.72, M.black, 0, 0.36, -3.6, 16))
  for (let i = 0; i < 4; i++) { const c = chair(); const a = (i * Math.PI) / 2 + 0.4; c.position.set(Math.sin(a) * 1.05, 0, -3.6 + Math.cos(a) * 1.05); c.rotation.y = a; hubIn.add(c) }
  ;[[-4.3, -2.3, 1.6, 0], [4.3, -2.3, 1.6, 1], [-2.5, -4.0, 1.3, 2], [2.5, -4.0, 1.4, 0], [-3.3, 3.6, 1.1, 1], [3.3, 3.6, 1.1, 0]]
    .forEach(([x, z, s, k]) => { const pl = plant(s, k); pl.position.set(x, 0, z); hubIn.add(pl) })
  const hubLight = new THREE.PointLight(0xfff2e0, 5, 10, 1.8); hubLight.position.set(0, 3.5, 2.2); hubIn.add(hubLight)
  const hubPod: Pod = { group: hub, glowMat: hubGlow, el: null, hover: 0, center: new THREE.Vector3(0, 0, 0) }
  ;(hubPlat.userData.pick as THREE.Object3D[]).forEach((m) => { m.userData.pod = hubPod; pickables.push(m) })

  // ---- ground ----
  const groundAlpha = canvasTex(512, 512, (g, w, h) => { const r = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2); r.addColorStop(0, '#fff'); r.addColorStop(0.55, '#fff'); r.addColorStop(1, '#000'); g.fillStyle = r; g.fillRect(0, 0, w, h) }, false)
  const ground = new THREE.Mesh(own(new THREE.PlaneGeometry(120, 120)), std(0x1c2840, 0.6, 0.15, { alphaMap: groundAlpha, transparent: true }))
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground)

  // ---- glowing paths with pulses, hub -> each department ----
  const pulses: { s: THREE.Mesh; c: THREE.CatmullRomCurve3; t: number; sp: number }[] = []
  const haloMat = own(new THREE.MeshBasicMaterial({ color: 0x3b82f6, transparent: true, opacity: 0.07, blending: THREE.AdditiveBlending, depthWrite: false }))
  const pulseMat = own(new THREE.MeshBasicMaterial({ color: new THREE.Color(0x9cc8ff).multiplyScalar(4), toneMapped: false }))
  const pulseGeo = own(new THREE.SphereGeometry(0.11, 12, 10))
  pods.forEach((pd, i) => {
    const dir = pd.center.clone().setY(0).normalize(); const perp = new THREE.Vector3(-dir.z, 0, dir.x)
    const start = dir.clone().multiplyScalar(HUB_R + 0.15).setY(0.07); const end = pd.center.clone().sub(dir.clone().multiplyScalar(2.75)).setY(0.07)
    const sgn = i % 2 ? 1 : -1
    const c = new THREE.CatmullRomCurve3([start, start.clone().lerp(end, 0.33).add(perp.clone().multiplyScalar(0.9 * sgn)), start.clone().lerp(end, 0.66).add(perp.clone().multiplyScalar(-0.9 * sgn)), end])
    scene.add(new THREE.Mesh(own(new THREE.TubeGeometry(c, 90, 0.06, 8)), M.glow))
    scene.add(new THREE.Mesh(own(new THREE.TubeGeometry(c, 90, 0.26, 10)), haloMat))
    for (let k = 0; k < 2; k++) { const s = new THREE.Mesh(pulseGeo, pulseMat); scene.add(s); pulses.push({ s, c, t: k * 0.5 + rand() * 0.2, sp: 0.16 + rand() * 0.06 }) }
  })

  // ---- holographic chart: the real daily active time ----
  let holo: THREE.Mesh | null = null
  if (p.daily.length > 0) {
    const vals = p.daily.slice(-12)
    const max = Math.max(1, ...vals)
    const holoTex = canvasTex(640, 400, (g, w, h) => {
      const bg = g.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, 'rgba(96, 165, 250,.22)'); bg.addColorStop(1, 'rgba(37, 99, 235,.08)')
      g.fillStyle = bg; g.fillRect(0, 0, w, h)
      g.strokeStyle = 'rgba(120, 175, 255,.9)'; g.lineWidth = 4; g.strokeRect(2, 2, w - 4, h - 4)
      g.fillStyle = 'rgba(214, 230, 255,.95)'; g.font = `700 30px ${font}`; g.fillText(p.dailyTitle ?? 'Active time per day', 28, 52)
      const bw = (w - 80) / vals.length
      vals.forEach((v, i) => {
        const bh = (v / max) * 260; const x = 40 + i * bw
        const gr = g.createLinearGradient(0, h - 30 - bh, 0, h - 30); gr.addColorStop(0, 'rgba(150, 195, 255,.95)'); gr.addColorStop(1, 'rgba(37, 99, 235,.35)')
        g.fillStyle = gr; g.fillRect(x + bw * 0.2, h - 30 - bh, bw * 0.6, bh)
      })
    })
    holo = new THREE.Mesh(own(new THREE.PlaneGeometry(5.4, 3.4)), own(new THREE.MeshBasicMaterial({ map: holoTex, transparent: true, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending })))
    holo.position.set(7.4, 5.6, -13.2); holo.rotation.set(-0.15, -0.42, 0.05); scene.add(holo)
  }

  // ---- post ----
  const rt = own(new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4 }))
  const composer = new EffectComposer(renderer, rt)
  composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(W, H)
  composer.addPass(new RenderPass(scene, camera))
  const bloom = new UnrealBloomPass(new THREE.Vector2(W, H), 0.5, 0.45, 1.25)
  composer.addPass(bloom)
  composer.addPass(new OutputPass())

  // ---- interaction ----
  let lastInteract = performance.now()
  let focus: Pod | null = null
  let tween: { t0: number; dur: number; fromT: THREE.Vector3; toT: THREE.Vector3; fromP: THREE.Vector3; toP: THREE.Vector3 } | null = null
  const ray = new THREE.Raycaster(); const mouse = new THREE.Vector2()
  const onMove = (e: PointerEvent) => {
    const r = renderer.domElement.getBoundingClientRect()
    mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
    ray.setFromCamera(mouse, camera)
    const hit = ray.intersectObjects(pickables, false)[0]
    hovered = hit ? (hit.object.userData.pod as Pod) : null
    renderer.domElement.style.cursor = hovered ? 'pointer' : 'grab'
  }
  let downAt: [number, number] | null = null
  const onDown = (e: PointerEvent) => { downAt = [e.clientX, e.clientY] }
  const onUp = (e: PointerEvent) => {
    if (!downAt) return
    const moved = Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]); downAt = null
    if (moved < 5 && hovered) focusPod(hovered)
  }
  const flyTo = (target: THREE.Vector3, pos: THREE.Vector3) => { tween = { t0: performance.now(), dur: 1400, fromT: controls.target.clone(), toT: target, fromP: camera.position.clone(), toP: pos }; lastInteract = performance.now() }
  function focusPod(pd: Pod) {
    focus = pd; p.onFocus?.(true); const t = pd.center.clone().setY(1)
    flyTo(t, t.clone().add(pd === hubPod ? new THREE.Vector3(0, 24, 29) : new THREE.Vector3(0, 11, 14)))
  }
  const resetView = () => { focus = null; p.onFocus?.(false); flyTo(HOME_TARGET.clone(), homeCam()) }
  const onStart = () => { lastInteract = performance.now(); tween = null }
  renderer.domElement.addEventListener('pointermove', onMove)
  renderer.domElement.addEventListener('pointerdown', onDown)
  renderer.domElement.addEventListener('pointerup', onUp)
  renderer.domElement.addEventListener('dblclick', resetView)
  controls.addEventListener('start', onStart)

  const resize = () => {
    W = host.clientWidth; H = host.clientHeight
    if (W < 10 || H < 10) return
    camera.aspect = W / H; camera.updateProjectionMatrix()
    renderer.setSize(W, H); composer.setSize(W, H); labelRenderer.setSize(W, H)
    if (!focus && !tween) camera.position.copy(homeCam())
  }
  const ro = new ResizeObserver(resize)
  ro.observe(host)

  // ---- loop ----
  let first = true
  let lastT = performance.now()
  const t0 = lastT
  const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2)
  renderer.setAnimationLoop(() => {
    const nowT = performance.now(); const dt = Math.min((nowT - lastT) / 1000, 0.05); lastT = nowT; const t = (nowT - t0) / 1000
    const still = stillRef.current
    if (tween) {
      const k = Math.min(1, (performance.now() - tween.t0) / tween.dur); const e = ease(k)
      controls.target.lerpVectors(tween.fromT, tween.toT, e); camera.position.lerpVectors(tween.fromP, tween.toP, e)
      if (k >= 1) tween = null
    }
    const idle = !still && !tween && !focus && performance.now() - lastInteract > 3500
    controls.autoRotate = idle; controls.autoRotateSpeed = 0.5 * Math.sin(t * 0.12)
    controls.update()
    if (!still) {
      tCube.position.y = 3.25 + Math.sin(t * 1.4) * 0.12; tCube.rotation.y = t * 0.35
      tLight.intensity = 13 + Math.sin(t * 2.2) * 3; (halo.material as THREE.MeshBasicMaterial).opacity = 0.1 + Math.sin(t * 1.4) * 0.03
      people.forEach((pp) => {
        const ud = pp.userData as { torso: THREE.Mesh; head: THREE.Mesh; hair: THREE.Mesh; phase: number }
        ud.torso.rotation.x = -0.1 + Math.sin(t * 1.3 + ud.phase) * 0.025
        ud.head.rotation.y = Math.sin(t * 0.5 + ud.phase) * 0.25; ud.hair.rotation.y = ud.head.rotation.y
      })
      pulses.forEach((pu) => { pu.t = (pu.t + dt * pu.sp) % 1; pu.s.position.copy(pu.c.getPointAt(pu.t)); pu.s.scale.setScalar(0.8 + Math.sin(pu.t * Math.PI) * 0.6) })
      if (holo) holo.position.y = 5.6 + Math.sin(t * 0.9) * 0.12
    }
    ;[...pods, hubPod].forEach((pd) => {
      pd.hover += ((hovered === pd || focus === pd ? 1 : 0) - pd.hover) * Math.min(1, dt * 8)
      pd.group.position.y = pd === hubPod ? pd.hover * 0.08 : pd.hover * 0.22
      pd.glowMat.emissiveIntensity = 4 + pd.hover * 5 + (still ? 0 : Math.sin(t * 2 + pd.center.x) * 0.4)
      pd.el?.classList.toggle('hot', pd.hover > 0.5)
    })
    composer.render(); labelRenderer.render(scene, camera)
    if (first) { first = false; p.onReady?.() }
  })

  return {
    resetView,
    dispose() {
      renderer.setAnimationLoop(null)
      ro.disconnect()
      renderer.domElement.removeEventListener('pointermove', onMove)
      renderer.domElement.removeEventListener('pointerdown', onDown)
      renderer.domElement.removeEventListener('pointerup', onUp)
      renderer.domElement.removeEventListener('dblclick', resetView)
      renderer.domElement.removeEventListener('wheel', onWheel, { capture: true })
      controls.removeEventListener('start', onStart)
      controls.dispose()
      scene.traverse((o) => { if (o instanceof CSS2DObject) o.element.remove() })
      for (const d of disposables) d.dispose()
      composer.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    },
  }
}

export default function OpsScene(p: Props & { onReset?: (reset: () => void) => void }) {
  const host = useRef<HTMLDivElement>(null)
  const labels = useRef<HTMLDivElement>(null)
  const api = useRef<{ resetView(): void; dispose(): void } | null>(null)
  const stillRef = useRef(p.still)
  const fail = useRef(p.onFail)
  useEffect(() => { stillRef.current = p.still; fail.current = p.onFail })

  const cb = useRef({ onFocus: p.onFocus, onReady: p.onReady, onReset: p.onReset })
  useEffect(() => { cb.current = { onFocus: p.onFocus, onReady: p.onReady, onReset: p.onReset } })
  const key = JSON.stringify([p.pods, p.daily, p.workingNow, p.dailyTitle ?? null])
  useEffect(() => {
    if (!host.current || !labels.current) return
    const [pods, daily, workingNow, dailyTitle] = JSON.parse(key) as [PodData[], number[], number, string | null]
    try {
      api.current = build(host.current, labels.current, {
        pods, daily, workingNow, dailyTitle: dailyTitle ?? undefined, still: stillRef.current, onFail: () => fail.current(),
        onFocus: (f) => cb.current.onFocus?.(f), onReady: () => cb.current.onReady?.(),
      }, stillRef)
    } catch {
      fail.current()
      return
    }
    cb.current.onReset?.(() => api.current?.resetView())
    return () => { api.current?.dispose(); api.current = null }
  }, [key])

  return (
    <div className="absolute inset-0">
      <div ref={host} className="absolute inset-0" />
      <div ref={labels} className="pointer-events-none absolute inset-0" />
    </div>
  )
}
