/** Out-of-focus foreground leaves in the corners (pure CSS/SVG, no WebGL cost). */
const LEAF = 'M0 0 C 30 -38 92 -44 140 -6 C 96 30 34 34 0 0 Z'

interface Leaf {
  x: number
  y: number
  r: number
  s: number
  c: string
}

const CLUSTERS: { style: React.CSSProperties; blur: number; leaves: Leaf[] }[] = [
  {
    style: { left: -40, bottom: -30 },
    blur: 5,
    leaves: [
      { x: 40, y: 250, r: -38, s: 1.5, c: '#3f8f3a' },
      { x: 10, y: 205, r: -62, s: 1.3, c: '#5aa846' },
      { x: 95, y: 270, r: -12, s: 1.25, c: '#2f7a33' },
      { x: 0, y: 300, r: -25, s: 1.7, c: '#4d9b3e' },
      { x: 120, y: 300, r: 8, s: 1.1, c: '#6cb850' },
    ],
  },
  {
    style: { right: -70, bottom: -120 },
    blur: 6,
    leaves: [
      { x: 230, y: 250, r: -150, s: 1.5, c: '#3f8f3a' },
      { x: 260, y: 200, r: -118, s: 1.35, c: '#5aa846' },
      { x: 190, y: 290, r: -170, s: 1.3, c: '#2f7a33' },
      { x: 270, y: 300, r: -140, s: 1.7, c: '#4d9b3e' },
    ],
  },
  {
    style: { left: -60, top: 330 },
    blur: 7,
    leaves: [
      { x: 20, y: 120, r: -20, s: 1.2, c: '#4d9b3e' },
      { x: 0, y: 160, r: 10, s: 1.0, c: '#6cb850' },
    ],
  },
]

export function Foliage() {
  return (
    <>
      {CLUSTERS.map((cl, i) => (
        <svg key={i} className="foliage" style={{ ...cl.style, filter: `blur(${cl.blur}px)` }} width="320" height="340" viewBox="0 0 320 340" aria-hidden>
          <defs>
            <linearGradient id={`lf${i}`} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#fff" stopOpacity="0.25" />
              <stop offset="1" stopColor="#000" stopOpacity="0.15" />
            </linearGradient>
          </defs>
          {cl.leaves.map((l, j) => (
            <g key={j} transform={`translate(${l.x} ${l.y}) rotate(${l.r}) scale(${l.s})`}>
              <path d={LEAF} fill={l.c} />
              <path d={LEAF} fill={`url(#lf${i})`} />
              <path d="M0 0 C 40 -6 90 -8 138 -6" stroke="#cfe8a8" strokeOpacity="0.5" strokeWidth="1.5" fill="none" />
            </g>
          ))}
        </svg>
      ))}
    </>
  )
}
