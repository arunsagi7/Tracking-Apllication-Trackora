/**
 * Logo resolution for application nodes.
 * Order: app.logo URL (official asset you host, e.g. /icons/vscode.svg)
 *      → monogram in the brand colour.
 */
import type { ApplicationActivity } from './data/types'

/** Brand marks are not bundled; apps without a hosted `logo` URL get a monogram. */
export function iconDataUrl(slug: string | undefined): string | null {
  void slug
  return null
}

export function monogramFor(app: ApplicationActivity): string {
  return app.monogram ?? app.name.slice(0, 2)
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

const cache = new Map<string, Promise<HTMLImageElement | null>>()

/** Resolves to a drawable logo image, or null when a monogram should be used. */
export function loadLogo(app: ApplicationActivity): Promise<HTMLImageElement | null> {
  const key = `${app.id}|${app.logo ?? ''}|${app.iconSlug ?? ''}`
  let p = cache.get(key)
  if (!p) {
    p = (async () => {
      if (app.logo) {
        const img = await loadImage(app.logo)
        if (img) return img
      }
      const url = iconDataUrl(app.iconSlug)
      return url ? loadImage(url) : null
    })()
    cache.set(key, p)
  }
  return p
}

const FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif'

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

/** Draws the label printed on the front of a mango: logo disc, name and duration. */
export function drawMangoBadge(
  canvas: HTMLCanvasElement,
  app: ApplicationActivity,
  logo: HTMLImageElement | null,
) {
  const W = 512
  const H = 640
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  ctx.clearRect(0, 0, W, H)

  const cx = W / 2
  const cy = 178
  const R = 124

  // disc
  ctx.save()
  ctx.shadowColor = 'rgba(150, 80, 0, 0.35)'
  ctx.shadowBlur = 30
  ctx.shadowOffsetY = 10
  const g = ctx.createRadialGradient(cx - 40, cy - 50, 20, cx, cy, R)
  g.addColorStop(0, '#ffffff')
  g.addColorStop(1, '#eef0f6')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(cx, cy, R, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
  ctx.lineWidth = 6
  ctx.strokeStyle = 'rgba(255,255,255,0.95)'
  ctx.beginPath()
  ctx.arc(cx, cy, R - 3, 0, Math.PI * 2)
  ctx.stroke()

  if (logo) {
    const s = 150
    const ar = logo.naturalWidth && logo.naturalHeight ? logo.naturalWidth / logo.naturalHeight : 1
    const w = ar >= 1 ? s : s * ar
    const h = ar >= 1 ? s / ar : s
    ctx.drawImage(logo, cx - w / 2, cy - h / 2, w, h)
  } else {
    const text = monogramFor(app)
    ctx.fillStyle = app.brandColor ?? '#334155'
    roundedRect(ctx, cx - 92, cy - 92, 184, 184, 44)
    ctx.fill()
    ctx.fillStyle = '#ffffff'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `800 ${text.length > 2 ? 78 : 104}px ${FONT}`
    ctx.fillText(text, cx, cy + 6)
  }

  // active indicator
  if (app.status === 'active') {
    ctx.fillStyle = '#22c55e'
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 8
    ctx.beginPath()
    ctx.arc(cx + R * 0.72, cy - R * 0.72, 22, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }

  // name + duration
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.shadowColor = 'rgba(255, 248, 220, 0.95)'
  ctx.shadowBlur = 16
  ctx.fillStyle = '#0b0b0f'
  let size = 108
  ctx.font = `800 ${size}px ${FONT}`
  while (ctx.measureText(app.name).width > W - 24 && size > 80) {
    size -= 4
    ctx.font = `800 ${size}px ${FONT}`
  }
  const words = app.name.split(/\s+/)
  if (ctx.measureText(app.name).width > W - 24 && words.length > 1) {
    // long names go on two lines instead of shrinking to an unreadable size
    size = 76
    ctx.font = `800 ${size}px ${FONT}`
    let first = words[0]
    for (let i = 1; i < words.length && ctx.measureText(`${first} ${words[i]}`).width <= W - 24; i++) first = `${first} ${words[i]}`
    const second = app.name.slice(first.length).trim()
    ctx.fillText(first, cx, 382)
    ctx.fillText(second, cx, 456)
  } else {
    while (ctx.measureText(app.name).width > W - 24 && size > 52) {
      size -= 4
      ctx.font = `800 ${size}px ${FONT}`
    }
    ctx.fillText(app.name, cx, 428)
  }
  ctx.fillStyle = '#1b1712'
  ctx.font = `700 90px ${FONT}`
  ctx.fillText(app.usage, cx, 540)
}
