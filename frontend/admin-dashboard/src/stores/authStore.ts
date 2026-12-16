import { create } from 'zustand'
import { setSessionExpiredHandler } from '@/services/apiClient'
import { authService } from '@/services/authService'
import { tokenStore } from '@/services/tokenStore'
import type { AuthUser, LoginCredentials, OrganizationSummary } from '@/types/auth'

/** 'checking' = app just opened / validating with the backend; never treated as signed in. */
type AuthStatus = 'checking' | 'authenticated' | 'unauthenticated'

interface AuthState {
  user: AuthUser | null
  organization: OrganizationSummary | null
  status: AuthStatus
  isLoading: boolean
  /** Shown on the login page after the session ended on its own (expired / revoked token). */
  sessionNotice: string | null
  login: (credentials: LoginCredentials) => Promise<void>
  ssoLogin: (code: string) => Promise<void>
  logout: () => Promise<void>
  fetchCurrentUser: () => Promise<void>
  initializeAuth: () => Promise<void>
  clearSessionNotice: () => void
}

const SIGNED_OUT = { user: null, organization: null, status: 'unauthenticated' as const, isLoading: false }
interface AuthRuntime { initialization: Promise<void> | null }
const authRuntimeHost = globalThis as typeof globalThis & { __trackoraAuthRuntime?: AuthRuntime }
const authRuntime = authRuntimeHost.__trackoraAuthRuntime ??= { initialization: null }

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  organization: null,
  status: 'checking',
  isLoading: false,
  sessionNotice: null,

  /** Throws on failure so the login form can show the message; never leaves a half-signed-in state. */
  async login(credentials) {
    set({ isLoading: true })
    try {
      const tokens = await authService.login(credentials)
      tokenStore.set(tokens.access_token, tokens.refresh_token)
      // A token alone proves nothing: ask the backend who this is before declaring success.
      await get().fetchCurrentUser()
      if (get().status !== 'authenticated') throw new Error('Could not verify the new session.')
      set({ sessionNotice: null })
    } catch (error) {
      tokenStore.clear()
      set({ ...SIGNED_OUT })
      throw error
    } finally {
      set({ isLoading: false })
    }
  },

  /** Sign in via a one-time SSO code from the desktop app. Mirrors login(): verify with /auth/me before success. */
  async ssoLogin(code) {
    set({ isLoading: true })
    try {
      const tokens = await authService.ssoExchange(code)
      tokenStore.set(tokens.access_token, tokens.refresh_token)
      await get().fetchCurrentUser()
      if (get().status !== 'authenticated') throw new Error('Could not verify the new session.')
      set({ sessionNotice: null })
    } catch (error) {
      tokenStore.clear()
      set({ ...SIGNED_OUT })
      throw error
    } finally {
      set({ isLoading: false })
    }
  },

  async logout() {
    // Best effort: tell the server to revoke the tokens, but always end the local session.
    try {
      if (tokenStore.getAccessToken()) await authService.logout()
    } catch {
      /* server unreachable or token already invalid: the local session still ends below */
    }
    tokenStore.clear()
    set({ ...SIGNED_OUT, sessionNotice: null })
  },

  async fetchCurrentUser() {
    try {
      const user = await authService.me()
      set({ user, organization: user.organization, status: 'authenticated' })
    } catch (error) {
      tokenStore.clear()
      set({ ...SIGNED_OUT })
      throw error
    }
  },

  /** Restore a reloaded tab by rotating its refresh token, then verify identity with /auth/me. */
  async initializeAuth() {
    if (authRuntime.initialization) {
      await authRuntime.initialization
      // A Vite module replacement can create a new Zustand store while the old store's
      // initialization is still running. Verify the session against this store as well.
      if (get().status !== 'authenticated' && tokenStore.getAccessToken()) {
        try { await get().fetchCurrentUser() } catch { /* fetchCurrentUser clears invalid tokens */ }
      }
      return
    }
    const initialization = (async () => {
      if (!tokenStore.getAccessToken()) {
        const refresh = tokenStore.getRefreshToken()
        if (!refresh) {
          set({ ...SIGNED_OUT })
          return
        }
        try {
          const tokens = await authService.refreshSession(refresh)
          tokenStore.set(tokens.access_token, tokens.refresh_token)
        } catch {
          tokenStore.clear()
          set({ ...SIGNED_OUT })
          return
        }
      }
      try {
        await get().fetchCurrentUser()
      } catch {
        /* fetchCurrentUser already reset the state */
      }
    })()
    authRuntime.initialization = initialization
    try {
      await initialization
    } finally {
      if (authRuntime.initialization === initialization) authRuntime.initialization = null
    }
  },

  clearSessionNotice: () => set({ sessionNotice: null }),
}))

// If any API call finds the session dead (expired / revoked / invalid token), drop to the login page.
setSessionExpiredHandler(() => {
  if (useAuthStore.getState().status === 'authenticated') {
    useAuthStore.setState({
      ...SIGNED_OUT,
      sessionNotice: 'Your session has expired. Please sign in again.',
    })
  }
})
