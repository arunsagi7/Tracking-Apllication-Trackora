/** Colour and initial shown for a person on the task boards. */
const AVATAR_PALETTE = [
  '#5b46c4',
  '#10b981',
  '#047857',
  '#0f766e',
  '#0284c7',
  '#7c3aed',
  '#d97706',
  '#db2777',
]

export function avatarColorFor(name: string): string {
  let hash = 0
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length]
}

export function avatarInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  return parts[0][0].toUpperCase()
}
