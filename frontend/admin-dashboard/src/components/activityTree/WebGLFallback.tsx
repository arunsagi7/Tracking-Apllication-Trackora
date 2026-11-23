import type { ActivitySnapshot } from './data/types'
import { categoryColor, parseDuration } from './data/selectors'
import { AppIcon } from './AppIcon'

export function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas')
    return !!(c.getContext('webgl2') || c.getContext('webgl'))
  } catch {
    return false
  }
}

/** 2D version of the tree for browsers without WebGL. */
export function WebGLFallback({ snapshot }: { snapshot: ActivitySnapshot }) {
  const max = Math.max(...snapshot.applications.map((a) => parseDuration(a.usage)))
  return (
    <div className="eat-fallback">
      <div className="eat-fallback__note">3D view unavailable (WebGL is disabled or unsupported) — showing the 2D activity view.</div>
      <div className="eat-fallback__grid">
        {snapshot.applications.map((a) => {
          const w = Math.sqrt(parseDuration(a.usage) / max)
          return (
            <div key={a.id} className="eat-fallback__mango" style={{ ['--s' as string]: 0.75 + 0.25 * w, borderColor: categoryColor(a.category) }}>
              <AppIcon app={a} size={40} />
              <strong>{a.name}</strong>
              <span>{a.usage}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
