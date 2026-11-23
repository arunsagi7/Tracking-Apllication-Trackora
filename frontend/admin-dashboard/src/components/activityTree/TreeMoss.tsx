import { useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { INTRO, easeOutCubic, introTime, phase } from './treeStore'
import { PLATFORM_TOP, seeded } from './treeLayout'

/** Grass blades and moss cushions around the roots. */
export function TreeMoss({ blades = 1500, clumps = 260 }: { blades?: number; clumps?: number }) {
  const bladeRef = useRef<THREE.InstancedMesh>(null)
  const clumpRef = useRef<THREE.InstancedMesh>(null)
  const group = useRef<THREE.Group>(null)

  const bladeGeo = useMemo(() => {
    const g = new THREE.ConeGeometry(0.03, 0.26, 3, 4)
    g.translate(0, 0.13, 0)
    const p = g.attributes.position as THREE.BufferAttribute
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) / 0.26
      p.setX(i, p.getX(i) + y * y * 0.08)
    }
    g.computeVertexNormals()
    return g
  }, [])
  const clumpGeo = useMemo(() => {
    const g = new THREE.IcosahedronGeometry(0.3, 2)
    g.scale(1, 0.42, 1)
    return g
  }, [])
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0 }), [])
  const clumpMat = useMemo(() => new THREE.MeshStandardMaterial({ roughness: 0.95, color: '#ffffff' }), [])

  useLayoutEffect(() => {
    const rnd = seeded(91)
    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const e = new THREE.Euler()
    const greens = ['#4e8f2e', '#5ea33a', '#73b545', '#3f7d2a', '#8cc55a'].map((c) => new THREE.Color(c))
    const ringPos = (min: number, max: number) => {
      const a = rnd() * Math.PI * 2
      const r = min + Math.sqrt(rnd()) * (max - min)
      return new THREE.Vector3(Math.cos(a) * r, PLATFORM_TOP - 0.02, Math.sin(a) * r)
    }
    const b = bladeRef.current
    if (b) {
      for (let i = 0; i < blades; i++) {
        const p = ringPos(1.25, 3.6)
        e.set((rnd() - 0.5) * 0.6, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.6)
        q.setFromEuler(e)
        const s = 0.6 + rnd() * 0.9
        m.compose(p, q, new THREE.Vector3(s, s * (0.7 + rnd() * 0.7), s))
        b.setMatrixAt(i, m)
        b.setColorAt(i, greens[Math.floor(rnd() * greens.length)])
      }
      b.instanceMatrix.needsUpdate = true
      if (b.instanceColor) b.instanceColor.needsUpdate = true
    }
    const c = clumpRef.current
    if (c) {
      for (let i = 0; i < clumps; i++) {
        const p = ringPos(0.95, 3.3)
        q.setFromEuler(e.set(0, rnd() * Math.PI, 0))
        const s = 0.8 + rnd() * 1.3
        m.compose(p, q, new THREE.Vector3(s, s, s))
        c.setMatrixAt(i, m)
        c.setColorAt(i, greens[Math.floor(rnd() * 4)].clone().multiplyScalar(0.8))
      }
      c.instanceMatrix.needsUpdate = true
      if (c.instanceColor) c.instanceColor.needsUpdate = true
    }
  }, [blades, clumps])

  useFrame((state) => {
    const p = easeOutCubic(phase(introTime(state.clock.elapsedTime), [INTRO.roots[0] + 0.6, 1.2]))
    if (group.current) group.current.scale.set(1, Math.max(0.001, p), 1)
  })

  return (
    <group ref={group}>
      <instancedMesh ref={bladeRef} args={[bladeGeo, mat, blades]} receiveShadow castShadow />
      <instancedMesh ref={clumpRef} args={[clumpGeo, clumpMat, clumps]} receiveShadow />
    </group>
  )
}
