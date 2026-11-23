import { useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { createLeafGeometry } from './geometry/organicGeometry'
import { leafUniforms, patchLeafMaterial } from './materials/materials'
import { getLeafTextures } from './materials/textures'
import { INTRO, introTime } from './treeStore'
import { seeded, type TreeLayout } from './treeLayout'

const PALETTE = ['#2c7424', '#378630', '#44963a', '#55a845', '#68b84f', '#88c95e', '#33866a', '#76bcb2', '#97a3e6', '#bba2ec']
const WEIGHTS = [8, 14, 16, 14, 10, 5, 4, 3, 1.2, 0.8]

interface LeafInstance {
  matrix: THREE.Matrix4
  color: THREE.Color
}

const YOUNG = ['#9e4a2a', '#b3613a', '#c47e4c', '#a8683f']

function buildLeaves(layout: TreeLayout, density: number): LeafInstance[] {
  const rnd = seeded(42)
  const out: LeafInstance[] = []
  const up = new THREE.Vector3(0, 1, 0)
  const q = new THREE.Quaternion()
  const roll = new THREE.Quaternion()
  const canopyCenter = new THREE.Vector3(0, 8.0, -1.3)
  const totalW = WEIGHTS.reduce((a, b) => a + b, 0)
  const pickColor = (y: number) => {
    let r = rnd() * totalW
    let i = 0
    while (r > WEIGHTS[i] && i < WEIGHTS.length - 1) r -= WEIGHTS[i++]
    const c = new THREE.Color(PALETTE[i])
    c.lerp(new THREE.Color('#d8f08a'), THREE.MathUtils.clamp((y - 9) / 3, 0, 0.3) * rnd())
    return c
  }

  const blocked = (p: THREE.Vector3) => {
    if (p.y < 5.2) return true
    if (Math.abs(p.x) < 1.5 && p.y < 6.2 && p.z > -0.6) return true
    for (const m of layout.mangoes) {
      const dx = p.x - m.center.x
      const dy = p.y - m.center.y
      const dz = p.z - m.center.z
      if (Math.abs(dx) < 0.72 * m.scale + 0.15 && dy > -0.95 * m.scale && dy < 0.95 * m.scale + 0.25 && dz > -1.1) return true
      if (Math.abs(dx) < 0.3 && dy > 0 && p.y < m.stemTop.y + 0.1 && dz > -0.8) return true
    }
    return false
  }

  const perp = new THREE.Vector3()
  const leafDir = new THREE.Vector3()
  const face = new THREE.Vector3()
  const want = new THREE.Vector3()
  const tip = new THREE.Vector3()

  /** Whorl of leaves radiating from a twig tip, blades turned toward the light. */
  const rosette = (pos: THREE.Vector3, dir: THREE.Vector3, size: number, count: number) => {
    perp.set(0, 0, 1).cross(dir)
    if (perp.lengthSq() < 1e-4) perp.set(1, 0, 0)
    perp.normalize()
    const young = rnd() < 0.12
    for (let k = 0; k < count; k++) {
      const isYoung = young && k < 2
      const az = (k / count) * Math.PI * 2 + rnd() * 0.6
      const cone = isYoung ? 0.25 + rnd() * 0.2 : 0.75 + rnd() * 0.55
      leafDir.copy(dir).applyAxisAngle(perp, cone).applyAxisAngle(dir, az)
      leafDir.y -= isYoung ? 0 : 0.25 + rnd() * 0.25 // droop
      leafDir.normalize()
      const sc = size * (isYoung ? 0.55 + rnd() * 0.15 : 0.85 + rnd() * 0.35) * 1.55
      // reject if the blade would cover a fruit (test base and tip)
      tip.copy(pos).addScaledVector(leafDir, 0.62 * sc)
      if (blocked(pos) || blocked(tip)) continue
      q.setFromUnitVectors(up, leafDir)
      // roll so the leaf face (+Z) points as close to the sky as possible
      face.set(0, 0, 1).applyQuaternion(q)
      want.copy(up).addScaledVector(leafDir, -up.dot(leafDir))
      if (want.lengthSq() > 1e-4) {
        want.normalize()
        let ang = Math.acos(THREE.MathUtils.clamp(face.dot(want), -1, 1))
        if (face.clone().cross(want).dot(leafDir) < 0) ang = -ang
        roll.setFromAxisAngle(leafDir, ang + (rnd() - 0.5) * 1.1)
        q.premultiply(roll)
      }
      const color = isYoung ? new THREE.Color(YOUNG[Math.floor(rnd() * YOUNG.length)]) : pickColor(pos.y)
      out.push({ matrix: new THREE.Matrix4().compose(pos.clone(), q.clone(), new THREE.Vector3(sc, sc, sc)), color })
    }
  }

  for (const r of layout.rosettes) rosette(r.pos, r.dir, r.size, Math.round((9 + rnd() * 3) * density))

  // fill the dome with extra rosettes so the crown reads as dense foliage
  const fill = Math.round(330 * density)
  const p = new THREE.Vector3()
  const d = new THREE.Vector3()
  for (let i = 0; i < fill; i++) {
    const th = rnd() * Math.PI * 2
    const ph = Math.acos(2 * rnd() - 1)
    const r = 0.65 + 0.35 * Math.cbrt(rnd())
    p.set(
      Math.sin(ph) * Math.cos(th) * 7.9 * r,
      Math.abs(Math.cos(ph)) * 3.25 * r * (Math.cos(ph) > 0 ? 1 : 0.55),
      Math.sin(ph) * Math.sin(th) * 2.6 * r,
    ).add(canopyCenter)
    if (p.z > 1.6) continue
    d.copy(p).sub(canopyCenter).normalize().add(new THREE.Vector3(0, 0.5, 0.1)).normalize()
    rosette(p.clone(), d.clone(), 0.95 + rnd() * 0.25, 6 + Math.floor(rnd() * 3))
  }
  return out
}

export function TreeLeaves({ layout, density = 1 }: { layout: TreeLayout; density?: number }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const leaves = useMemo(() => buildLeaves(layout, density), [layout, density])
  const geometry = useMemo(() => createLeafGeometry(0.62, 0.3), [])
  const material = useMemo(
    () =>
      patchLeafMaterial(
        new THREE.MeshPhysicalMaterial({
          map: getLeafTextures().map,
          normalMap: getLeafTextures().normalMap,
          normalScale: new THREE.Vector2(1.1, 1.1),
          roughness: 0.38,
          metalness: 0.05,
          side: THREE.DoubleSide,
          iridescence: 0.55,
          iridescenceIOR: 1.32,
          iridescenceThicknessMinimum: 260,
          iridescenceThicknessMaximum: 640,
          sheen: 0.6,
          sheenColor: new THREE.Color('#c9b8ff'),
          sheenRoughness: 0.4,
          clearcoat: 0.35,
          clearcoatRoughness: 0.3,
          envMapIntensity: 1.1,
        }),
        'leaf-v2',
      ),
    [],
  )
  const depthMaterial = useMemo(
    () => patchLeafMaterial(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), 'leaf-depth-v1'),
    [],
  )

  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    leaves.forEach((l, i) => {
      mesh.setMatrixAt(i, l.matrix)
      mesh.setColorAt(i, l.color)
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [leaves])

  useFrame((state) => {
    const t = introTime(state.clock.elapsedTime)
    leafUniforms.uTime.value = state.clock.elapsedTime
    leafUniforms.uGrow.value = Math.min(1.2, Math.max(0, (t - INTRO.leaves[0]) / INTRO.leaves[1]) * 1.2)
  })

  return (
    <instancedMesh
      ref={ref}
      args={[geometry, material, leaves.length]}
      customDepthMaterial={depthMaterial}
      castShadow
      receiveShadow
      frustumCulled={false}
    />
  )
}
