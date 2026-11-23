import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { OrbitControls, PerspectiveCamera } from '@react-three/drei'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import * as THREE from 'three'
import { INTRO, easeInOutCubic, introTime, mangoWorld, phase, useTreeStore } from './treeStore'

type Mode = 'intro' | 'focus' | 'home' | 'free'
const DEBUG = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('debug')

export const CAMERA_FOV = 34
export const homeDistance = (aspect: number) => 23.6 * Math.max(1, 1.9 / aspect)

/**
 * Cinematic camera: entrance dolly, smooth focus on the selected mango,
 * glide back home on deselect, constrained orbit + zoom otherwise.
 */
export function TreeCamera() {
  const controls = useRef<OrbitControlsImpl>(null)
  const { camera, size } = useThree()
  const mode = useRef<Mode>('intro')
  const settle = useRef(0)

  const aspect = size.width / Math.max(1, size.height)
  const home = useMemo(() => {
    const dist = homeDistance(aspect)
    return { pos: new THREE.Vector3(0, 3.5, dist), target: new THREE.Vector3(0, 5.55, 0) }
  }, [aspect])
  const introFrom = useMemo(
    () => ({ pos: new THREE.Vector3(-6, 2.5, home.pos.z * 1.45), target: new THREE.Vector3(0, 3.2, 0) }),
    [home],
  )

  useEffect(
    () =>
      useTreeStore.subscribe((s, prev) => {
        if (s.introKey !== prev.introKey) {
          mode.current = 'intro'
          return
        }
        if (s.selectedId !== prev.selectedId) {
          mode.current = s.selectedId ? 'focus' : 'home'
          settle.current = 0
        }
      }),
    [],
  )

  const desiredPos = useMemo(() => new THREE.Vector3(), [])
  const desiredTarget = useMemo(() => new THREE.Vector3(), [])

  useFrame((state, dt) => {
    const c = controls.current
    if (!c) return
    if (DEBUG) (window as unknown as Record<string, unknown>).__trackora = { cam: camera.position.toArray(), tgt: c.target.toArray(), mode: mode.current, scene: state.scene }
    const t = introTime(state.clock.elapsedTime)

    if (mode.current === 'intro') {
      const p = easeInOutCubic(phase(t, INTRO.camera))
      camera.position.lerpVectors(introFrom.pos, home.pos, p)
      // gentle arc during the dolly
      camera.position.x += Math.sin(p * Math.PI) * 3.5
      c.target.lerpVectors(introFrom.target, home.target, p)
      if (p >= 1) mode.current = 'free'
    } else if (mode.current === 'focus' || mode.current === 'home') {
      const sel = useTreeStore.getState().selectedId
      const world = sel ? mangoWorld.get(sel) : undefined
      if (mode.current === 'focus' && world) {
        // keep the fruit left of centre so the detail panel doesn't cover it
        desiredTarget.copy(world).add(new THREE.Vector3(3.4, 0.2, 0))
        desiredPos.set(world.x * 0.4 + 3.4, world.y + 0.9, world.z + 20)
      } else {
        desiredTarget.copy(home.target)
        desiredPos.copy(home.pos)
      }
      const k = 1 - Math.exp(-dt * 2.6)
      camera.position.lerp(desiredPos, k)
      c.target.lerp(desiredTarget, k)
      settle.current += dt
      if (camera.position.distanceTo(desiredPos) < 0.02 || settle.current > 4) mode.current = 'free'
    }
    c.update()
  })

  return (
    <>
      <PerspectiveCamera makeDefault fov={CAMERA_FOV} near={0.1} far={220} position={introFrom.pos.toArray()} />
      <OrbitControls
        ref={controls}
        makeDefault
        enablePan={false}
        enableDamping
        dampingFactor={0.06}
        rotateSpeed={0.5}
        zoomSpeed={0.6}
        minDistance={6}
        maxDistance={36}
        minPolarAngle={1.0}
        maxPolarAngle={1.72}
        minAzimuthAngle={-1.1}
        maxAzimuthAngle={1.1}
        target={introFrom.target.toArray() as [number, number, number]}
        onStart={() => {
          if (mode.current !== 'intro') mode.current = 'free'
        }}
      />
    </>
  )
}
