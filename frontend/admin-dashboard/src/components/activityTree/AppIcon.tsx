import { useState } from 'react'
import type { ApplicationActivity } from './data/types'
import { iconDataUrl, monogramFor } from './logos'

/** DOM icon for an application with the same fallback chain as the 3D badges. */
export function AppIcon({ app, size = 24, bare = false }: { app: ApplicationActivity; size?: number; bare?: boolean }) {
  const [failed, setFailed] = useState(false)
  const src = !failed && app.logo ? app.logo : iconDataUrl(app.iconSlug)
  const box = { width: size, height: size }
  if (src) {
    return (
      <span className={`app-icon ${bare ? 'app-icon--bare' : ''}`} style={box}>
        <img src={src} alt="" width={size * (bare ? 0.92 : 0.72)} height={size * (bare ? 0.92 : 0.72)} onError={() => setFailed(true)} />
      </span>
    )
  }
  const text = monogramFor(app)
  return (
    <span
      className="app-icon app-icon--mono"
      style={{ ...box, background: app.brandColor ?? '#334155', fontSize: size * (text.length > 2 ? 0.34 : 0.44) }}
    >
      {text}
    </span>
  )
}
