import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, type ThreeEvent } from '@react-three/fiber'
import { Html } from '@react-three/drei'
import * as THREE from 'three'
import { createCurvedPlane, createLeafGeometry } from './geometry/organicGeometry'
import { createGlowMaterial } from './materials/materials'
import { getLeafTextures } from './materials/textures'
import { drawMangoBadge, loadLogo } from './logos'
import { AppIcon } from './AppIcon'
import { INTRO, easeOutBack, introTime, mangoWorld, phase, useTreeStore } from './treeStore'
import { MANGO_HALF_HEIGHT, type MangoLayout } from './treeLayout'

interface Props {
  node: MangoLayout
  geometry: THREE.BufferGeometry
  order: number
}

function createStem(length: number) {
  const c = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.04, -length * 0.5, 0.01),
    new THREE.Vector3(0, -length - 0.08, 0),
  ])
  return new THREE.TubeGeometry(c, 16, 0.026, 6, false)
}
const stemMaterial = new THREE.MeshStandardMaterial({ color: '#7d8a3c', roughness: 0.5, metalness: 0.15 })
const leafGeometry = createLeafGeometry(0.62, 0.24)
const leafMaterial = new THREE.MeshPhysicalMaterial({
  color: '#5fae45',
  map: getLeafTextures().map,
  normalMap: getLeafTextures().normalMap,
  roughness: 0.32,
  side: THREE.DoubleSide,
  iridescence: 0.9,
  iridescenceIOR: 1.3,
  clearcoat: 0.6,
  sheen: 0.5,
  sheenColor: new THREE.Color('#c6b8ff'),
})
const badgeGeometry = createCurvedPlane(1.0, 1.25, 0.36)

export const MangoNode = memo(function MangoNode({ node, geometry, order }: Props) {
  const { app } = node.datum
  const pivot = useRef<THREE.Group>(null)
  const body = useRef<THREE.Group>(null)
  const [hovered, setHoveredLocal] = useState(false)
  const isSelected = useTreeStore((s) => s.selectedId === app.id)

  const material = useMemo(
    () =>
      new THREE.MeshPhysicalMaterial({
        vertexColors: true,
        roughness: 0.05,
        metalness: 0,
        transmission: 0.32,
        thickness: 1.1,
        ior: 1.42,
        attenuationColor: new THREE.Color('#ffc23a'),
        attenuationDistance: 1.4,
        clearcoat: 1,
        clearcoatRoughness: 0.04,
        emissive: new THREE.Color('#ffd23f'),
        emissiveIntensity: 0.2,
        sheen: 0.3,
        sheenColor: new THREE.Color('#fff2c0'),
        envMapIntensity: 1.5,
      }),
    [],
  )
  const glow = useMemo(() => createGlowMaterial(app.status === 'active' ? '#ffe08a' : '#fff0c2'), [app.status])
  const outline = useMemo(() => createGlowMaterial('#fff6d0'), [])
  const stem = useMemo(() => createStem(node.stemLength), [node.stemLength])
  const leafSide = node.index % 2 ? 1 : -1

  const { texture, canvas } = useMemo(() => {
    const canvas = document.createElement('canvas')
    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 8
    return { texture, canvas }
  }, [])

  useEffect(() => {
    let alive = true
    drawMangoBadge(canvas, app, null)
    texture.needsUpdate = true
    Promise.all([loadLogo(app), document.fonts?.ready]).then(([img]) => {
      if (!alive) return
      drawMangoBadge(canvas, app, img)
      texture.needsUpdate = true
    })
    return () => {
      alive = false
    }
  }, [app, canvas, texture])

  useEffect(
    () => () => {
      material.dispose()
      glow.dispose()
      outline.dispose()
      texture.dispose()
    },
    [material, glow, outline, texture],
  )

  const phaseSeed = useMemo(() => node.index * 1.618, [node.index])
  const anim = useRef({ hover: 0, select: 0 })
  const tmp = useMemo(() => ({ v: new THREE.Vector3(), q: new THREE.Quaternion(), e: new THREE.Euler() }), [])

  useFrame((state, dt) => {
    if (!pivot.current || !body.current) return
    const time = state.clock.elapsedTime
    const t = introTime(time)
    const { hoveredId, selectedId } = useTreeStore.getState()
    const isHover = hoveredId === app.id
    const isSel = selectedId === app.id
    const k = 1 - Math.exp(-dt * 8)
    anim.current.hover += ((isHover ? 1 : 0) - anim.current.hover) * k
    anim.current.select += ((isSel ? 1 : 0) - anim.current.select) * k
    const dim = selectedId && !isSel ? 1 : 0

    // entrance
    const p = phase(t, INTRO.mangoes, order * 0.09)
    const appear = p <= 0 ? 0 : easeOutBack(p)

    // natural hanging swing
    const sway = 1 - anim.current.select * 0.7
    pivot.current.rotation.z = (Math.sin(time * 0.9 + phaseSeed) * 0.045 + Math.sin(time * 1.7 + phaseSeed * 2) * 0.012) * sway
    pivot.current.rotation.x = Math.sin(time * 0.7 + phaseSeed * 1.3) * 0.03 * sway
    pivot.current.position.set(node.stemTop.x, node.stemTop.y + Math.sin(time * 1.1 + phaseSeed) * 0.025, node.stemTop.z)

    const s = node.scale * appear * (1 + 0.12 * anim.current.hover + 0.06 * anim.current.select)
    body.current.scale.setScalar(Math.max(0.0001, s))

    // turn the label gently toward the camera (yaw only)
    body.current.getWorldPosition(tmp.v)
    const yaw = Math.atan2(state.camera.position.x - tmp.v.x, state.camera.position.z - tmp.v.z)
    const local = yaw - pivot.current.rotation.y
    body.current.rotation.y += (THREE.MathUtils.clamp(local, -0.9, 0.9) * 0.85 - body.current.rotation.y) * (1 - Math.exp(-dt * 3))
    mangoWorld.set(app.id, tmp.v.clone())

    // glow & pulse
    const pulse = app.status === 'active' ? 0.5 + 0.5 * Math.sin(time * 2.4 + phaseSeed) : 0
    glow.uniforms.uIntensity.value = (0.55 + 0.4 * pulse + 1.4 * anim.current.hover + 1.6 * anim.current.select) * appear * (1 - dim * 0.5)
    outline.uniforms.uIntensity.value = (0.3 + 1.8 * anim.current.select + 0.8 * anim.current.hover) * appear
    material.emissiveIntensity = 0.18 + 0.16 * pulse + 0.25 * anim.current.hover + 0.35 * anim.current.select - dim * 0.08
  })

  const onOver = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation()
    setHoveredLocal(true)
    useTreeStore.getState().setHovered(app.id)
    document.body.style.cursor = 'pointer'
  }
  const onOut = () => {
    setHoveredLocal(false)
    if (useTreeStore.getState().hoveredId === app.id) useTreeStore.getState().setHovered(null)
    document.body.style.cursor = ''
  }
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation()
    const s = useTreeStore.getState()
    s.select(s.selectedId === app.id ? null : app.id)
  }

  return (
    <group ref={pivot} position={node.stemTop}>
      <mesh geometry={stem} material={stemMaterial} castShadow />
      <group position={[0, -node.stemLength - MANGO_HALF_HEIGHT * node.scale + 0.02, 0]}>
        <group ref={body} scale={0.0001}>
          <mesh
            geometry={geometry}
            material={material}
            castShadow
            onPointerOver={onOver}
            onPointerOut={onOut}
            onClick={onClick}
          />
          <mesh
            geometry={leafGeometry}
            material={leafMaterial}
            position={[-0.04, 0.68, 0.02]}
            rotation={[-0.35, leafSide * 0.25, leafSide * -1.05]}
            scale={1.55}
            castShadow
          />
          <mesh geometry={geometry} material={glow} scale={1.045} renderOrder={2} />
          <mesh geometry={geometry} material={outline} scale={1.09} renderOrder={1} />
          <mesh geometry={badgeGeometry} position={[0.03, -0.02, 0.66]} renderOrder={3}>
            <meshBasicMaterial map={texture} transparent depthWrite={false} toneMapped={false} polygonOffset polygonOffsetFactor={-2} />
          </mesh>
        </group>
      </group>
      {hovered && !isSelected && (
        <Html position={[0.75 * node.scale + 0.2, -node.stemLength - 0.6 * node.scale, 0.6]} zIndexRange={[40, 30]} pointerEvents="none">
          <div className="mango-tooltip">
            <AppIcon app={app} size={28} />
            <div>
              <div className="mango-tooltip__name">{app.name}</div>
              <div className="mango-tooltip__meta">
                {app.usage} · {app.category}
              </div>
            </div>
          </div>
        </Html>
      )}
    </group>
  )
})
