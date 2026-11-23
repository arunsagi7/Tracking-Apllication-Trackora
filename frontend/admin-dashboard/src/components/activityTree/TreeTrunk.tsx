import { useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Html } from '@react-three/drei'
import * as THREE from 'three'
import type { Employee } from './data/types'
import { taperedTube, setTubeGrowth } from './geometry/taperedTube'
import { createBarkMaterial } from './materials/materials'
import { INTRO, easeOutCubic, introTime, phase, useTreeStore } from './treeStore'
import { PROFILE_AVATAR_Y, TRUNK_BASE, TRUNK_TOP, trunkRadius, type TreeLayout } from './treeLayout'

/* CSS3D scale: 1 world unit = 400 / DF css px. */
const DF = 3.9
const PX = 400 / DF
const AVATAR_PX = 160
const CARD_PX = 330
/** Space above the photo inside the card's own glass capsule (see .tree-profile in the CSS). */
const CARD_TOP_PAD = 16
const CARD_Y = PROFILE_AVATAR_Y - (CARD_PX / 2 - CARD_TOP_PAD - AVATAR_PX / 2) / PX

const PANEL = { width: 1.95, bottom: 1.85, top: 5.45, lift: 0.2 }

/** Glass "screen" set into the front of the trunk, behind the profile card. */
function createPanelGeometry() {
  const segX = 24
  const segY = 32
  const pos: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  for (let j = 0; j <= segY; j++) {
    const v = j / segY
    const y = THREE.MathUtils.lerp(PANEL.bottom, PANEL.top, v)
    const r = trunkRadius(y) + PANEL.lift
    for (let i = 0; i <= segX; i++) {
      const u = i / segX
      const a = (u - 0.5) * (PANEL.width / r)
      pos.push(Math.sin(a) * r, y, Math.cos(a) * r)
      uv.push(u, v)
    }
  }
  for (let j = 0; j < segY; j++)
    for (let i = 0; i < segX; i++) {
      const a = j * (segX + 1) + i
      const b = a + segX + 1
      idx.push(a, a + 1, b, b, a + 1, b + 1)
    }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

function createPanelMaterial() {
  const aspect = (PANEL.top - PANEL.bottom) / PANEL.width
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 0 }, uAspect: { value: aspect } },
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; uniform float uTime; uniform float uOpacity; uniform float uAspect;
      float sdRound(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q,0.0)) + min(max(q.x,q.y),0.0) - r; }
      void main(){
        vec2 p = (vUv - 0.5) * vec2(1.0, uAspect);
        float d = sdRound(p, vec2(0.47, uAspect * 0.5 - 0.03), 0.42);
        float inside = 1.0 - smoothstep(0.0, 0.01, d);
        float border = exp(-abs(d) * 70.0);
        float halo = exp(-max(d, 0.0) * 18.0) * 0.18;
        vec3 deep = mix(vec3(0.05, 0.08, 0.2), vec3(0.12, 0.18, 0.36), vUv.y);
        float spine = exp(-abs(p.x) * 30.0) * (0.25 + 0.2 * sin(vUv.y * 9.0 - uTime * 1.6));
        vec3 col = deep + vec3(0.25, 0.75, 1.0) * spine * 0.6;
        vec3 glow = vec3(0.35, 0.85, 1.0) * (border * 2.6 + halo);
        float a = inside * 0.9 + border * 0.8 + halo;
        gl_FragColor = vec4((col * inside + glow) * uOpacity, clamp(a, 0.0, 1.0) * uOpacity);
      }`,
  })
}

export function TreeTrunk({ layout, employee }: { layout: TreeLayout; employee: Employee }) {
  const trunkMat = useMemo(() => createBarkMaterial({ veinCount: 2, twist: 0.25, flowScale: 2.2 }), [])
  const rootMat = useMemo(() => createBarkMaterial({ veinCount: 1, twist: 0, flowScale: 2, veinA: '#22d3ee', veinB: '#60a5fa' }), [])

  const core = useMemo(
    () => taperedTube(layout.trunkCore, 96, 36, (t) => trunkRadius(TRUNK_BASE + t * (TRUNK_TOP - TRUNK_BASE)) * 0.93, { roughness: 0.035, seed: 2, barkDensity: 0.7 }),
    [layout],
  )
  const strands = useMemo(() => layout.strands.map((s, i) => taperedTube(s.curve, 80, 14, s.radius, { roughness: 0.08, seed: i + 5, barkDensity: 1.2 })), [layout])
  const roots = useMemo(
    () => layout.roots.map((r, i) =>
        taperedTube(r.curve, 48, 14, (t) => THREE.MathUtils.lerp(r.radius[0], r.radius[1], Math.pow(t, 0.75)), { roughness: 0.1, seed: i + 41, barkDensity: 1.3 }),
      ),
    [layout],
  )
  const panelGeo = useMemo(createPanelGeometry, [])
  const panelMat = useMemo(createPanelMaterial, [])
  const spine = useMemo(() => {
    const pts: THREE.Vector3[] = []
    for (let y = 0.35; y <= 5.95; y += 0.25) pts.push(new THREE.Vector3(0, y, trunkRadius(y) + 0.14))
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 80, 0.035, 8, false)
  }, [])
  const spineMat = useMemo(
    () => new THREE.MeshBasicMaterial({ color: new THREE.Color('#7fe3ff').multiplyScalar(3), toneMapped: false, transparent: true, opacity: 0 }),
    [],
  )

  const ring = useRef<THREE.Mesh>(null)
  const ringMat = useRef<THREE.MeshBasicMaterial>(null)
  const card = useRef<HTMLDivElement>(null)
  const tmp = useMemo(() => new THREE.Vector3(), [])
  const cardVis = useRef(1)
  // Mount the CSS3D card only once R3F's event target is connected; mounting earlier makes
  // drei re-parent the portal and React 19 clears it during the deferred unmount.
  const connected = useThree((s) => !!s.events.connected)

  useFrame((state, dt) => {
    const time = state.clock.elapsedTime
    const t = introTime(time)
    trunkMat.userData.uniforms.uTime.value = time
    rootMat.userData.uniforms.uTime.value = time

    layout.roots.forEach((r, i) => setTubeGrowth(roots[i], easeOutCubic(phase(t, INTRO.roots, r.delay))))
    setTubeGrowth(core, easeOutCubic(phase(t, INTRO.trunk)))
    strands.forEach((g, i) => setTubeGrowth(g, easeOutCubic(phase(t, INTRO.trunk, i * 0.04))))

    const p = easeOutCubic(phase(t, INTRO.profile))
    panelMat.uniforms.uTime.value = time
    panelMat.uniforms.uOpacity.value = p
    spineMat.opacity = p * (0.75 + 0.25 * Math.sin(time * 1.7))
    if (ring.current && ringMat.current) {
      ring.current.scale.setScalar(0.7 + 0.3 * p)
      ringMat.current.opacity = p * (0.85 + 0.15 * Math.sin(time * 2))
    }
    if (card.current) {
      // Hide the profile card when orbiting behind the trunk or focusing a fruit.
      const wx = ring.current ? ring.current.getWorldPosition(tmp).x : 0
      const az = Math.atan2(state.camera.position.x - wx, state.camera.position.z)
      const facing = THREE.MathUtils.clamp(1 - (Math.abs(az) - 0.9) / 0.35, 0, 1)
      const focused = useTreeStore.getState().selectedId ? 0 : 1
      cardVis.current += (focused - cardVis.current) * (1 - Math.exp(-dt * 8))
      card.current.style.opacity = String(p * facing * cardVis.current)
      card.current.style.transform = `translateY(${(1 - p) * 18}px) scale(${0.92 + 0.08 * p})`
    }
  })

  const zAvatar = trunkRadius(PROFILE_AVATAR_Y) + PANEL.lift + 0.06

  return (
    <group>
      <mesh geometry={core} material={trunkMat} castShadow receiveShadow />
      {strands.map((g, i) => (
        <mesh key={i} geometry={g} material={trunkMat} castShadow receiveShadow />
      ))}
      {roots.map((g, i) => (
        <mesh key={i} geometry={g} material={rootMat} castShadow receiveShadow />
      ))}
      <mesh geometry={spine} material={spineMat} />
      {/* The glass capsule is drawn by the card itself, so it can never drift away from the photo and text
          on screens with other sizes, zoom or scaling. The 3D panel and ring stay hidden. */}
      <mesh geometry={panelGeo} material={panelMat} renderOrder={4} visible={false} />

      {/* glowing frame around the profile photo */}
      <mesh ref={ring} position={[0, PROFILE_AVATAR_Y, zAvatar - 0.02]} visible={false}>
        <torusGeometry args={[(AVATAR_PX / 2) / PX + 0.07, 0.04, 16, 120]} />
        <meshBasicMaterial ref={ringMat} color={new THREE.Color('#9be7ff').multiplyScalar(3.2)} toneMapped={false} transparent />
      </mesh>

      {connected && (
        <Html transform distanceFactor={DF} position={[0, CARD_Y, zAvatar + 0.02]} zIndexRange={[9, 0]} pointerEvents="none">
          <div ref={card} className="tree-profile" style={{ opacity: 0, height: CARD_PX }}>
            <div className="tree-profile__avatar">
              {employee.photoUrl ? (
                <img src={employee.photoUrl} alt="" />
              ) : (
                <span>{employee.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}</span>
              )}
            </div>
            <div className="tree-profile__name">{employee.name}</div>
            <div className="tree-profile__role">{employee.designation}</div>
            <div className={`tree-profile__status is-${employee.status}`}>
              <i /> {employee.status[0].toUpperCase() + employee.status.slice(1)}
            </div>
          </div>
        </Html>
      )}
    </group>
  )
}
