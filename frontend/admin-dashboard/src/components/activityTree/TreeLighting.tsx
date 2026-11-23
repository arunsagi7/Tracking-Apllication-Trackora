import { Environment, Lightformer } from '@react-three/drei'
import { useMemo } from 'react'
import * as THREE from 'three'
import { createBackdropMaterial } from './materials/materials'

/** Studio lighting + procedural environment (no HDR downloads). */
export function TreeLighting({ shadows = true }: { shadows?: boolean }) {
  const backdrop = useMemo(() => createBackdropMaterial(), [])
  return (
    <>
      <mesh material={backdrop} renderOrder={-1}>
        <sphereGeometry args={[90, 32, 16]} />
      </mesh>

      <hemisphereLight args={['#f6f7ff', '#c8cedc', 0.85]} />
      <directionalLight
        position={[7, 15, 9]}
        intensity={2.4}
        color="#fffaf0"
        castShadow={shadows}
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.035}
        shadow-camera-left={-10}
        shadow-camera-right={10}
        shadow-camera-top={13}
        shadow-camera-bottom={-4}
        shadow-camera-near={1}
        shadow-camera-far={45}
      />
      <directionalLight position={[-9, 6, 5]} intensity={0.7} color="#a5e4ff" />
      <directionalLight position={[2, 9, -12]} intensity={1.4} color="#ffd8a0" />
      {/* warm canopy glow that lights the fruit from within the tree */}
      <pointLight position={[0, 7.4, -0.6]} intensity={12} distance={12} decay={1.6} color="#ffc56b" />
      <pointLight position={[-4.5, 5.2, 3]} intensity={6} distance={7} decay={1.8} color="#ffd27a" />
      <pointLight position={[4.5, 5.2, 3]} intensity={6} distance={7} decay={1.8} color="#ffd27a" />
      <pointLight position={[0, 1.4, 3]} intensity={3} distance={6} decay={1.8} color="#7dd3fc" />

      <Environment resolution={256} frames={1}>
        <color attach="background" args={['#5d6680']} />
        <Lightformer form="rect" intensity={3.2} position={[0, 12, 4]} rotation-x={Math.PI / 2} scale={[24, 10, 1]} color="#ffffff" />
        <Lightformer form="rect" intensity={2} position={[-10, 4, 4]} rotation-y={Math.PI / 2} scale={[10, 6, 1]} color="#bfe9ff" />
        <Lightformer form="rect" intensity={1.6} position={[10, 4, 2]} rotation-y={-Math.PI / 2} scale={[10, 6, 1]} color="#e3d4ff" />
        <Lightformer form="ring" intensity={2.4} position={[0, 3, 12]} scale={6} color="#ffffff" />
        <Lightformer form="rect" intensity={1.2} position={[0, -4, 0]} rotation-x={-Math.PI / 2} scale={[20, 20, 1]} color={new THREE.Color('#f2e6d0')} />
      </Environment>
    </>
  )
}
