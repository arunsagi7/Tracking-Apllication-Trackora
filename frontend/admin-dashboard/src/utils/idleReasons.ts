/** Same presets as the desktop app's "Were you working?" prompt. */
export const IDLE_REASON_PRESETS = [
  'Meeting', 'Phone call', 'Discussion with a colleague', 'Reading or reviewing documents', 'Training', 'Other',
] as const

/** The reason sent to the server: the preset plus any details. Null when too short (at least 3 characters). */
export function composeIdleReason(preset: string, details: string): string | null {
  const p = preset.trim()
  const d = details.trim()
  const text = !p || p === 'Other' ? d : !d ? p : `${p}: ${d}`
  if (text.length < 3) return null
  return text.slice(0, 500)
}
