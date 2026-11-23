/**
 * In-memory token holder.
 *
 * The backend returns bearer tokens in the JSON body (no HttpOnly cookie support yet), so the
 * tokens live ONLY in this module's memory. They are deliberately never written to
 * localStorage, sessionStorage, IndexedDB or cookies, which keeps them out of reach of anything
 * that can read browser storage. Trade-off: a full page reload (or closing the tab) clears them
 * and the user must sign in again.
 */
let accessToken: string | null = null
let refreshToken: string | null = null

export const tokenStore = {
  getAccessToken: (): string | null => accessToken,
  getRefreshToken: (): string | null => refreshToken,
  set(access: string, refresh: string | null): void {
    accessToken = access
    refreshToken = refresh
  },
  clear(): void {
    accessToken = null
    refreshToken = null
  },
}
