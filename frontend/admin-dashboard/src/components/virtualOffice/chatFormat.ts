// Chat text formatting helpers for the virtual office (room chat + direct chat).
// Kept in their own module so the component files export only components (react-refresh friendly).
import DOMPurify from 'dompurify'

const URL_REGEX =
  /((?:https?:\/\/|www\.)[^\s<>"')]+|localhost(?::\d{2,5})?(?:\/[^\s<>"')]*)?|(?:[a-z0-9-]+\.)+(?:com|org|net|io|co|in|dev|app|ai|edu|gov|me|info|biz|uk|us|xyz|tech|cloud|site|online)(?::\d{2,5})?(?:\/[^\s<>"')]*)?)/gi

export interface LinkSegment {
  text: string
  href?: string
}

export function splitTextWithLinks(segment: string): LinkSegment[] {
  const out: LinkSegment[] = []
  let lastIndex = 0
  const rx = new RegExp(URL_REGEX.source, 'gi')
  let m: RegExpExecArray | null
  while ((m = rx.exec(segment)) !== null) {
    const idx = m.index
    const prevChar = idx > 0 ? segment[idx - 1] : ''
    if (prevChar === '@' || /[a-z0-9_-]/i.test(prevChar)) {
      continue
    }
    let clean = m[0]
    while (clean.length > 0 && /[.,!?;:]/.test(clean[clean.length - 1])) {
      clean = clean.slice(0, -1)
    }
    if (!clean) continue
    if (idx > lastIndex) out.push({ text: segment.slice(lastIndex, idx) })
    const hasScheme = /^https?:\/\//i.test(clean)
    const href = hasScheme
      ? clean
      : clean.toLowerCase().startsWith('localhost')
        ? `http://${clean}`
        : `https://${clean}`
    out.push({ text: clean, href })
    lastIndex = idx + clean.length
    rx.lastIndex = lastIndex
  }
  if (lastIndex < segment.length) out.push({ text: segment.slice(lastIndex) })
  return out
}

function escapeHtml(raw: string): string {
  return raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function autoLinkPlainText(segment: string): string {
  return splitTextWithLinks(segment)
    .map((part) =>
      part.href
        ? `<a href="${escapeHtml(part.href)}" target="_blank" rel="noopener noreferrer">${part.text}</a>`
        : part.text,
    )
    .join('')
}

// Rich chat messages may contain formatting HTML (lists, bold, links, fonts) produced by the
// composer. We render that HTML, but ALWAYS run it through DOMPurify first so dangerous markup
// (<script>, event handlers like onerror, javascript: URLs) is stripped — rich text without XSS.
// target="_blank" is kept and every link is forced to rel="noopener noreferrer".
if (typeof window !== 'undefined') {
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    // Every surviving link opens in a new tab and can never reach back into this app.
    if (node.tagName === 'A' && node.hasAttribute('href')) {
      node.setAttribute('target', '_blank')
      node.setAttribute('rel', 'noopener noreferrer')
    }
  })
}

function sanitizeChatHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ['a', 'b', 'i', 'u', 's', 'strong', 'em', 'code', 'pre', 'br', 'p', 'span', 'div', 'ul', 'ol', 'li', 'font', 'blockquote'],
    ALLOWED_ATTR: ['href', 'target', 'rel', 'style', 'face', 'color', 'class'],
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|tel:)/i,
  })
}

export function formatMarkdownToHtml(text: string): string {
  if (!text) return ''
  const parts = text.split(/(<a\b[^>]*>[\s\S]*?<\/a>|<code\b[^>]*>[\s\S]*?<\/code>|<[^>]+>)/gi)
  const markdownApplied = parts
    .map((part) => {
      if (!part) return ''
      if (part.startsWith('<')) return part
      let formatted = part
      formatted = formatted.replace(/\[(.*?)\]\((https?:\/\/[^\s)]*)\)/gi, (_m, txt, url) => {
        const href = url || '#'
        return `<a href="${href}" target="_blank" rel="noopener noreferrer">${txt || url}</a>`
      })
      formatted = formatted.replace(/\*\*(.*?)\*\*/g, '<b>$1</b>')
      formatted = formatted.replace(/~~(.*?)~~/g, '<s>$1</s>')
      formatted = formatted.replace(/__(.*?)__/g, '<u>$1</u>')
      formatted = formatted.replace(/\*([^*]+?)\*/g, '<i>$1</i>')
      formatted = formatted.replace(/`([^`]+)`/g, '<code>$1</code>')
      return formatted
    })
    .join('')

  // Second pass: convert any remaining plain-text URLs/domains outside existing tags, <a>, and <code>
  const withLinks = markdownApplied
    .split(/(<a\b[^>]*>[\s\S]*?<\/a>|<code\b[^>]*>[\s\S]*?<\/code>|<[^>]+>)/gi)
    .map((part) => {
      if (!part) return ''
      if (part.startsWith('<')) return part
      return autoLinkPlainText(part)
    })
    .join('')
  // Always sanitize before the HTML reaches dangerouslySetInnerHTML.
  return sanitizeChatHtml(withLinks)
}
