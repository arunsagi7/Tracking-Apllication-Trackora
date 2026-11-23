import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { Sparkles } from '@react-three/drei'
import * as THREE from 'three'
import { INTRO, introTime, phase, useTreeStore } from './treeStore'
import { seeded, type TreeLayout } from './treeLayout'

/** Energy packets travelling from the trunk up each branch to the fruit. */
function EnergyFlow({ layout, perPath = 9 }: { layout: TreeLayout; perPath?: number }) {
  const points = useRef<THREE.Points>(null)
  const { particles, geometry } = useMemo(() => {
    const rnd = seeded(11)
    const particles = layout.mangoes.flatMap((_m, mi) =>
      Array.from({ length: perPath }, () => ({ path: mi, offset: rnd(), speed: 0.07 + rnd() * 0.06, size: 0.6 + rnd() * 0.8 })),
    )
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(particles.length * 3), 3))
    geometry.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(particles.map((p) => p.size)), 1))
    geometry.setAttribute('aAlong', new THREE.BufferAttribute(new Float32Array(particles.length), 1))
    geometry.setAttribute('aBoost', new THREE.BufferAttribute(new Float32Array(particles.length), 1))
    return { particles, geometry }
  }, [layout, perPath])

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) }, uOpacity: { value: 0 } },
        vertexShader: /* glsl */ `
          attribute float aSize; attribute float aAlong; attribute float aBoost;
          varying float vAlong; varying float vBoost;
          uniform float uPixelRatio;
          void main(){
            vAlong = aAlong; vBoost = aBoost;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = aSize * (1.0 + aBoost) * 34.0 * uPixelRatio / -mv.z;
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          varying float vAlong; varying float vBoost; uniform float uOpacity;
          void main(){
            float d = length(gl_PointCoord - 0.5);
            float a = smoothstep(0.5, 0.0, d);
            float core = smoothstep(0.18, 0.0, d);
            vec3 cyan = vec3(0.35, 0.95, 1.0); vec3 violet = vec3(0.7, 0.5, 1.0); vec3 gold = vec3(1.0, 0.8, 0.35);
            vec3 c = mix(cyan, violet, vAlong);
            c = mix(c, gold, smoothstep(0.85, 1.0, vAlong));
            c = c * (1.4 + 2.2 * vBoost) + core * 2.0;
            float fade = smoothstep(0.0, 0.06, vAlong) * (1.0 - smoothstep(0.94, 1.0, vAlong));
            gl_FragColor = vec4(c * a * fade * uOpacity, a * fade * uOpacity);
          }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    [],
  )

  useFrame((state) => {
    const time = state.clock.elapsedTime
    const t = introTime(time)
    material.uniforms.uOpacity.value = phase(t, [INTRO.twigs[0] + 0.6, 1.2])
    const { selectedId } = useTreeStore.getState()
    const pos = geometry.attributes.position as THREE.BufferAttribute
    const along = geometry.attributes.aAlong as THREE.BufferAttribute
    const boost = geometry.attributes.aBoost as THREE.BufferAttribute
    particles.forEach((p, i) => {
      const m = layout.mangoes[p.path]
      const sel = selectedId === m.id
      const f = (p.offset + time * p.speed * (sel ? 2.2 : 1)) % 1
      const path = m.flowPath
      const x = f * (path.length - 1)
      const i0 = Math.floor(x)
      const i1 = Math.min(path.length - 1, i0 + 1)
      const a = path[i0]
      const b = path[i1]
      const u = x - i0
      pos.setXYZ(i, a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u, a.z + (b.z - a.z) * u)
      along.setX(i, f)
      boost.setX(i, sel ? 0.9 : selectedId ? -0.35 : 0)
    })
    pos.needsUpdate = true
    along.needsUpdate = true
    boost.needsUpdate = true
  })

  return <points ref={points} geometry={geometry} material={material} frustumCulled={false} renderOrder={6} />
}

/** Halo rings floating above the canopy. */
function Halo() {
  const g = useRef<THREE.Group>(null)
  const mats = useMemo(
    () => [
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#8fd3ff').multiplyScalar(3.4), toneMapped: false, transparent: true, opacity: 0 }),
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#c4b5fd').multiplyScalar(2), toneMapped: false, transparent: true, opacity: 0 }),
    ],
    [],
  )
  useFrame((state) => {
    const t = introTime(state.clock.elapsedTime)
    const p = phase(t, [INTRO.leaves[0] + 0.8, 1.5])
    mats[0].opacity = p * 0.9
    mats[1].opacity = p * 0.6
    if (g.current) {
      g.current.rotation.y = state.clock.elapsedTime * 0.12
      g.current.position.y = 11.05 + Math.sin(state.clock.elapsedTime * 0.6) * 0.08
    }
  })
  return (
    <group ref={g} position={[0, 11.05, -0.4]} rotation={[0.1, 0, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} material={mats[0]}>
        <torusGeometry args={[5.25, 0.055, 16, 240]} />
      </mesh>
      <mesh rotation={[-Math.PI / 2 + 0.05, 0, 0]} position={[0, 0.35, 0]} material={mats[1]}>
        <torusGeometry args={[4.75, 0.022, 12, 240]} />
      </mesh>
    </group>
  )
}

export function TreeParticles({ layout, quality = 1 }: { layout: TreeLayout; quality?: number }) {
  return (
    <group>
      <EnergyFlow layout={layout} perPath={Math.round(9 * quality)} />
      <Halo />
      <Sparkles count={Math.round(70 * quality)} scale={[17, 12, 8]} position={[0, 6.5, 0]} size={3.2} speed={0.25} opacity={0.75} color="#ffd88a" noise={0.6} />
      <Sparkles count={Math.round(50 * quality)} scale={[18, 13, 9]} position={[0, 6.5, 0]} size={2.4} speed={0.2} opacity={0.6} color="#8fe3ff" noise={0.8} />
    </group>
  )
}
