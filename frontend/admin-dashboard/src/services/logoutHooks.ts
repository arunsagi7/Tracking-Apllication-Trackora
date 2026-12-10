/**
 * Work that must run while the user is still signed in, just before logout clears the tokens
 * (for example ending an open live view). Kept separate from the auth store to avoid import cycles.
 */
type Hook = () => Promise<void> | void

const hooks = new Set<Hook>()

export function onBeforeLogout(hook: Hook): () => void {
  hooks.add(hook)
  return () => { hooks.delete(hook) }
}

export async function runBeforeLogoutHooks(): Promise<void> {
  await Promise.all([...hooks].map(async (hook) => {
    try { await hook() } catch { /* best effort: logout always continues */ }
  }))
}
