import { useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { MeshReflectorMaterial } from '@react-three/drei'
import * as THREE from 'three'
import { INTRO, easeOutCubic, introTime, phase } from './treeStore'
import { PLATFORM_TOP } from './treeLayout'

const glowColor = (hex: string, k: number) => new THREE.Color(hex).multiplyScalar(k)
const R_TOP = 5.7
const R_LOW = 6.35
const STRIPS = 28

/** Futuristic circular platform: reflective top, light strips on the rim, glowing rings. */
export function TreePlatform({ reflections = true }: { reflections?: boolean }) {
  const rings = useRef<THREE.Group>(null)
  const strips = useRef<THREE.InstancedMesh>(null)
  const ringMats = useMemo(
    () => [
      new THREE.MeshBasicMaterial({ color: glowColor('#7ee8ff', 3.4), toneMapped: false, transparent: true }),
      new THREE.MeshBasicMaterial({ color: glowColor('#a5b4fc', 2.2), toneMapped: false, transparent: true }),
      new THREE.MeshBasicMaterial({ color: glowColor('#ffb86b', 2.6), toneMapped: false, transparent: true }),
    ],
    [],
  )
  const stripMat = useMemo(() => new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false, transparent: true }), [])

  useLayoutEffect(() => {
    const s = strips.current
    if (!s) return
    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    for (let i = 0; i < STRIPS; i++) {
      const a = (i / STRIPS) * Math.PI * 2
      const warm = i % 3 === 1
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -a)
      m.compose(new THREE.Vector3(Math.cos(a) * (R_TOP + 0.07), 0.12, Math.sin(a) * (R_TOP + 0.07)), q, new THREE.Vector3(0.05, warm ? 0.09 : 0.07, warm ? 0.35 : 0.95))
      s.setMatrixAt(i, m)
      s.setColorAt(i, warm ? glowColor('#ffa94d', 4) : glowColor('#3fb6ff', 4.5))
    }
    s.instanceMatrix.needsUpdate = true
    if (s.instanceColor) s.instanceColor.needsUpdate = true
  }, [])

  useFrame((state) => {
    const t = introTime(state.clock.elapsedTime)
    const p = easeOutCubic(phase(t, INTRO.platform))
    const time = state.clock.elapsedTime
    ringMats[0].opacity = p * (0.85 + 0.15 * Math.sin(time * 1.6))
    ringMats[1].opacity = p * 0.75
    ringMats[2].opacity = p * (0.6 + 0.25 * Math.sin(time * 0.9 + 1))
    stripMat.opacity = p * (0.85 + 0.15 * Math.sin(time * 2.2))
    if (rings.current) rings.current.rotation.y = time * 0.05
  })

  return (
    <group>
      <mesh position={[0, -0.25, 0]} receiveShadow castShadow>
        <cylinderGeometry args={[R_LOW, R_LOW + 0.25, 0.36, 160]} />
        <meshPhysicalMaterial color="#c9d1e0" metalness={0.85} roughness={0.2} clearcoat={1} clearcoatRoughness={0.1} />
      </mesh>
      <mesh position={[0, 0.11, 0]} receiveShadow castShadow>
        <cylinderGeometry args={[R_TOP, R_TOP + 0.12, 0.36, 160]} />
        <meshPhysicalMaterial color="#e3e8f2" metalness={0.8} roughness={0.15} clearcoat={1} clearcoatRoughness={0.05} />
      </mesh>
      <mesh position={[0, PLATFORM_TOP - 0.005, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[R_TOP, 160]} />
        {reflections ? (
          <MeshReflectorMaterial
            resolution={1024}
            blur={[300, 80]}
            mixBlur={0.9}
            mixStrength={1.5}
            mirror={0.75}
            depthScale={0.6}
            minDepthThreshold={0.5}
            maxDepthThreshold={1.2}
            roughness={0.3}
            metalness={0.45}
            color="#dde3ee"
          />
        ) : (
          <meshPhysicalMaterial color="#e6ebf3" metalness={0.4} roughness={0.25} clearcoat={1} />
        )}
      </mesh>

      <group ref={rings}>
        <mesh position={[0, PLATFORM_TOP + 0.003, 0]} rotation={[-Math.PI / 2, 0, 0]} material={ringMats[0]}>
          <ringGeometry args={[R_TOP - 0.16, R_TOP - 0.07, 200]} />
        </mesh>
        <mesh position={[0, PLATFORM_TOP + 0.003, 0]} rotation={[-Math.PI / 2, 0, 0]} material={ringMats[1]}>
          <ringGeometry args={[4.3, 4.34, 200, 1, 0, Math.PI * 1.6]} />
        </mesh>
        <mesh position={[0, PLATFORM_TOP + 0.003, 0]} rotation={[-Math.PI / 2, 0, 0.8]} material={ringMats[2]}>
          <ringGeometry args={[5.2, 5.24, 200, 1, 0, Math.PI * 0.9]} />
        </mesh>
        <mesh position={[0, PLATFORM_TOP + 0.003, 0]} rotation={[-Math.PI / 2, 0, 3.6]} material={ringMats[0]}>
          <ringGeometry args={[5.2, 5.24, 200, 1, 0, Math.PI * 0.5]} />
        </mesh>
      </group>
      <instancedMesh ref={strips} args={[undefined, undefined, STRIPS]} material={stripMat}>
        <boxGeometry args={[1, 1, 1]} />
      </instancedMesh>
      <mesh position={[0, -0.42, 0]} rotation={[-Math.PI / 2, 0, 0]} material={ringMats[1]}>
        <ringGeometry args={[R_LOW + 0.26, R_LOW + 0.33, 200]} />
      </mesh>

      {/* floor: shadow catcher + faint concentric rings */}
      <mesh position={[0, -0.44, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[30, 64]} />
        <shadowMaterial transparent opacity={0.12} />
      </mesh>
      {[8.2, 9.6, 11.4].map((r, i) => (
        <mesh key={r} position={[0, -0.435, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[r, r + 0.035, 200]} />
          <meshBasicMaterial color={i === 0 ? '#9fdcff' : '#b9c6e4'} transparent opacity={0.55 - i * 0.12} />
        </mesh>
      ))}
    </group>
  )
}
