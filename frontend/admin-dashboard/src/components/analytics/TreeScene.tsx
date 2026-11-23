import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { FRUIT_SPOTS, type TreeFruit, type TreePerson } from '@/components/analytics/treeShared'

/**
 * WebGL application tree: one fruit per application the employee used in the selected range, sized by time.
 * Names, times, the person and their live state come from the API; the tree, light and motion are decoration.
 */

interface Props {
  fruits: TreeFruit[]
  person: TreePerson
  /** Pixels on the right covered by the side panels; the tree is centred in the rest. */
  inset: number
  still: boolean
  onFail: () => void
  onHover?: (name: string | null) => void
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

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

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
const TARGET = V(0, 6.3, 0)

/** A tube whose radius narrows from r0 to r1 along the curve. */
function taperTube(curve: THREE.Curve<THREE.Vector3>, r0: number, r1: number, segs = 48, radial = 10) {
  const frames = curve.computeFrenetFrames(segs, false)
  const pos: number[] = []; const nor: number[] = []; const uv: number[] = []; const idx: number[] = []
  const P = new THREE.Vector3(); const n = new THREE.Vector3()
  for (let i = 0; i <= segs; i++) {
    const u = i / segs
    curve.getPointAt(u, P)
    const r = r0 + (r1 - r0) * Math.pow(u, 0.8)
    for (let j = 0; j <= radial; j++) {
      const v = (j / radial) * Math.PI * 2
      n.copy(frames.normals[i]).multiplyScalar(Math.cos(v)).addScaledVector(frames.binormals[i], Math.sin(v)).normalize()
      pos.push(P.x + n.x * r, P.y + n.y * r, P.z + n.z * r); nor.push(n.x, n.y, n.z); uv.push(u, j / radial)
    }
  }
  for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) {
    const a = i * (radial + 1) + j; const b = a + radial + 1
    idx.push(a, b, a + 1, b, b + 1, a + 1)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  return g
}

function build(host: HTMLDivElement, labels: HTMLDivElement, p: Props, live: { still: boolean; inset: number }) {
  const rand = seeded(11)
  let W = host.clientWidth
  let H = host.clientHeight

  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75))
  renderer.setSize(W, H)
  renderer.toneMapping = THREE.NeutralToneMapping
  renderer.toneMappingExposure = 1.0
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
  scene.environment = own(pmrem.fromScene(new RoomEnvironment(), 0.04)).texture
  scene.environmentIntensity = 0.6

  const canvasTex = (w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, srgb = true) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h
    draw(c.getContext('2d')!, w, h)
    const t = own(new THREE.CanvasTexture(c)); if (srgb) t.colorSpace = THREE.SRGBColorSpace
    return t
  }
  scene.background = canvasTex(512, 1024, (g, w, h) => {
    const l = g.createLinearGradient(0, 0, 0, h)
    l.addColorStop(0, '#eef0fb'); l.addColorStop(0.55, '#e2e5f4'); l.addColorStop(1, '#d6dbee')
    g.fillStyle = l; g.fillRect(0, 0, w, h)
    const r = g.createRadialGradient(w * 0.5, h * 0.42, 0, w * 0.5, h * 0.42, w * 0.7)
    r.addColorStop(0, 'rgba(255,255,255,.75)'); r.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = r; g.fillRect(0, 0, w, h)
  })

  const std = (color: number, roughness: number, metalness = 0, extra: THREE.MeshStandardMaterialParameters = {}) =>
    own(new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra }))
  const glowMat = (hex: number, k: number) => own(new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k), toneMapped: false }))

  // ---- camera ----
  const camera = new THREE.PerspectiveCamera(30, W / H, 0.5, 300)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true; controls.dampingFactor = 0.06
  controls.enablePan = false
  controls.minPolarAngle = 1.05; controls.maxPolarAngle = 1.62
  controls.minAzimuthAngle = -0.7; controls.maxAzimuthAngle = 0.7
  controls.minDistance = 14; controls.maxDistance = 60
  const onWheel = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) e.stopImmediatePropagation() }
  renderer.domElement.addEventListener('wheel', onWheel, { capture: true })
  const homeDistance = () => {
    const usable = Math.max(0.45, (W - live.inset) / W)
    const t = Math.tan(THREE.MathUtils.degToRad(15))
    return Math.max(31, 10.6 / (t * (W / H) * usable))
  }
  const homeCam = () => V(0, 0.13, 1).normalize().multiplyScalar(homeDistance()).add(TARGET)
  const applyOffset = () => {
    if (live.inset > 0) camera.setViewOffset(W, H, live.inset / 2, 0, W, H); else camera.clearViewOffset()
    camera.updateProjectionMatrix()
  }
  camera.position.copy(homeCam()); controls.target.copy(TARGET); applyOffset()

  // ---- light ----
  scene.add(new THREE.HemisphereLight(0xf6f7ff, 0xc5cae2, 0.9))
  const sun = new THREE.DirectionalLight(0xfff3e4, 2.1)
  sun.position.set(9, 24, 16); sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, { left: -13, right: 13, top: 15, bottom: -6, near: 4, far: 70 })
  sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.04
  scene.add(sun)
  const rim = new THREE.DirectionalLight(0x9cc0ff, 1.1); rim.position.set(-12, 9, -14); scene.add(rim)
  const warm = new THREE.PointLight(0xffc27a, 14, 16, 1.8); warm.position.set(0, 7.5, 4.5); scene.add(warm)

  // ---- floor, rings and platform ----
  const floorAlpha = canvasTex(256, 256, (g, w, h) => {
    const r = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2)
    r.addColorStop(0, '#fff'); r.addColorStop(0.5, '#fff'); r.addColorStop(1, '#000'); g.fillStyle = r; g.fillRect(0, 0, w, h)
  }, false)
  const floor = new THREE.Mesh(own(new THREE.CircleGeometry(42, 64)), std(0xe4e7f4, 0.32, 0.15, { alphaMap: floorAlpha, transparent: true }))
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor)
  const floorRings = [[9.2, 0x8fb6ff], [11.4, 0xf2b9ff], [13.8, 0x9fc4ff]].map(([r, c]) => {
    const m = new THREE.Mesh(own(new THREE.TorusGeometry(r, 0.035, 6, 160)), own(new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(1.6), transparent: true, opacity: 0.5, toneMapped: false })))
    m.rotation.x = Math.PI / 2; m.position.y = 0.02; scene.add(m); return m
  })

  const pearl = own(new THREE.MeshPhysicalMaterial({ color: 0xc3cadc, metalness: 0.35, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.12, iridescence: 0.35, iridescenceIOR: 1.25 }))
  const tier1 = new THREE.Mesh(own(new THREE.CylinderGeometry(7.5, 7.7, 0.5, 96)), pearl); tier1.position.y = 0.25
  const tier2 = new THREE.Mesh(own(new THREE.CylinderGeometry(6.3, 6.5, 0.38, 96)), pearl); tier2.position.y = 0.69
  ;[tier1, tier2].forEach((m) => { m.castShadow = true; m.receiveShadow = true; scene.add(m) })
  const rimGlow = new THREE.Mesh(own(new THREE.TorusGeometry(6.33, 0.04, 6, 160)), glowMat(0xffcf95, 2.6)); rimGlow.rotation.x = Math.PI / 2; rimGlow.position.y = 0.885; scene.add(rimGlow)
  const rimGlow2 = new THREE.Mesh(own(new THREE.TorusGeometry(7.52, 0.03, 6, 160)), glowMat(0xffd7aa, 2.2)); rimGlow2.rotation.x = Math.PI / 2; rimGlow2.position.y = 0.505; scene.add(rimGlow2)
  const dashMat = glowMat(0x5aa2ff, 3.2)
  const dashGeo = own(new THREE.TorusGeometry(7.71, 0.06, 6, 24, 0.34))
  for (let i = 0; i < 12; i++) {
    const d = new THREE.Mesh(dashGeo, dashMat); d.rotation.x = Math.PI / 2; d.rotation.z = (i / 12) * Math.PI * 2; d.position.y = 0.24; scene.add(d)
  }
  const mound = new THREE.Mesh(own(new THREE.SphereGeometry(3.6, 48, 24)), std(0x4a6a2e, 0.95)); mound.scale.set(1, 0.2, 1); mound.position.y = 0.86; mound.receiveShadow = true; scene.add(mound)

  // grass blades on the mound
  {
    const blade = own(new THREE.PlaneGeometry(0.07, 0.6, 1, 3)); blade.translate(0, 0.3, 0)
    const bp = blade.attributes.position as THREE.BufferAttribute
    for (let i = 0; i < bp.count; i++) { const y = bp.getY(i); bp.setZ(i, y * y * 0.35); if (y > 0.55) bp.setX(i, 0) }
    blade.computeVertexNormals()
    const N = 900
    const grass = new THREE.InstancedMesh(blade, std(0xffffff, 0.8, 0, { side: THREE.DoubleSide }), N)
    const m = new THREE.Matrix4(); const q = new THREE.Quaternion(); const c = new THREE.Color()
    const greens = [0x5c8f2f, 0x6faa36, 0x86bf45, 0x4b7a28]
    for (let i = 0; i < N; i++) {
      const a = rand() * Math.PI * 2; const r = 0.7 + Math.sqrt(rand()) * 3.0
      const x = Math.cos(a) * r; const z = Math.sin(a) * r
      const y = 0.86 + 0.72 * Math.sqrt(Math.max(0, 1 - (r / 3.6) ** 2)) - 0.04
      q.setFromEuler(new THREE.Euler((rand() - 0.5) * 0.5, rand() * Math.PI * 2, (rand() - 0.5) * 0.5))
      const s = 0.6 + rand() * 0.9
      m.compose(V(x, y, z), q, V(s, s * (0.7 + rand() * 0.8), s)); grass.setMatrixAt(i, m)
      grass.setColorAt(i, c.setHex(greens[Math.floor(rand() * greens.length)]))
    }
    grass.castShadow = false; grass.receiveShadow = true; scene.add(grass)
  }

  // ---- trunk and branches ----
  const bark = own(new THREE.MeshPhysicalMaterial({
    color: 0xe7eaf4, metalness: 0.4, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.1,
    iridescence: 0.7, iridescenceIOR: 1.3, iridescenceThicknessMinimum: 180, iridescenceThicknessMaximum: 620,
  }))
  const glowWarm = glowMat(0xffb36e, 2.4)
  const glowCool = glowMat(0x8db8ff, 2.4)
  const trunk = new THREE.Group(); scene.add(trunk)
  const branchCurves: { c: THREE.CatmullRomCurve3; r0: number; r1: number }[] = []
  const addLimb = (pts: THREE.Vector3[], r0: number, r1: number, glow: THREE.Material | null, segs = 56) => {
    const c = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.5)
    const mesh = new THREE.Mesh(own(taperTube(c, r0, r1, segs, 12)), bark); mesh.castShadow = true; mesh.receiveShadow = true; trunk.add(mesh)
    if (glow) {
      // a thin glowing filament running along the outside of the limb
      const frames = c.computeFrenetFrames(40, false); const fp: THREE.Vector3[] = []
      for (let i = 0; i <= 40; i++) {
        const u = i / 40; const r = r0 + (r1 - r0) * Math.pow(u, 0.8)
        fp.push(c.getPointAt(u).addScaledVector(frames.binormals[i], r * 0.93))
      }
      const fc = new THREE.CatmullRomCurve3(fp)
      trunk.add(new THREE.Mesh(own(new THREE.TubeGeometry(fc, 60, Math.max(0.018, r0 * 0.09), 5)), glow))
    }
    branchCurves.push({ c, r0, r1 })
    return c
  }

  // four strands braided into the trunk, each opening into two main limbs
  const ends: [THREE.Vector3, THREE.Vector3][] = [
    [V(-6.9, 6.7, 1.2), V(-6.7, 9.9, 0.2)],
    [V(-4.1, 10.9, -0.8), V(-1.7, 11.9, 0.6)],
    [V(1.8, 12.0, 0.4), V(4.2, 10.9, -0.9)],
    [V(6.9, 6.7, 1.2), V(6.8, 9.9, 0.1)],
  ]
  const strandTops: THREE.Vector3[] = []
  for (let s = 0; s < 4; s++) {
    const pts: THREE.Vector3[] = []
    const a0 = (s / 4) * Math.PI * 2 + 0.6
    for (let k = 0; k <= 8; k++) {
      const y = 0.7 + k * 0.62
      const a = a0 + k * 0.42
      const rr = k === 0 ? 0.95 : 0.36 + Math.max(0, (k - 5) * 0.1)
      pts.push(V(Math.cos(a) * rr, y, Math.sin(a) * rr))
    }
    const top = pts[pts.length - 1]; strandTops.push(top)
    addLimb(pts, 0.52, 0.4, s % 2 ? glowCool : glowWarm, 60)
    for (const [i, end] of ends[s].entries()) {
      const dir = end.clone().sub(top)
      const mid = top.clone().addScaledVector(dir, 0.45).add(V(0, i === 0 ? 1.2 : 0.4, 0.3))
      const c = addLimb([top.clone(), top.clone().addScaledVector(dir, 0.15).setY(top.y + 0.7), mid, end], 0.38, 0.07, i === 0 ? (s % 2 ? glowWarm : glowCool) : null)
      // a side branch towards the back for depth
      const from = c.getPointAt(0.45)
      addLimb([from, from.clone().add(V(dir.x * 0.12, 1.4, -1.6)), from.clone().add(V(dir.x * 0.22, 2.2, -2.8))], 0.16, 0.05, null, 24)
    }
  }
  // roots spreading over the mound
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.3; const d = V(Math.cos(a), 0, Math.sin(a))
    addLimb([V(d.x * 0.6, 1.5, d.z * 0.6), V(d.x * 1.4, 1.05, d.z * 1.4), V(d.x * 2.6, 0.98, d.z * 2.6)], 0.28, 0.04, null, 20)
  }

  // ---- fruits ----
  const fruitGeo = (() => {
    const prof: THREE.Vector2[] = [[0, -1], [0.3, -0.94], [0.55, -0.74], [0.69, -0.42], [0.73, -0.05], [0.68, 0.32], [0.53, 0.64], [0.3, 0.86], [0.08, 0.95], [0, 0.96]]
      .map(([x, y]) => new THREE.Vector2(x, y))
    const g = new THREE.LatheGeometry(prof, 40)
    const pa = g.attributes.position as THREE.BufferAttribute
    for (let i = 0; i < pa.count; i++) {
      const y = pa.getY(i)
      pa.setX(i, pa.getX(i) * 0.86 + 0.13 * (y * y - 0.4)); pa.setZ(i, pa.getZ(i) * 0.78)
    }
    g.computeVertexNormals(); return own(g)
  })()
  const fruitTex = canvasTex(16, 256, (g, w, h) => {
    const l = g.createLinearGradient(0, h, 0, 0)
    l.addColorStop(0, '#ff9b2b'); l.addColorStop(0.45, '#ffcf55'); l.addColorStop(0.85, '#e7dc5e'); l.addColorStop(1, '#a9c94f')
    g.fillStyle = l; g.fillRect(0, 0, w, h)
  })
  const leafShape = new THREE.Shape(); leafShape.moveTo(0, 0); leafShape.quadraticCurveTo(0.36, 0.34, 0, 1); leafShape.quadraticCurveTo(-0.36, 0.34, 0, 0)
  const leafGeo = (() => {
    const g = new THREE.ShapeGeometry(leafShape, 6)
    const pa = g.attributes.position as THREE.BufferAttribute; const uv = g.attributes.uv as THREE.BufferAttribute
    for (let i = 0; i < pa.count; i++) {
      const x = pa.getX(i); const y = pa.getY(i)
      pa.setZ(i, Math.abs(x) * 0.45 + Math.sin(y * Math.PI) * 0.1 - y * y * 0.12); uv.setXY(i, x / 0.72 + 0.5, y)
    }
    g.computeVertexNormals(); return own(g)
  })()
  const leafTex = canvasTex(64, 128, (g, w, h) => {
    const l = g.createLinearGradient(0, 0, w, 0); l.addColorStop(0, '#c9c9c9'); l.addColorStop(0.5, '#ffffff'); l.addColorStop(1, '#bdbdbd')
    g.fillStyle = l; g.fillRect(0, 0, w, h)
    g.strokeStyle = 'rgba(255,255,255,.95)'; g.lineWidth = 3; g.beginPath(); g.moveTo(w / 2, h); g.lineTo(w / 2, 0); g.stroke()
    g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 1.5
    for (let i = 1; i < 8; i++) { const y = h - i * 15; g.beginPath(); g.moveTo(w / 2, y); g.lineTo(6, y - 16); g.moveTo(w / 2, y); g.lineTo(w - 6, y - 16); g.stroke() }
  })
  const fruitMat = own(new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: fruitTex, emissive: 0xffffff, emissiveMap: fruitTex, emissiveIntensity: 0.1,
    roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.2, sheen: 0.6, sheenColor: new THREE.Color(0xfff2c0) }))
  const stemMat = std(0x6b4a2a, 0.8)
  const cordMat = std(0x8a7a66, 0.6)
  const fruitLeafMat = std(0x5aa03a, 0.45, 0, { side: THREE.DoubleSide, map: leafTex })
  const camHome = homeCam()

  interface Fruit { pivot: THREE.Group; body: THREE.Mesh; el: HTMLDivElement; base: number; phase: number; delay: number; hover: number; name: string }
  const fruits: Fruit[] = []
  const anchors: THREE.Vector3[] = []
  const fruitCenters: { c: THREE.Vector3; r: number }[] = []
  p.fruits.slice(0, FRUIT_SPOTS.length).forEach((f, i) => {
    const [x, y, z] = FRUIT_SPOTS[i].pos3
    const s = 0.95 + 0.55 * Math.sqrt(f.share)
    const cord = 0.55 + (i % 3) * 0.12
    const anchor = V(x, y + 0.98 * s + cord, z); anchors.push(anchor)
    const pivot = new THREE.Group(); pivot.position.copy(anchor); scene.add(pivot)
    const body = new THREE.Mesh(fruitGeo, fruitMat); body.scale.setScalar(s); body.position.y = -cord - 0.96 * s
    body.rotation.y = (rand() - 0.5) * 0.6; body.castShadow = true; pivot.add(body)
    const c = new THREE.Mesh(own(new THREE.CylinderGeometry(0.018, 0.018, cord, 5)), cordMat); c.position.y = -cord / 2; pivot.add(c)
    const stem = new THREE.Mesh(own(new THREE.CylinderGeometry(0.035, 0.05, 0.22, 6)), stemMat); stem.position.y = -cord - 0.02; pivot.add(stem)
    const lf = new THREE.Mesh(leafGeo, fruitLeafMat); lf.scale.setScalar(0.75 * s); lf.position.set(0.05, -cord - 0.05, 0.05); lf.rotation.set(-0.6, 0.4, -1.1); pivot.add(lf)
    const el = document.createElement('div')
    el.className = `tree-fruit${f.share > 0.6 ? ' big' : ''}`
    el.innerHTML = `<i style="color:${f.color}">${esc(f.initial)}</i><b>${esc(f.name)}</b><span>${esc(f.time)}</span>`
    const lab = new CSS2DObject(el); lab.position.set(0, -0.05, 0.4); body.add(lab)
    fruits.push({ pivot, body, el, base: s, phase: rand() * 6, delay: 0.35 + i * 0.09, hover: 0, name: f.name })
    fruitCenters.push({ c: V(x, anchor.y - cord - 0.96 * s, z), r: 0.95 * s })
    body.userData.fruit = fruits[fruits.length - 1]
  })

  // twigs from the nearest limb to each fruit's hanging point
  const samples: THREE.Vector3[] = []
  branchCurves.slice(0, 40).forEach(({ c }) => { for (let k = 4; k <= 30; k++) samples.push(c.getPointAt(k / 30)) })
  anchors.forEach((a) => {
    let best = samples[0]; let bd = Infinity
    for (const s of samples) { if (s.y < a.y - 0.6) continue; const d = s.distanceToSquared(a); if (d < bd) { bd = d; best = s } }
    const mid = best.clone().lerp(a, 0.5).add(V(0, 0.35, 0.15))
    addLimb([best.clone(), mid, a.clone().add(V(0, 0.05, 0))], 0.09, 0.035, null, 16)
  })

  // ---- leaves ----
  const avatarPoint = V(0, 3.6, 1.3)
  const blockers = [...fruitCenters, { c: avatarPoint, r: 1.9 }]
  const toCam = new THREE.Vector3(); const rel = new THREE.Vector3()
  const hidesSomething = (pt: THREE.Vector3) => blockers.some(({ c, r }) => {
    if (pt.distanceTo(c) < r + 0.35) return true
    toCam.copy(camHome).sub(c).normalize(); rel.copy(pt).sub(c)
    const along = rel.dot(toCam); if (along <= 0) return false
    return rel.addScaledVector(toCam, -along).length() < r + 0.25
  })
  const clusters: { c: THREE.Vector3; r: number; n: number }[] = []
  branchCurves.forEach(({ c, r1 }, i) => { if (r1 > 0.2 || i < 4) return; for (const u of [0.55, 0.78, 1]) clusters.push({ c: c.getPointAt(u), r: 1.3 + rand() * 0.6, n: 48 }) })
  anchors.forEach((a) => clusters.push({ c: a.clone().add(V(0, 0.55, -0.3)), r: 1.1, n: 26 }))
  for (let i = 0; i < 26; i++) {
    const a = rand() * Math.PI; const e = rand() * Math.PI * 0.5
    clusters.push({ c: V(Math.cos(a) * 7.2 * Math.cos(e), 8.2 + Math.sin(e) * 3.6 + Math.sin(a) * 0.3, -0.8 - rand() * 2.2), r: 1.7, n: 52 })
  }
  const leafMat = own(new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: leafTex, roughness: 0.42, side: THREE.DoubleSide, iridescence: 0.25, iridescenceIOR: 1.35 }))
  const wind = { value: 0 }
  leafMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = wind
    sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      float ph = instanceMatrix[3].x * 0.9 + instanceMatrix[3].y * 0.7 + instanceMatrix[3].z * 1.3;
      float sw = sin(uTime * 1.6 + ph) * 0.5 + sin(uTime * 2.7 + ph * 1.7) * 0.25;
      transformed.z += sw * 0.12 * position.y; transformed.x += sw * 0.05 * position.y;`)
  }
  const leafPos: THREE.Matrix4[] = []; const leafCol: THREE.Color[] = []
  {
    const m = new THREE.Matrix4(); const q = new THREE.Quaternion(); const up = V(0, 1, 0)
    const greens = [0x2f7f2a, 0x449a32, 0x5fb03c, 0x7cc24a, 0x24692a]
    const iri = [0xb7a9ff, 0x9fd6ff, 0xffc0e6, 0xd8f7ff]
    for (const cl of clusters) for (let k = 0; k < cl.n; k++) {
      const d = V(rand() - 0.5, rand() - 0.35, rand() - 0.5).normalize()
      const pt = cl.c.clone().addScaledVector(d, cl.r * Math.cbrt(rand()))
      if (pt.y < 4.2 || hidesSomething(pt)) continue
      const out = d.clone().add(V((rand() - 0.5) * 0.8, 0.2, (rand() - 0.5) * 0.8)).normalize()
      q.setFromUnitVectors(up, out); q.multiply(new THREE.Quaternion().setFromAxisAngle(up, rand() * Math.PI * 2))
      const s = 0.6 + rand() * 0.5
      leafPos.push(m.clone().compose(pt, q, V(s, s, s)))
      leafCol.push(new THREE.Color(rand() < 0.09 ? iri[Math.floor(rand() * iri.length)] : greens[Math.floor(rand() * greens.length)]))
    }
  }
  const leaves = new THREE.InstancedMesh(leafGeo, leafMat, leafPos.length)
  leafPos.forEach((m, i) => { leaves.setMatrixAt(i, m); leaves.setColorAt(i, leafCol[i]) })
  leaves.castShadow = true; leaves.receiveShadow = true; scene.add(leaves)

  // ---- halo rings and sparkles ----
  const halo = new THREE.Group(); halo.position.set(0, 12.9, -0.4); halo.rotation.x = 0.16; scene.add(halo)
  const ringA = new THREE.Mesh(own(new THREE.TorusGeometry(6.9, 0.05, 8, 200)), glowMat(0x8fc1ff, 2.6)); ringA.rotation.x = Math.PI / 2; halo.add(ringA)
  const ringB = new THREE.Mesh(own(new THREE.TorusGeometry(6.2, 0.035, 8, 200)), glowMat(0xffb8f0, 2.2)); ringB.rotation.x = Math.PI / 2; ringB.position.y = 0.32; halo.add(ringB)
  const dot = canvasTex(64, 64, (g, w) => { const r = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.4, 'rgba(255,240,210,.6)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, w, w) })
  const SP = 140; const spPos = new Float32Array(SP * 3); const spSeed = new Float32Array(SP)
  for (let i = 0; i < SP; i++) { spPos[i * 3] = (rand() - 0.5) * 17; spPos[i * 3 + 1] = 1 + rand() * 12; spPos[i * 3 + 2] = (rand() - 0.3) * 6; spSeed[i] = rand() }
  const spGeo = own(new THREE.BufferGeometry()); spGeo.setAttribute('position', new THREE.BufferAttribute(spPos, 3))
  const sparks = new THREE.Points(spGeo, own(new THREE.PointsMaterial({ size: 0.22, map: dot, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xfff2d6, opacity: 0.85 })))
  scene.add(sparks)

  // ---- the person on the trunk ----
  const personEl = document.createElement('div')
  personEl.className = 'tree-person'
  const state = p.person.state
  const pill = state === 'WORKING' ? '<em class="on">Working now</em>' : state === 'ON_BREAK' ? '<em class="brk">On a break</em>' : state === 'OFF' ? '<em class="off">Not working now</em>' : ''
  personEl.innerHTML = `<div class="av" style="--c:${p.person.color}">${esc(p.person.initials)}</div><b>${esc(p.person.name)}</b><small>${esc(p.person.sub)}</small>${pill}`
  const personObj = new CSS2DObject(personEl); personObj.position.copy(avatarPoint); scene.add(personObj)

  // ---- post ----
  const composer = new EffectComposer(renderer)
  composer.addPass(new RenderPass(scene, camera))
  const bloom = new UnrealBloomPass(new THREE.Vector2(W, H), 0.28, 0.45, 1.05)
  composer.addPass(bloom)
  composer.addPass(new OutputPass())

  // ---- interaction ----
  const ray = new THREE.Raycaster(); const ptr = new THREE.Vector2()
  const bodies = fruits.map((f) => f.body)
  let hovered: Fruit | null = null
  let lastInteract = performance.now()
  const onMove = (e: PointerEvent) => {
    const r = renderer.domElement.getBoundingClientRect()
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
    ray.setFromCamera(ptr, camera)
    const hit = ray.intersectObjects(bodies, false)[0]
    const next = hit ? (hit.object.userData.fruit as Fruit) : null
    if (next !== hovered) { hovered = next; p.onHover?.(next ? next.name : null) }
    renderer.domElement.style.cursor = hovered ? 'pointer' : 'grab'
  }
  const onLeave = () => { if (hovered) { hovered = null; p.onHover?.(null) } }
  const onStart = () => { lastInteract = performance.now() }
  let tween: { t0: number; from: THREE.Vector3; fromT: THREE.Vector3 } | null = null
  const resetView = () => { tween = { t0: performance.now(), from: camera.position.clone(), fromT: controls.target.clone() } }
  renderer.domElement.addEventListener('pointermove', onMove)
  renderer.domElement.addEventListener('pointerleave', onLeave)
  renderer.domElement.addEventListener('dblclick', resetView)
  controls.addEventListener('start', onStart)

  const resize = () => {
    W = host.clientWidth; H = host.clientHeight
    if (W < 10 || H < 10) return
    camera.aspect = W / H; applyOffset()
    renderer.setSize(W, H); composer.setSize(W, H); labelRenderer.setSize(W, H)
    if (!tween) camera.position.copy(homeCam())
  }
  const ro = new ResizeObserver(resize); ro.observe(host)

  // ---- loop ----
  const t0 = performance.now(); let lastT = t0
  const easeBack = (k: number) => { const c1 = 1.5; const c3 = c1 + 1; return k <= 0 ? 0 : k >= 1 ? 1 : 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2) }
  renderer.setAnimationLoop(() => {
    const nowT = performance.now(); const dt = Math.min((nowT - lastT) / 1000, 0.05); lastT = nowT
    const still = live.still
    const t = (nowT - t0) / 1000
    if (tween) {
      const k = Math.min(1, (nowT - tween.t0) / 1200); const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2
      camera.position.lerpVectors(tween.from, homeCam(), e); controls.target.lerpVectors(tween.fromT, TARGET, e)
      if (k >= 1) tween = null
    }
    controls.autoRotate = !still && !tween && nowT - lastInteract > 4000
    controls.autoRotateSpeed = 0.45 * Math.sin(t * 0.13)
    controls.update()
    wind.value = still ? 0 : t
    fruits.forEach((f) => {
      f.hover += ((hovered === f ? 1 : 0) - f.hover) * Math.min(1, dt * 9)
      const grow = still ? 1 : easeBack((t - f.delay) / 0.75)
      f.body.scale.setScalar(f.base * Math.max(0.0001, grow) * (1 + f.hover * 0.07))
      f.el.style.opacity = String(Math.min(1, Math.max(0, (still ? 1 : (t - f.delay - 0.3) / 0.4))))
      f.el.classList.toggle('hot', f.hover > 0.5)
      if (!still) { f.pivot.rotation.z = Math.sin(t * 0.9 + f.phase) * 0.045; f.pivot.rotation.x = Math.sin(t * 0.7 + f.phase * 1.3) * 0.03 }
    })
    if (!still) {
      halo.rotation.y = t * 0.08; ringB.rotation.z = -t * 0.12
      const g = 2.2 + Math.sin(t * 1.8) * 0.5
      glowWarm.color.setHex(0xffb36e).multiplyScalar(g); glowCool.color.setHex(0x8db8ff).multiplyScalar(4.6 - g)
      const pa = spGeo.attributes.position as THREE.BufferAttribute
      for (let i = 0; i < SP; i++) {
        let y = pa.getY(i) + dt * (0.25 + spSeed[i] * 0.4); if (y > 13.5) y = 1
        pa.setY(i, y); pa.setX(i, pa.getX(i) + Math.sin(t + spSeed[i] * 9) * dt * 0.12)
      }
      pa.needsUpdate = true
      floorRings.forEach((r, i) => { (r.material as THREE.MeshBasicMaterial).opacity = 0.35 + Math.sin(t * 1.2 + i) * 0.15 })
    }
    composer.render(); labelRenderer.render(scene, camera)
  })

  return {
    resetView,
    setInset() { applyOffset(); if (!tween) camera.position.copy(homeCam()) },
    dispose() {
      renderer.setAnimationLoop(null)
      ro.disconnect()
      renderer.domElement.removeEventListener('pointermove', onMove)
      renderer.domElement.removeEventListener('pointerleave', onLeave)
      renderer.domElement.removeEventListener('dblclick', resetView)
      renderer.domElement.removeEventListener('wheel', onWheel, { capture: true })
      controls.removeEventListener('start', onStart)
      controls.dispose()
      scene.traverse((o) => { if (o instanceof CSS2DObject) o.element.remove() })
      for (const d of disposables) d.dispose()
      trunk.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose() })
      leaves.dispose()
      composer.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    },
  }
}

export default function TreeScene(p: Props) {
  const host = useRef<HTMLDivElement>(null)
  const labels = useRef<HTMLDivElement>(null)
  const api = useRef<ReturnType<typeof build> | null>(null)
  const live = useRef({ still: p.still, inset: p.inset })
  const cb = useRef({ onFail: p.onFail, onHover: p.onHover })
  useEffect(() => {
    cb.current = { onFail: p.onFail, onHover: p.onHover }
    const insetChanged = live.current.inset !== p.inset
    live.current.still = p.still; live.current.inset = p.inset
    if (insetChanged) api.current?.setInset()
  })
  const key = JSON.stringify([p.fruits, p.person])
  useEffect(() => {
    if (!host.current || !labels.current) return
    const [fruits, person] = JSON.parse(key) as [TreeFruit[], TreePerson]
    try {
      api.current = build(host.current, labels.current, {
        fruits, person, inset: live.current.inset, still: live.current.still,
        onFail: () => cb.current.onFail(), onHover: (n) => cb.current.onHover?.(n),
      }, live.current)
    } catch {
      cb.current.onFail()
      return
    }
    return () => { api.current?.dispose(); api.current = null }
  }, [key])

  return (
    <div className="absolute inset-0">
      <div ref={host} className="absolute inset-0" />
      <div ref={labels} className="pointer-events-none absolute inset-0" />
    </div>
  )
}
