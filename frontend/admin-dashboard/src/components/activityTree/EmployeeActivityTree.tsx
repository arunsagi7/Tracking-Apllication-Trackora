import { Suspense, useMemo, useState } from 'react'
import { Canvas, useThree } from '@react-three/fiber'
import { Bloom, EffectComposer, N8AO, ToneMapping, Vignette } from '@react-three/postprocessing'
import { ToneMappingMode } from 'postprocessing'
import * as THREE from 'three'
import type { ActivitySnapshot } from './data/types'
import { toTreeData } from './activityData'
import { computeTreeLayout } from './treeLayout'
import { createSanitizePass } from './materials/sanitizePass'
import { createMangoGeometry } from './geometry/organicGeometry'
import { TreeTrunk } from './TreeTrunk'
import { TreeBranches } from './TreeBranches'
import { TreeLeaves } from './TreeLeaves'
import { MangoNode } from './MangoNode'
import { TreeLighting } from './TreeLighting'
import { TreeParticles } from './TreeParticles'
import { TreePlatform } from './TreePlatform'
import { TreeMoss } from './TreeMoss'
import { CAMERA_FOV, TreeCamera, homeDistance } from './TreeCamera'
import { ActivityPopup } from './ActivityPopup'
import { useTreeStore } from './treeStore'
import './EmployeeActivityTree.css'

export interface EmployeeActivityTreeProps {
  snapshot: ActivitySnapshot
  /** Shift the tree horizontally (px) to centre it between overlay panels. */
  viewOffsetX?: number
  /** Distance (px) of the detail popup from the right edge of the canvas. */
  popupRight?: number
  className?: string
  /** Show the Reset view / Replay growth buttons. */
  showControls?: boolean
}

function initialQuality(): number {
  if (typeof window === 'undefined') return 1
  const q = new URLSearchParams(window.location.search).get('quality')
  if (q === 'low') return 0.6
  if (q === 'high') return 1
  const cores = navigator.hardwareConcurrency ?? 8
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8
  return cores <= 4 || mem <= 4 ? 0.6 : 1
}

function Scene({ snapshot, viewOffsetX, quality }: { snapshot: ActivitySnapshot; viewOffsetX: number; quality: number }) {
  // Geometry depends only on which apps exist and their relative usage.
  const signature = snapshot.applications.map((a) => `${a.id}:${a.usage}:${a.category}`).join('|')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const layout = useMemo(() => computeTreeLayout(toTreeData(snapshot)), [signature])
  const mangoGeometry = useMemo(() => createMangoGeometry(), [])
  const sanitize = useMemo(() => createSanitizePass(), [])
  const high = quality > 0.75
  // Shift the world (not the projection) so CSS3D overlays stay aligned with the 3D scene.
  const size = useThree((s) => s.size)
  const aspect = size.width / Math.max(1, size.height)
  const worldPerPx = (2 * homeDistance(aspect) * Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2))) / Math.max(1, size.height)
  const shiftX = -viewOffsetX * worldPerPx

  return (
    <>
      <TreeCamera />
      <TreeLighting shadows />
      <group position-x={shiftX}>
      <TreePlatform reflections={high} />
      <group>
        <TreeMoss blades={high ? 900 : 500} clumps={high ? 480 : 260} />
        <TreeTrunk layout={layout} employee={snapshot.employee} />
        <TreeBranches layout={layout} />
        <TreeLeaves layout={layout} density={high ? 1 : 0.7} />
        {layout.mangoes.map((m, i) => (
          <MangoNode key={m.id} node={m} geometry={mangoGeometry} order={i} />
        ))}
      </group>
      <TreeParticles layout={layout} quality={high ? 1 : 0.6} />
      </group>

      <EffectComposer multisampling={high ? 4 : 0} enableNormalPass={false}>
        {high ? <N8AO halfRes aoRadius={1.2} intensity={2.2} distanceFalloff={0.6} color={new THREE.Color('#2a2f45')} /> : null}
        <primitive object={sanitize} />
        <Bloom mipmapBlur intensity={1.05} luminanceThreshold={1.2} luminanceSmoothing={0.25} radius={0.75} />
        <ToneMapping mode={ToneMappingMode.NEUTRAL} />
        <Vignette offset={0.4} darkness={0.12} />
      </EffectComposer>
    </>
  )
}

export function EmployeeActivityTree({ snapshot, viewOffsetX = 0, popupRight = 24, className, showControls = false }: EmployeeActivityTreeProps) {
  // Quality and DPR are chosen once: changing post-processing or pixel ratio mid-session
  // forces the composer to rebuild its buffers. `?quality=low|high` overrides the heuristic.
  const [quality] = useState(initialQuality)
  const [dpr] = useState(() => Math.min(window.devicePixelRatio || 1, quality > 0.75 ? 1.75 : 1.25))
  const replay = useTreeStore((s) => s.replayIntro)
  const select = useTreeStore((s) => s.select)

  return (
    <div className={`eat-root ${className ?? ''}`}>
      <Canvas
        shadows
        dpr={dpr}
        gl={{ antialias: false, powerPreference: 'high-performance', stencil: false }}
        onPointerMissed={() => select(null)}
        onCreated={({ gl }) => {
          gl.toneMapping = THREE.NoToneMapping
        }}
      >
          <Suspense fallback={null}>
            <Scene snapshot={snapshot} viewOffsetX={viewOffsetX} quality={quality} />
          </Suspense>
      </Canvas>

      <ActivityPopup snapshot={snapshot} right={popupRight} />

      {showControls && (
      <div className="eat-controls" style={{ right: popupRight }}>
        <button onClick={() => select(null)} title="Reset view">
          ⟲ Reset view
        </button>
        <button onClick={replay} title="Replay growth animation">
          ✦ Replay growth
        </button>
      </div>
      )}
    </div>
  )
}

export default EmployeeActivityTree
