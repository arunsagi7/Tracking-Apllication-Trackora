import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { colorFor, initials, type StageProps } from '@/components/analytics/orbitShared'
import type { AppRow, EmployeeRow } from '@/types/analytics'
import type { Department } from '@/types/employee'
import { CHART_COLORS, formatDuration } from '@/utils/analytics'

/**
 * WebGL stage for the employee orbit: a glass dome with three tiers.
 *   top ring     departments        (selected department at the front)
 *   middle ring  employees          (selected employee at the front, the ring turns when you pick another)
 *   base ring    applications       (joined to the selected employee by glowing lines)
 * All names, numbers and lines are real data; the lattice, glow and shine are decoration.
 */

// ---- geometry of the dome (world units) --------------------------------------------------------
const TIERS = [
  { a: 1.2, b: 3.0, yTop: 5.3, yBot: 4.1 },
  { a: 2.5, b: 4.6, yTop: 4.1, yBot: 2.4 },
  { a: 4.1, b: 6.0, yTop: 2.4, yBot: 0.5 },
]
const DEPT_RING = { r: 3.0, y: 4.1 }
const EMP_RING = { r: 4.6, y: 2.4 }
const BASE_RING = { r: 6.0, y: 0.5 }
const TAU = Math.PI * 2

/** Outer radius of the glass at height y (the front surface lines and nodes sit on). */
function shellR(y: number): number {
  let best = 0
  for (const t of TIERS) {
    if (y <= t.yTop + 1e-6 && y >= t.yBot - 1e-6) {
      const u = (y - t.yTop) / (t.yBot - t.yTop)
      best = Math.max(best, t.a + (t.b - t.a) * Math.sin(u * Math.PI / 2))
    }
  }
  return best || BASE_RING.r
}

/** Profile of the stepped dome, centre-top to the foot, for LatheGeometry. */
function domeProfile(): THREE.Vector2[] {
  const pts = [new THREE.Vector2(0, TIERS[0].yTop + 0.05)]
  TIERS.forEach((t, k) => {
    for (let i = 0; i <= 18; i++) {
      const u = i / 18
      pts.push(new THREE.Vector2(t.a + (t.b - t.a) * Math.sin(u * Math.PI / 2), t.yTop + (t.yBot - t.yTop) * u))
    }
    const next = TIERS[k + 1]
    if (next) pts.push(new THREE.Vector2(next.a, next.yTop)) // the step between tiers
  })
  return pts
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const smooth = (t: number) => t * t * (3 - 2 * t)
const easeOut = (t: number) => 1 - (1 - t) ** 3

/** Points on the glass surface between two spots, so lines hug the dome like they do in the reference. */
function surfacePath(from: THREE.Vector3, to: THREE.Vector3, lift = 0.2): THREE.Vector3[] {
  const out: THREE.Vector3[] = []
  for (let i = 0; i <= 28; i++) {
    const t = i / 28
    const x = lerp(from.x, to.x, smooth(t))
    const y = lerp(from.y, to.y, t)
    const r = shellR(y) + lift
    out.push(new THREE.Vector3(x, y, Math.sqrt(Math.max(0.01, r * r - x * x))))
  }
  return out
}

// ---- textures ---------------------------------------------------------------------------------
function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = size
  draw(c.getContext('2d')!, size)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

function avatarTexture(label: string, hex: string, dot?: string): THREE.CanvasTexture {
  return canvasTexture(256, (g, s) => {
    const c = s / 2
    const base = new THREE.Color(hex)
    const hsl = { h: 0, s: 0, l: 0 }
    base.getHSL(hsl)
    const light = new THREE.Color().setHSL(hsl.h, hsl.s, Math.min(0.78, hsl.l + 0.16)).getStyle()
    const dark = new THREE.Color().setHSL(hsl.h, hsl.s, Math.max(0.2, hsl.l - 0.16)).getStyle()
    g.shadowColor = 'rgba(30,41,59,.38)'; g.shadowBlur = 20; g.shadowOffsetY = 9
    g.beginPath(); g.arc(c, c, 104, 0, TAU); g.fillStyle = '#FFFFFF'; g.fill()
    g.shadowColor = 'transparent'
    const rim = g.createLinearGradient(0, 0, s, s); rim.addColorStop(0, '#FFFFFF'); rim.addColorStop(1, '#CBD5E1')
    g.lineWidth = 7; g.strokeStyle = rim; g.stroke()
    const body = g.createRadialGradient(c - 28, c - 34, 8, c, c, 92)
    body.addColorStop(0, light); body.addColorStop(0.55, hex); body.addColorStop(1, dark)
    g.beginPath(); g.arc(c, c, 90, 0, TAU); g.fillStyle = body; g.fill()
    g.beginPath(); g.arc(c, c, 78, Math.PI * 1.05, Math.PI * 1.62); g.lineWidth = 9; g.lineCap = 'round'
    g.strokeStyle = 'rgba(255,255,255,.5)'; g.stroke()
    g.fillStyle = '#FFFFFF'; g.font = `700 ${label.length > 1 ? 78 : 92}px Inter, system-ui, sans-serif`
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.shadowColor = 'rgba(0,0,0,.3)'; g.shadowBlur = 6; g.shadowOffsetY = 2
    g.fillText(label, c, c + 5)
    g.shadowColor = 'transparent'
    if (dot) {
      g.beginPath(); g.arc(190, 190, 24, 0, TAU); g.fillStyle = dot; g.fill(); g.lineWidth = 9; g.strokeStyle = '#FFFFFF'; g.stroke()
    }
  })
}

function glowTexture(rgb: string): THREE.CanvasTexture {
  return canvasTexture(128, (g, s) => {
    const r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2)
    r.addColorStop(0, `rgba(${rgb},.85)`); r.addColorStop(0.35, `rgba(${rgb},.35)`); r.addColorStop(1, `rgba(${rgb},0)`)
    g.fillStyle = r; g.fillRect(0, 0, s, s)
  })
}

// ---- glowing line material ---------------------------------------------------------------------
function lineMaterial(delay: number) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uTime: { value: 0 }, uProgress: { value: 0 }, uDelay: { value: delay }, uColor: { value: new THREE.Color('#EF4444') } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `
      varying vec2 vUv; uniform float uTime, uProgress; uniform vec3 uColor;
      void main(){
        float seen = 1.0 - step(uProgress, vUv.x);
        float d = abs(fract(vUv.x * 1.2 - uTime * 0.28) - 0.5) * 2.0;
        float pulse = pow(1.0 - d, 7.0);
        vec3 col = uColor * 1.05 + vec3(1.0, 0.82, 0.74) * pulse * 1.7;
        gl_FragColor = vec4(col, seen * (0.82 + 0.18 * pulse));
      }`,
  })
}

// ---- the scene ---------------------------------------------------------------------------------
interface Callbacks { onSelect: (id: string) => void; onOpen: (id: string) => void }
interface SceneApi {
  setEmployees(items: EmployeeRow[], selectedId: string): void
  setDepartments(all: Department[], selected: EmployeeRow): void
  setApps(apps: AppRow[], status: StageProps['status'], name: string): void
  dispose(): void
}

interface Node { sprite: THREE.Sprite; theta: number; tex: THREE.Texture; alt?: THREE.Texture; id: string; item: EmployeeRow | null }

function createScene(host: HTMLDivElement, cb: { current: Callbacks }): SceneApi {
  const motion = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'high-performance' })
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  renderer.setPixelRatio(dpr)
  renderer.toneMapping = THREE.NeutralToneMapping
  renderer.toneMappingExposure = 1
  renderer.domElement.className = 'block h-full w-full touch-pan-y outline-none'
  renderer.domElement.setAttribute('aria-hidden', 'true')
  host.prepend(renderer.domElement)

  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#E4EAF3')
  const pmrem = new THREE.PMREMGenerator(renderer)
  const envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  scene.environment = envMap

  const camera = new THREE.PerspectiveCamera(30, 1.7, 0.1, 100)
  const target = new THREE.Vector3(0, 1.35, 0)
  camera.position.set(0, 6.6, 15)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.target.copy(target)
  controls.enableZoom = false
  controls.enablePan = false
  controls.enableDamping = true
  controls.dampingFactor = 0.07
  controls.rotateSpeed = 0.5
  controls.minPolarAngle = 1.12
  controls.maxPolarAngle = 1.5
  controls.minAzimuthAngle = -0.7
  controls.maxAzimuthAngle = 0.7

  // lights (the glass mostly takes its look from the environment map)
  scene.add(new THREE.HemisphereLight('#FFFFFF', '#CBD5E1', 0.6))
  const key = new THREE.DirectionalLight('#FFFFFF', 1.3); key.position.set(-5, 9, 8); scene.add(key)

  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }))
  composer.setPixelRatio(dpr)
  composer.addPass(new RenderPass(scene, camera))
  const bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.22, 0.4, 1.35)
  composer.addPass(bloom)
  composer.addPass(new OutputPass())

  const disposables: { dispose(): void }[] = [pmrem, envMap]
  const own = <T extends { dispose(): void }>(x: T): T => { disposables.push(x); return x }

  // floor shadow
  const shadowTex = own(canvasTexture(256, (g, s) => {
    const r = g.createRadialGradient(s / 2, s / 2, s * 0.1, s / 2, s / 2, s / 2)
    r.addColorStop(0, 'rgba(71,85,105,.34)'); r.addColorStop(1, 'rgba(71,85,105,0)'); g.fillStyle = r; g.fillRect(0, 0, s, s)
  }))
  const floor = new THREE.Mesh(own(new THREE.PlaneGeometry(1, 1)), own(new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false })))
  floor.rotation.x = -Math.PI / 2; floor.scale.set(17, 11, 1); floor.position.set(0, 0.01, 0.4); floor.renderOrder = -2
  scene.add(floor)

  // glass dome: transmission + clearcoat + a touch of iridescence, reflecting the room environment
  const glass = own(new THREE.MeshPhysicalMaterial({
    color: 0xffffff, metalness: 0, roughness: 0.05, transmission: 1, thickness: 0.7, ior: 1.42,
    attenuationColor: new THREE.Color('#BFD6F5'), attenuationDistance: 5, clearcoat: 1, clearcoatRoughness: 0.04,
    iridescence: 0.22, iridescenceIOR: 1.3, envMapIntensity: 0.85, side: THREE.DoubleSide, depthWrite: false,
  }))
  const dome = new THREE.Mesh(own(new THREE.LatheGeometry(domeProfile(), 128)), glass)
  scene.add(dome)

  // bright rims at each ring (they bloom), plus a soft ledge under every tier
  const rimMat = own(new THREE.MeshBasicMaterial({ color: new THREE.Color(1.7, 1.78, 1.9), toneMapped: false }))
  for (const ring of [DEPT_RING, EMP_RING, BASE_RING]) {
    const rim = new THREE.Mesh(own(new THREE.TorusGeometry(ring.r + 0.015, ring === BASE_RING ? 0.05 : 0.03, 14, 220)), rimMat)
    rim.rotation.x = Math.PI / 2; rim.position.y = ring.y
    scene.add(rim)
  }
  const capRim = new THREE.Mesh(own(new THREE.TorusGeometry(TIERS[0].a, 0.026, 12, 120)), rimMat)
  capRim.rotation.x = Math.PI / 2; capRim.position.y = TIERS[0].yTop
  scene.add(capRim)

  // decorative lattice: meridians on the glass and twinkling nodes where they meet the rings
  const MERIDIANS = 16
  const linePts: number[] = []
  const nodePts: number[] = []
  const phases: number[] = []
  for (let m = 0; m < MERIDIANS; m++) {
    const ang = (m / MERIDIANS) * TAU
    for (const t of TIERS) {
      let prev: THREE.Vector3 | null = null
      for (let i = 0; i <= 10; i++) {
        const u = i / 10
        const r = t.a + (t.b - t.a) * Math.sin(u * Math.PI / 2) + 0.012
        const p = new THREE.Vector3(r * Math.sin(ang), t.yTop + (t.yBot - t.yTop) * u, r * Math.cos(ang))
        if (prev) linePts.push(prev.x, prev.y, prev.z, p.x, p.y, p.z)
        prev = p
      }
      nodePts.push(t.b * Math.sin(ang) * 1.003, t.yBot, t.b * Math.cos(ang) * 1.003)
      phases.push(Math.random() * TAU)
    }
  }
  const lineGeo = own(new THREE.BufferGeometry()); lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePts, 3))
  scene.add(new THREE.LineSegments(lineGeo, own(new THREE.LineBasicMaterial({ color: '#FFFFFF', transparent: true, opacity: 0.5, depthWrite: false }))))
  const nodeGeo = own(new THREE.BufferGeometry())
  nodeGeo.setAttribute('position', new THREE.Float32BufferAttribute(nodePts, 3))
  nodeGeo.setAttribute('phase', new THREE.Float32BufferAttribute(phases, 1))
  const nodeMat = own(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uTime: { value: 0 }, uScale: { value: 400 } },
    vertexShader: `attribute float phase; uniform float uTime, uScale; varying float vA;
      void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * mv;
        vA = 0.45 + 0.55 * (0.5 + 0.5 * sin(uTime * 1.4 + phase)); gl_PointSize = (5.0 + 3.0 * vA) * uScale / -mv.z; }`,
    fragmentShader: `varying float vA; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = smoothstep(1.0, 0.0, d);
        gl_FragColor = vec4(vec3(1.0), a * vA); }`,
  }))
  scene.add(new THREE.Points(nodeGeo, nodeMat))

  // ---- avatar rings ----
  const glowRed = own(glowTexture('248,113,113'))
  const glowBlue = own(glowTexture('59,130,246'))
  const glowOrange = own(glowTexture('251,146,60'))
  const empRing = new THREE.Group(); scene.add(empRing)
  const deptRing = new THREE.Group(); scene.add(deptRing)
  const appGroup = new THREE.Group(); scene.add(appGroup)

  const spriteMat = (tex: THREE.Texture) => new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false })
  const glowSprite = (tex: THREE.Texture, y: number, r: number) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.NormalBlending }))
    s.position.set(0, y, r + 0.05); s.renderOrder = -1
    scene.add(s)
    return s
  }
  const empGlow = glowSprite(glowRed, EMP_RING.y, EMP_RING.r)
  const deptGlow = glowSprite(glowBlue, DEPT_RING.y, DEPT_RING.r)
  empGlow.scale.setScalar(0); deptGlow.scale.setScalar(0)
  own(empGlow.material); own(deptGlow.material)

  // ---- html labels projected from the scene ----
  const labels = document.createElement('div')
  labels.className = 'pointer-events-none absolute inset-0 overflow-hidden'
  host.appendChild(labels)
  interface Label { el: HTMLDivElement; pos: () => THREE.Vector3 | null; dx: number; dy: number; fade?: () => number }
  const labelList: Label[] = []
  const mkLabel = (html: string, cls: string, pos: Label['pos'], dx = 0, dy = 0, fade?: Label['fade']) => {
    const el = document.createElement('div')
    el.className = `absolute left-0 top-0 whitespace-nowrap will-change-transform ${cls}`
    el.innerHTML = html
    labels.appendChild(el)
    const l: Label = { el, pos, dx, dy, fade }
    labelList.push(l)
    return l
  }
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)
  const frontEmp = new THREE.Vector3(0, EMP_RING.y, EMP_RING.r + 0.1)
  const frontDept = new THREE.Vector3(0, DEPT_RING.y, DEPT_RING.r + 0.1)
  const empName = mkLabel('', 'text-[17px] font-bold text-[#1F2937] drop-shadow-sm', () => frontEmp, 72, 0, () => settle())
  const deptName = mkLabel('', 'text-base font-semibold text-[#1F2937] drop-shadow-sm', () => frontDept, 62, 0, () => settle())
  const hoverTip = mkLabel('', 'rounded-lg bg-[#1F2937]/90 px-2.5 py-1 text-xs font-medium text-white shadow-lg', () => hoverPos, 0, -34)
  hoverTip.el.style.opacity = '0'
  let hoverPos: THREE.Vector3 | null = null

  // ---- state ----
  let selectedId = ''
  let empNodes: Node[] = []
  let empKey = ''
  let empStep = 0.5
  let empTarget = 0
  let empCur = 0
  let prevIndex = -1
  let deptNodes: Node[] = []
  let deptKey = ''
  let deptStep = 0.6
  let deptTarget = 0
  let deptCur = 0
  let selDeptId: string | null = null
  let hoverId: string | null = null
  const settle = () => Math.max(0, 1 - Math.abs(empTarget - empCur) * 3)

  const clearNodes = (group: THREE.Group, nodes: Node[]) => {
    for (const n of nodes) { group.remove(n.sprite); n.tex.dispose(); n.alt?.dispose(); n.sprite.material.dispose() }
  }
  const nearest = (t: number, c: number) => ((((t - c) % TAU) + TAU * 1.5) % TAU) - Math.PI

  const api: SceneApi = {
    setEmployees(list, sel) {
      const key = list.map((i) => i.employee_id + (i.has_activity ? '1' : '0')).join(',')
      selectedId = sel
      const idx = Math.max(0, list.findIndex((i) => i.employee_id === sel))
      const n = list.length
      empStep = Math.min(0.58, TAU / Math.max(1, n))
      if (key !== empKey) {
        clearNodes(empRing, empNodes)
        empKey = key
        empNodes = list.map((item, i) => {
          const tex = avatarTexture(initials(item.employee_name), colorFor(item.employee_name), item.has_activity ? '#16A34A' : '#9CA3AF')
          const sprite = new THREE.Sprite(spriteMat(tex))
          sprite.scale.setScalar(0.01)
          sprite.userData.id = item.employee_id
          const theta = i * empStep
          sprite.position.set((EMP_RING.r + 0.12) * Math.sin(theta), EMP_RING.y, (EMP_RING.r + 0.12) * Math.cos(theta))
          empRing.add(sprite)
          return { sprite, theta, tex, id: item.employee_id, item }
        })
        empTarget = -idx * empStep
        empCur = motion ? empTarget + 0.9 : empTarget // a short spin-in when the page of employees changes
      } else if (prevIndex >= 0 && prevIndex !== idx) {
        const half = Math.floor(n / 2)
        const delta = ((idx - prevIndex + n + half) % n) - half // shortest way round
        empTarget -= delta * empStep
        if (!motion) empCur = empTarget
      }
      prevIndex = idx
      empName.el.innerHTML = esc(list[idx]?.employee_name ?? '')
    },
    setDepartments(all, selected) {
      const list = all.slice(0, 12)
      if (selected.department_id && !list.some((d) => d.id === selected.department_id)) {
        list.unshift({ id: selected.department_id, name: selected.department_name ?? '' } as Department)
      }
      const key = list.map((d) => d.id).join(',')
      deptStep = Math.min(0.62, TAU / Math.max(1, list.length))
      selDeptId = selected.department_id
      if (key !== deptKey) {
        clearNodes(deptRing, deptNodes)
        deptKey = key
        deptNodes = list.map((d, i) => {
          const tex = avatarTexture(initials(d.name).slice(0, 2), '#64748B')
          const alt = avatarTexture(initials(d.name).slice(0, 2), '#2563EB')
          const sprite = new THREE.Sprite(spriteMat(tex))
          sprite.scale.setScalar(0.01)
          const theta = i * deptStep
          sprite.position.set((DEPT_RING.r + 0.1) * Math.sin(theta), DEPT_RING.y, (DEPT_RING.r + 0.1) * Math.cos(theta))
          sprite.userData.name = d.name
          deptRing.add(sprite)
          return { sprite, theta, tex, alt, id: d.id, item: null }
        })
      }
      const di = deptNodes.findIndex((d) => d.id === selDeptId)
      if (di >= 0) deptTarget = deptCur + nearest(-di * deptStep, deptCur)
      deptName.el.innerHTML = esc(selected.department_name ?? 'No department')
    },
    setApps(appList, status, name) {
      for (const child of [...appGroup.children]) appGroup.remove(child)
      for (const d of appDisposables.splice(0)) d.dispose()
      for (const l of appLabels.splice(0)) { l.el.remove(); labelList.splice(labelList.indexOf(l), 1) }
      appAnim.length = 0
      const apps = appList.slice(0, 5)
      const k = apps.length
      const R = BASE_RING.r + 0.16
      lineMats.length = 0

      // line from the department down to the employee
      const dl = surfacePath(new THREE.Vector3(0, DEPT_RING.y - 0.35, DEPT_RING.r), new THREE.Vector3(0, EMP_RING.y + 0.4, EMP_RING.r), 0.18)
      addLine(dl, 0, appGroup)

      apps.forEach((app, j) => {
        const phi = (j - (k - 1) / 2) * 0.4
        const pos = new THREE.Vector3(R * Math.sin(phi), BASE_RING.y, R * Math.cos(phi))
        const tex = avatarTexture(initials(app.app_name).slice(0, 1), CHART_COLORS.apps[j % CHART_COLORS.apps.length])
        appDisposables.push(tex)
        const mat = spriteMat(tex); appDisposables.push(mat)
        const sprite = new THREE.Sprite(mat)
        sprite.position.copy(pos); sprite.scale.setScalar(0.001)
        appGroup.add(sprite)
        const puddle = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowOrange, transparent: true, depthWrite: false, opacity: 0.0 }))
        appDisposables.push(puddle.material)
        puddle.position.set(pos.x, 0.06, pos.z + 0.12); puddle.scale.set(2.3, 0.7, 1); puddle.renderOrder = -1
        appGroup.add(puddle)
        const endPoint = new THREE.Vector3(pos.x, pos.y + 0.62, pos.z)
        addLine(surfacePath(new THREE.Vector3(0, EMP_RING.y - 0.5, EMP_RING.r), endPoint, 0.2), 0.12 + j * 0.07, appGroup)
        appAnim.push({ sprite, puddle, delay: 0.3 + j * 0.09, target: 0.86, born: -1 })
        const label = mkLabel(
          `<div class="text-center"><div class="text-[15px] font-semibold text-[#1F2937]">${esc(app.app_name.length > 15 ? `${app.app_name.slice(0, 14)}…` : app.app_name)}</div>` +
          `<div class="text-[13px] text-[#6B7280]">${formatDuration(app.total_seconds)} · ${app.percent}%</div></div>`,
          'orb-fadein', () => new THREE.Vector3(pos.x, pos.y - 0.78, pos.z + 0.1), 0, 0)
        appLabels.push(label)
      })
      if (status !== 'ready') {
        const msg = status === 'loading' ? 'Loading applications…'
          : status === 'error' ? 'Could not load applications'
          : `No application activity recorded for ${esc(name.split(' ')[0])} in this period`
        appLabels.push(mkLabel(`<span class="text-sm ${status === 'error' ? 'text-red-700' : 'text-[#6B7280]'}">${msg}</span>`, '',
          () => new THREE.Vector3(0, BASE_RING.y - 0.7, BASE_RING.r + 0.2)))
      }
    },
    dispose() {
      renderer.setAnimationLoop(null)
      ro.disconnect(); io.disconnect()
      renderer.domElement.removeEventListener('pointerdown', onDown)
      renderer.domElement.removeEventListener('pointerup', onUp)
      renderer.domElement.removeEventListener('pointermove', onMove)
      renderer.domElement.removeEventListener('pointerleave', onLeave)
      controls.dispose()
      clearNodes(empRing, empNodes); clearNodes(deptRing, deptNodes)
      for (const d of appDisposables) d.dispose()
      for (const d of disposables) d.dispose()
      scene.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose?.() })
      composer.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      renderer.domElement.remove()
      labels.remove()
    },
  }

  // apps: anything created per employee is tracked here so it can be disposed on change
  const appDisposables: { dispose(): void }[] = []
  const appLabels: Label[] = []
  interface AppAnim { sprite: THREE.Sprite; puddle: THREE.Sprite; delay: number; target: number; born: number }
  const appAnim: AppAnim[] = []
  const lineMats: THREE.ShaderMaterial[] = []
  function addLine(points: THREE.Vector3[], delay: number, group: THREE.Group) {
    const curve = new THREE.CatmullRomCurve3(points)
    const core = new THREE.TubeGeometry(curve, 80, 0.02, 6, false)
    const halo = new THREE.TubeGeometry(curve, 80, 0.06, 8, false)
    const mat = lineMaterial(delay)
    const haloMat = new THREE.MeshBasicMaterial({ color: '#F87171', transparent: true, opacity: 0.16, depthWrite: false })
    appDisposables.push(core, halo, mat, haloMat)
    lineMats.push(mat)
    group.add(new THREE.Mesh(halo, haloMat), new THREE.Mesh(core, mat))
    for (const p of [points[0], points[points.length - 1]]) {
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 12), new THREE.MeshBasicMaterial({ color: '#EF4444' }))
      dot.position.copy(p); group.add(dot)
      appDisposables.push(dot.geometry, dot.material as THREE.Material)
    }
    mat.userData.delay = delay
    mat.userData.born = -1
  }

  // ---- interaction ----
  const ray = new THREE.Raycaster()
  const pointer = new THREE.Vector2()
  let downAt: { x: number; y: number } | null = null
  let overCanvas = false
  const setPointer = (e: PointerEvent) => {
    const r = renderer.domElement.getBoundingClientRect()
    pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
  }
  const pick = (): string | null => {
    ray.setFromCamera(pointer, camera)
    const hits = ray.intersectObjects(empNodes.map((n) => n.sprite), false)
    return hits.length ? (hits[0].object.userData.id as string) : null
  }
  const onDown = (e: PointerEvent) => { downAt = { x: e.clientX, y: e.clientY } }
  const onUp = (e: PointerEvent) => {
    if (!downAt || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 5) { downAt = null; return }
    downAt = null
    setPointer(e)
    const id = pick()
    if (!id) return
    if (id === selectedId) cb.current.onOpen(id); else cb.current.onSelect(id)
  }
  const onMove = (e: PointerEvent) => { setPointer(e); overCanvas = true }
  const onLeave = () => { overCanvas = false; hoverId = null }
  renderer.domElement.addEventListener('pointerdown', onDown)
  renderer.domElement.addEventListener('pointerup', onUp)
  renderer.domElement.addEventListener('pointermove', onMove)
  renderer.domElement.addEventListener('pointerleave', onLeave)

  // ---- size, visibility ----
  const fit = () => {
    const w = host.clientWidth || 600
    const h = host.clientHeight || 350
    renderer.setSize(w, h, false)
    composer.setSize(w, h)
    bloom.setSize(w, h)
    camera.aspect = w / h
    const halfV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
    const dist = Math.max(7.4 / (halfV * camera.aspect), 4.2 / halfV) * 1.28
    const dir = camera.position.clone().sub(target).normalize()
    camera.position.copy(target).addScaledVector(dir, dist)
    camera.updateProjectionMatrix()
    nodeMat.uniforms.uScale.value = (h / (2 * halfV)) * 0.011 * dpr
  }
  const ro = new ResizeObserver(fit)
  ro.observe(host)
  let visible = true
  const io = new IntersectionObserver((entries) => { visible = entries[0]?.isIntersecting ?? true })
  io.observe(host)
  fit()

  // ---- loop ----
  const clock = new THREE.Clock()
  const v = new THREE.Vector3()
  const tmp = new THREE.Vector3()
  renderer.setAnimationLoop(() => {
    if (!visible || document.hidden) return
    const dt = Math.min(clock.getDelta(), 0.12)
    const t = clock.elapsedTime
    const ease = 1 - Math.exp(-dt * 4.5)
    empCur += (empTarget - empCur) * ease
    deptCur += (deptTarget - deptCur) * ease
    empRing.rotation.y = empCur
    deptRing.rotation.y = deptCur
    nodeMat.uniforms.uTime.value = t
    if ('environmentRotation' in scene && motion) (scene as THREE.Scene).environmentRotation.y = t * 0.04

    if (overCanvas) { const id = pick(); hoverId = id && id !== selectedId ? id : null; renderer.domElement.style.cursor = id ? 'pointer' : 'grab' }
    hoverPos = null
    let tipText = ''
    empNodes.forEach((n, i) => {
      const isSel = n.id === selectedId
      const frontness = (Math.cos(n.theta + empCur) + 1) / 2
      const want = isSel ? 1.55 : 0.62 + 0.24 * frontness
      const s = n.sprite.scale.x
      n.sprite.scale.setScalar(s + (want * (n.id === hoverId ? 1.15 : 1) - s) * Math.min(1, dt * 7))
      n.sprite.material.color.setScalar(isSel ? 1 : 0.66 + 0.34 * frontness)
      n.sprite.position.y = EMP_RING.y + (motion ? Math.sin(t * 1.1 + i * 1.7) * 0.035 : 0)
      if (n.id === hoverId) {
        n.sprite.getWorldPosition(tmp); hoverPos = tmp.clone(); tipText = n.item?.employee_name ?? ''
      }
    })
    deptNodes.forEach((n, i) => {
      const isSel = n.id === selDeptId
      const wantMap = isSel && n.alt ? n.alt : n.tex
      if (n.sprite.material.map !== wantMap) { n.sprite.material.map = wantMap; n.sprite.material.needsUpdate = true }
      const frontness = (Math.cos(n.theta + deptCur) + 1) / 2
      const want = isSel ? 1.1 : 0.4 + 0.2 * frontness
      const s = n.sprite.scale.x
      n.sprite.scale.setScalar(s + (want - s) * Math.min(1, dt * 7))
      n.sprite.material.color.setScalar(isSel ? 1 : 0.7 + 0.3 * frontness)
      n.sprite.position.y = DEPT_RING.y + (motion ? Math.sin(t * 0.9 + i * 2.1) * 0.03 : 0)
      if (isSel) n.sprite.material.color.setScalar(1)
    })
    const pulse = motion ? 0.5 + 0.5 * Math.sin(t * 2.2) : 0.6
    empGlow.scale.setScalar(selectedId ? (3.1 + 0.5 * pulse) : 0); empGlow.material.opacity = 0.55 + 0.3 * pulse
    deptGlow.scale.setScalar(selDeptId ? (2.5 + 0.3 * pulse) : 0); deptGlow.material.opacity = 0.5 + 0.25 * pulse
    for (const m of lineMats) {
      m.uniforms.uTime.value = t
      if (m.userData.born < 0) m.userData.born = t
      m.uniforms.uProgress.value = motion ? Math.min(1, Math.max(0, (t - m.userData.born - m.userData.delay) / 0.9)) : 1
    }
    for (const a of appAnim) {
      if (a.born < 0) a.born = t
      const k = motion ? Math.min(1, Math.max(0, (t - a.born - a.delay) / 0.75)) : 1
      a.sprite.scale.setScalar(a.target * 1.5 * easeOut(k))
      a.sprite.position.y = BASE_RING.y + (1 - easeOut(k)) * -0.5 + (motion ? Math.sin(t * 1.2 + a.delay * 9) * 0.03 : 0)
      a.puddle.material.opacity = easeOut(k) * (0.5 + (motion ? 0.25 * Math.sin(t * 1.8 + a.delay * 7) : 0))
    }

    controls.update()
    composer.render()

    // project html labels
    const w = host.clientWidth, h = host.clientHeight
    for (const l of labelList) {
      const p = l.pos()
      if (!p) { l.el.style.opacity = '0'; continue }
      v.copy(p).project(camera)
      l.el.style.transform = `translate(${(v.x * 0.5 + 0.5) * w + l.dx}px,${(-v.y * 0.5 + 0.5) * h + l.dy}px) translate(${l === empName || l === deptName ? '0,-50%' : '-50%,-50%'})`
      if (l === hoverTip) l.el.style.opacity = tipText ? '1' : '0'
      else l.el.style.opacity = String(v.z > 1 ? 0 : (l.fade ? l.fade() : 1))
    }
    if (tipText) hoverTip.el.textContent = tipText
  })

  return api
}

// ---- React wrapper -----------------------------------------------------------------------------
export default function OrbitScene({ items, selected, departments, apps, status, onSelect, onOpen, onFail }: StageProps & { onFail: () => void }) {
  const host = useRef<HTMLDivElement>(null)
  const api = useRef<SceneApi | null>(null)
  const cb = useRef<Callbacks>({ onSelect, onOpen })
  useEffect(() => { cb.current = { onSelect, onOpen } })

  useEffect(() => {
    try {
      api.current = createScene(host.current as HTMLDivElement, cb)
    } catch {
      onFail()
      return
    }
    return () => { api.current?.dispose(); api.current = null }
    // the scene is created once per mount; data arrives through the effects below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => { api.current?.setEmployees(items, selected.employee_id) }, [items, selected.employee_id])
  useEffect(() => { api.current?.setDepartments(departments, selected) }, [departments, selected])
  useEffect(() => { api.current?.setApps(apps, status, selected.employee_name) }, [apps, status, selected.employee_id, selected.employee_name])

  return (
    <div ref={host} className="relative aspect-[12/7] min-h-[340px] w-full overflow-hidden bg-[#E4EAF3]" role="group" aria-label="Employee orbit view">
      <style>{'.orb-fadein{animation:orbfade .8s .5s both}@keyframes orbfade{from{opacity:0}to{opacity:1}}@media (prefers-reduced-motion:reduce){.orb-fadein{animation:none}}'}</style>
      <ul className="sr-only">
        {items.map((i) => (
          <li key={i.employee_id}>
            <button type="button" aria-pressed={i.employee_id === selected.employee_id} onClick={() => (i.employee_id === selected.employee_id ? onOpen(i.employee_id) : onSelect(i.employee_id))}>
              {`${i.employee_name}, ${i.department_name ?? 'no department'}`}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
