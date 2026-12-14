/**
 * Access tokens stay in memory; the rotating refresh token is kept in tab-scoped session storage
 * so a page reload can restore the session without persisting credentials across browser tabs.
 *
 * The backend returns bearer tokens in the JSON body (no HttpOnly cookie support yet). The
 * refresh token is still readable to scripts running in this origin. It is limited to the
 * current tab and is cleared on logout or failed refresh. Access tokens are never persisted.
 */
interface TokenState {
  accessToken: string | null
  refreshToken: string | null
}

// Vite replaces edited modules without restarting the tab. Keep the live access token
// outside the module so HMR doesn't make the auth store look like a fresh browser session.
const runtime = globalThis as typeof globalThis & { __trackoraTokenState?: TokenState }
const tokenState = runtime.__trackoraTokenState ??= { accessToken: null, refreshToken: null }
const REFRESH_TOKEN_KEY = 'trackora.refresh-token.v1'

function readRefreshToken(): string | null {
  if (tokenState.refreshToken) return tokenState.refreshToken
  try {
    const token = typeof window === 'undefined' ? null : window.sessionStorage.getItem(REFRESH_TOKEN_KEY)
    tokenState.refreshToken = token
    return token
  } catch {
    return null
  }
}

function saveRefreshToken(token: string | null): void {
  try {
    if (typeof window === 'undefined') return
    if (token) window.sessionStorage.setItem(REFRESH_TOKEN_KEY, token)
    else window.sessionStorage.removeItem(REFRESH_TOKEN_KEY)
  } catch {
    // The in-memory session continues to work when browser storage is unavailable.
  }
}

export const tokenStore = {
  getAccessToken: (): string | null => tokenState.accessToken,
  getRefreshToken: readRefreshToken,
  set(access: string, refresh: string | null): void {
    tokenState.accessToken = access
    tokenState.refreshToken = refresh
    saveRefreshToken(refresh)
  },
  clear(): void {
    tokenState.accessToken = null
    tokenState.refreshToken = null
    saveRefreshToken(null)
  },
}
