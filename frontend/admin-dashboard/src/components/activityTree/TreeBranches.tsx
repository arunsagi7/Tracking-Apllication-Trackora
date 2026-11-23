import { useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { taperedTube, setTubeGrowth } from './geometry/taperedTube'
import { createBarkMaterial, createFlowMaterial } from './materials/materials'
import { INTRO, easeOutCubic, introTime, phase, useTreeStore } from './treeStore'
import type { TreeLayout } from './treeLayout'

const lerpR = (r: [number, number]) => (t: number) => THREE.MathUtils.lerp(r[0], r[1], Math.pow(t, 0.85))

/** Limbs, foliage shoots, canopy branches and the trunk→fruit energy path. */
export function TreeBranches({ layout }: { layout: TreeLayout }) {
  const built = useMemo(
    () =>
      layout.branches.map((b) => ({
        layout: b,
        material: createBarkMaterial({ veinCount: 2, twist: 0.3, flowScale: 2.4 }),
        main: taperedTube(b.main, 96, 28, lerpR(b.mainRadius), { roughness: 0.07, seed: b.index + 3 }),
        shoots: b.shoots.map((s, j) => taperedTube(s.curve, 28, 10, lerpR(s.radius), { roughness: 0.06, seed: j + 11, barkDensity: 1.6 })),
        twigs: b.twigs.length
          ? mergeGeometries(b.twigs.map((tw) => taperedTube(tw.curve, 10, 6, lerpR(tw.radius), { barkDensity: 3 })), false)
          : null,
      })),
    [layout],
  )
  const canopyMat = useMemo(() => createBarkMaterial({ veinCount: 1, twist: 0.2, flowScale: 2, base: 0.7 }), [])
  // fine twigs: greener, less mirror-like so they read as living wood rather than chrome wires
  const twigMat = useMemo(() => {
    const m = createBarkMaterial({ veinCount: 1, twist: 0, flowScale: 3, base: 0.35, color: '#8f9f6c', rim: '#ffc98a' })
    m.metalness = 0.35
    m.roughness = 0.4
    return m
  }, [])
  const canopy = useMemo(
    () => layout.canopy.map((c, i) => taperedTube(c.curve, 40, 12, lerpR(c.radius), { roughness: 0.06, seed: i + 31, barkDensity: 1.4 })),
    [layout],
  )

  const flowMat = useMemo(() => createFlowMaterial(), [])
  const flowGeos = useMemo(() => {
    const map = new Map<string, THREE.BufferGeometry>()
    for (const m of layout.mangoes) map.set(m.id, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(m.flowPath), 240, 0.06, 8, false))
    return map
  }, [layout])
  const selectedId = useTreeStore((s) => s.selectedId)
  const flowGeo = selectedId ? flowGeos.get(selectedId) : undefined
  const reveal = useMemo(() => ({ id: '' as string | null, start: 0 }), [])

  useFrame((state, dt) => {
    const t = introTime(state.clock.elapsedTime)
    const time = state.clock.elapsedTime
    const { selectedId: sel, hoveredId: hov } = useTreeStore.getState()
    const focusId = sel ?? hov
    const focusLimb = focusId ? layout.mangoes.find((m) => m.id === focusId)?.limb : undefined
    const k = 1 - Math.exp(-dt * 6)

    built.forEach((b, i) => {
      const u = b.material.userData.uniforms
      u.uTime.value = time
      const target = focusLimb === b.layout.id ? (sel ? 1 : 0.6) : 0
      u.uHighlight.value += (target - u.uHighlight.value) * k
      const baseTarget = focusLimb && focusLimb !== b.layout.id ? 0.5 : 1
      u.uBase.value += (baseTarget - u.uBase.value) * k
      setTubeGrowth(b.main, easeOutCubic(phase(t, INTRO.branches, i * 0.12)))
      b.shoots.forEach((g, j) => setTubeGrowth(g, easeOutCubic(phase(t, INTRO.twigs, i * 0.08 + j * 0.05))))
      if (b.twigs) {
        const total = b.twigs.index!.count
        const p = easeOutCubic(phase(t, [INTRO.twigs[0] + 0.4, 1.2], i * 0.06))
        b.twigs.setDrawRange(0, Math.ceil((total * p) / 6) * 6)
      }
    })
    canopyMat.userData.uniforms.uTime.value = time
    twigMat.userData.uniforms.uTime.value = time
    layout.canopy.forEach((c, i) => setTubeGrowth(canopy[i], easeOutCubic(phase(t, INTRO.canopy, c.delay))))

    flowMat.uniforms.uTime.value = time
    if (reveal.id !== sel) {
      reveal.id = sel
      reveal.start = time
    }
    flowMat.uniforms.uReveal.value = easeOutCubic(sel ? Math.min(1, (time - reveal.start) / 0.9) : 0)
    flowMat.uniforms.uOpacity.value += ((sel ? 1 : 0) - flowMat.uniforms.uOpacity.value) * k
  })

  return (
    <group>
      {built.map((b) => (
        <group key={b.layout.id}>
          <mesh geometry={b.main} material={b.material} castShadow receiveShadow />
          {b.shoots.map((g, j) => (
            <mesh key={j} geometry={g} material={b.material} castShadow />
          ))}
          {b.twigs && <mesh geometry={b.twigs} material={twigMat} castShadow />}
        </group>
      ))}
      {canopy.map((g, i) => (
        <mesh key={i} geometry={g} material={canopyMat} castShadow />
      ))}
      {flowGeo && <mesh geometry={flowGeo} material={flowMat} renderOrder={5} />}
    </group>
  )
}
