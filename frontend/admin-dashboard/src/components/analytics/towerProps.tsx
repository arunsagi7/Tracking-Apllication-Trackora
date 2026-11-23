import { onRight, pts, shade, type Pt } from '@/components/analytics/towerGeometry'

/**
 * Small isometric scenes that stand on the tower's layers (desk, monitors, plant, coffee ...), drawn as SVG.
 * World coordinates on a slab's top: x, y in [0, size], z up. Screen: sx = cx + x - y, sy = y0 + (x + y) / 2 - z.
 */

/** A lit box: top lightest, left face (facing +y) mid, right face (facing +x) darkest. */
export function Box({ P, x, y, z, w, d, h, color, edge = true }: {
  P: Pt; x: number; y: number; z: number; w: number; d: number; h: number; color: string; edge?: boolean
}) {
  const top = [P(x, y, z + h), P(x + w, y, z + h), P(x + w, y + d, z + h), P(x, y + d, z + h)]
  const left = [P(x, y + d, z + h), P(x + w, y + d, z + h), P(x + w, y + d, z), P(x, y + d, z)]
  const right = [P(x + w, y, z + h), P(x + w, y + d, z + h), P(x + w, y + d, z), P(x + w, y, z)]
  return (
    <g>
      <polygon points={pts(left)} fill={shade(color, -0.08)} />
      <polygon points={pts(right)} fill={shade(color, -0.3)} />
      <polygon points={pts(top)} fill={shade(color, 0.14)} />
      {edge && <polyline points={pts([P(x, y + d, z + h), P(x + w, y + d, z + h), P(x + w, y, z + h)])} fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth="0.8" />}
    </g>
  )
}

/** Soft contact shadow on the surface under an object. */
export function Shadow({ P, x, y, w, d, opacity = 0.28 }: { P: Pt; x: number; y: number; w: number; d: number; opacity?: number }) {
  const [cx, cy] = P(x + w / 2, y + d / 2, 0)
  return <ellipse cx={cx} cy={cy + 2} rx={(w + d) * 0.62} ry={(w + d) * 0.3} fill="#5A1A05" opacity={opacity} filter="url(#pt-blur)" />
}

function Desk({ P, x, y, w, d, h = 22 }: { P: Pt; x: number; y: number; w: number; d: number; h?: number }) {
  const leg = (lx: number, ly: number) => <Box P={P} x={lx} y={ly} z={0} w={3} d={3} h={h - 4} color="#8A5A34" edge={false} />
  return (
    <g>
      <Shadow P={P} x={x} y={y} w={w} d={d} opacity={0.22} />
      {leg(x + 2, y + 2)}{leg(x + w - 5, y + 2)}{leg(x + 2, y + d - 5)}{leg(x + w - 5, y + d - 5)}
      <Box P={P} x={x} y={y} z={h - 4} w={w} d={d} h={4} color="#E7AE74" />
    </g>
  )
}

/** Monitor facing +x (screen on its right face). `screen` draws in a w=d, h=sh local box. */
function Monitor({ P, x, y, z, d = 34, sh = 24, kind }: { P: Pt; x: number; y: number; z: number; d?: number; sh?: number; kind: 'code' | 'chart' | 'sleep' | 'off' }) {
  const lit = kind !== 'off'
  return (
    <g>
      <Box P={P} x={x + 2} y={y + d / 2 - 4} z={z} w={8} d={8} h={2} color="#3A3F4B" edge={false} />
      <Box P={P} x={x + 4} y={y + d / 2 - 1.5} z={z + 2} w={2} d={3} h={8} color="#3A3F4B" edge={false} />
      <Box P={P} x={x} y={y} z={z + 9} w={3} d={d} h={sh} color="#2A2E38" />
      <g transform={onRight(P, x + 3, y + d, z + 9 + sh)}>
        <rect x={1.5} y={1.5} width={d - 3} height={sh - 3} rx={1} fill={lit ? (kind === 'sleep' ? '#1D2847' : '#18202E') : '#3B3F48'} />
        {kind === 'code' && (
          <g className="pt-code">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <rect key={i} x={4 + (i % 3) * 2} y={4 + i * 3} width={8 + ((i * 7) % 13)} height={1.4} rx={0.7}
                fill={['#7DD3FC', '#FCA5A5', '#86EFAC', '#FDE68A'][i % 4]} opacity={0.9} />
            ))}
          </g>
        )}
        {kind === 'chart' && (
          <g>
            <rect x={4} y={4} width={d - 8} height={3} rx={1} fill="#F97316" opacity={0.85} />
            {[0, 1, 2, 3, 4].map((i) => {
              const bh = [5, 8, 7, 11, 13][i]
              return <rect key={i} className="pt-barlet" style={{ animationDelay: `${i * 160}ms` }} x={5 + i * 5} y={sh - 4 - bh} width={3.4} height={bh} fill={i === 4 ? '#F97316' : '#FDBA74'} />
            })}
          </g>
        )}
        {kind === 'sleep' && (
          <g>
            <path d={`M${d / 2 - 1},${sh / 2 - 5} a5,5 0 1,0 5,7 a4,4 0 1,1 -5,-7z`} fill="#FDE68A" />
            <text className="pt-zzz" x={d / 2 + 5} y={sh / 2 - 3} fontSize="5" fontWeight="700" fill="#BFDBFE">z</text>
            <text className="pt-zzz" style={{ animationDelay: '0.8s' }} x={d / 2 + 8} y={sh / 2 - 6} fontSize="4" fontWeight="700" fill="#BFDBFE">z</text>
          </g>
        )}
        {lit && <rect x={1.5} y={1.5} width={(d - 3) * 0.45} height={sh - 3} fill="url(#pt-glass)" />}
      </g>
    </g>
  )
}

function Keyboard({ P, x, y, z }: { P: Pt; x: number; y: number; z: number }) {
  return <Box P={P} x={x} y={y} z={z} w={7} d={22} h={1.5} color="#D9DDE5" />
}

function Plant({ P, x, y, z = 0, s = 1 }: { P: Pt; x: number; y: number; z?: number; s?: number }) {
  const [cx, cy] = P(x + 5 * s, y + 5 * s, z + 12 * s)
  return (
    <g>
      <Shadow P={P} x={x} y={y} w={10 * s} d={10 * s} />
      <Box P={P} x={x} y={y} z={z} w={10 * s} d={10 * s} h={11 * s} color="#F1E7DD" />
      <g className="pt-sway" style={{ transformOrigin: `${cx}px ${cy}px` }}>
        {[[-9, -10, -35], [8, -11, 35], [-3, -18, -8], [4, -16, 18], [-12, -4, -60], [11, -5, 60]].map(([dx, dy, r], i) => (
          <ellipse key={i} cx={cx + dx * s} cy={cy + dy * s} rx={3.6 * s} ry={8.5 * s} transform={`rotate(${r} ${cx + dx * s} ${cy + dy * s})`}
            fill={i % 2 ? '#2F8A45' : '#45A957'} stroke="#1F6B33" strokeWidth={0.4} />
        ))}
      </g>
    </g>
  )
}

function Mug({ P, x, y, z, steam = false }: { P: Pt; x: number; y: number; z: number; steam?: boolean }) {
  const [cx, cy] = P(x + 4, y + 4, z + 9)
  return (
    <g>
      <Shadow P={P} x={x} y={y} w={8} d={8} opacity={0.2} />
      <Box P={P} x={x} y={y} z={z} w={8} d={8} h={9} color="#FBF7F2" edge={false} />
      <ellipse cx={cx} cy={cy} rx={5.2} ry={2.6} fill="#6B3A1E" />
      {steam && [0, 1, 2].map((i) => (
        <path key={i} className="pt-steam" style={{ animationDelay: `${i * 0.7}s` }}
          d={`M${cx - 3 + i * 3},${cy - 2} q-3,-5 0,-9 q3,-4 0,-9`} fill="none" stroke="#fff" strokeWidth="1.4" strokeLinecap="round" opacity="0" />
      ))}
    </g>
  )
}

function Sandwich({ P, x, y, z }: { P: Pt; x: number; y: number; z: number }) {
  return (
    <g>
      <Shadow P={P} x={x} y={y} w={18} d={18} opacity={0.18} />
      <Box P={P} x={x} y={y} z={z} w={18} d={18} h={1.5} color="#FFFFFF" edge={false} />
      <Box P={P} x={x + 3} y={y + 3} z={z + 1.5} w={12} d={12} h={2.5} color="#E9B872" edge={false} />
      <Box P={P} x={x + 3} y={y + 3} z={z + 4} w={12} d={12} h={1.2} color="#6CC04A" edge={false} />
      <Box P={P} x={x + 3} y={y + 3} z={z + 5.2} w={12} d={12} h={1.2} color="#E2553B" edge={false} />
      <Box P={P} x={x + 3} y={y + 3} z={z + 6.4} w={12} d={12} h={2.5} color="#E9B872" edge={false} />
    </g>
  )
}

function Laptop({ P, x, y, z, open }: { P: Pt; x: number; y: number; z: number; open: boolean }) {
  return (
    <g>
      <Shadow P={P} x={x} y={y} w={18} d={26} opacity={0.2} />
      <Box P={P} x={x} y={y} z={z} w={18} d={26} h={2} color="#C9CED8" />
      {open
        ? <Box P={P} x={x} y={y} z={z + 2} w={2} d={26} h={17} color="#9AA1AE" />
        : <Box P={P} x={x} y={y} z={z + 2} w={18} d={26} h={1.5} color="#AEB4C0" />}
    </g>
  )
}

function Clock({ P, x, y, z }: { P: Pt; x: number; y: number; z: number }) {
  const [cx, cy] = P(x + 4, y + 8, z + 12)
  return (
    <g>
      <Shadow P={P} x={x} y={y} w={8} d={16} opacity={0.2} />
      <Box P={P} x={x} y={y} z={z} w={6} d={16} h={3} color="#E9E2DA" edge={false} />
      <circle cx={cx} cy={cy} r={8} fill="#FDF6EC" stroke="#E2542C" strokeWidth={2} />
      <line x1={cx} y1={cy} x2={cx} y2={cy - 5} stroke="#3B1F14" strokeWidth={1.2} strokeLinecap="round" className="pt-hand" style={{ transformOrigin: `${cx}px ${cy}px` }} />
      <line x1={cx} y1={cy} x2={cx + 3.5} y2={cy} stroke="#3B1F14" strokeWidth={1.4} strokeLinecap="round" />
    </g>
  )
}

export type SceneKind = 'crown' | 'active' | 'idle' | 'unrecorded' | 'break'

/** The little scene that stands on a layer. `size` is the slab's top edge length in world units. */
export function Scene({ kind, P: base, size }: { kind: SceneKind; P: Pt; size: number }) {
  const s = size
  // Layers below the crown have another layer above them: their scene stands at the front, in the open gap.
  // Scenes are drawn a little larger than life, around their centre (c0), placed at `to` on the layer.
  const k = 1.35
  const c0 = 0.45 * s
  const to = kind === 'crown' ? 0.5 * s : kind === 'break' ? 0.66 * s : 0.8 * s
  const P: Pt = (x, y, z) => base(to + (x - c0) * k, to + (y - c0) * k, z * k)
  switch (kind) {
    case 'crown':
      return (
        <g>
          <Plant P={P} x={s * 0.12} y={s * 0.2} s={1.3} />
          <Desk P={P} x={s * 0.34} y={s * 0.3} w={44} d={70} h={24} />
          <Monitor P={P} x={s * 0.38} y={s * 0.38} z={24} d={46} sh={30} kind="chart" />
          <Keyboard P={P} x={s * 0.38 + 18} y={s * 0.43} z={24} />
          <Mug P={P} x={s * 0.38 + 26} y={s * 0.3 + 56} z={24} steam />
          <Plant P={P} x={s * 0.78} y={s * 0.62} s={1} />
        </g>
      )
    case 'active':
      return (
        <g>
          <Desk P={P} x={s * 0.3} y={s * 0.26} w={40} d={84} h={22} />
          <Monitor P={P} x={s * 0.33} y={s * 0.3} z={22} d={34} sh={24} kind="code" />
          <Monitor P={P} x={s * 0.33} y={s * 0.3 + 40} z={22} d={34} sh={24} kind="code" />
          <Keyboard P={P} x={s * 0.33 + 18} y={s * 0.3 + 26} z={22} />
          <Plant P={P} x={s * 0.08} y={s * 0.52} s={1.1} />
        </g>
      )
    case 'idle':
      return (
        <g>
          <Desk P={P} x={s * 0.34} y={s * 0.32} w={38} d={60} h={22} />
          <Monitor P={P} x={s * 0.37} y={s * 0.37} z={22} d={38} sh={26} kind="sleep" />
          <Mug P={P} x={s * 0.37 + 24} y={s * 0.32 + 48} z={22} />
          <Plant P={P} x={s * 0.78} y={s * 0.2} s={0.9} />
        </g>
      )
    case 'unrecorded':
      return (
        <g>
          <Desk P={P} x={s * 0.36} y={s * 0.32} w={36} d={52} h={22} />
          <Laptop P={P} x={s * 0.36 + 8} y={s * 0.32 + 12} z={22} open={false} />
          <Clock P={P} x={s * 0.12} y={s * 0.55} z={0} />
        </g>
      )
    case 'break':
      return (
        <g>
          <Box P={P} x={s * 0.36} y={s * 0.3} z={0} w={46} d={58} h={6} color="#F4C38E" />
          <Mug P={P} x={s * 0.36 + 10} y={s * 0.3 + 8} z={6} steam />
          <Sandwich P={P} x={s * 0.36 + 18} y={s * 0.3 + 30} z={6} />
          <Plant P={P} x={s * 0.1} y={s * 0.5} s={1} />
        </g>
      )
  }
}
