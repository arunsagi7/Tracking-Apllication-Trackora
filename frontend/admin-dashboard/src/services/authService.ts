import { apiClient } from '@/services/apiClient'
import { tokenStore } from '@/services/tokenStore'
import type { AuthUser, LoginCredentials, TokenResponse } from '@/types/auth'

export const authService = {
  /** POST /auth/login - body fields exactly as the backend LoginRequest. */
  async login(credentials: LoginCredentials): Promise<TokenResponse> {
    const { data } = await apiClient.post<TokenResponse>('/auth/login', credentials)
    return data
  },

  /** POST /auth/sso-exchange - trade a one-time desktop handoff code for a real session. */
  async ssoExchange(code: string): Promise<TokenResponse> {
    const { data } = await apiClient.post<TokenResponse>('/auth/sso-exchange', { code })
    return data
  },

  /** POST /auth/refresh - rotate a tab-persisted refresh token after a page reload. */
  async refreshSession(refreshToken: string): Promise<TokenResponse> {
    const { data } = await apiClient.post<TokenResponse>('/auth/refresh', { refresh_token: refreshToken })
    return data
  },

  /** GET /auth/me - the only source of truth for "who is signed in". */
  async me(): Promise<AuthUser> {
    const { data } = await apiClient.get<AuthUser>('/auth/me')
    return data
  },

  /** POST /auth/logout - revokes the access token (and the refresh session) on the server. */
  async logout(): Promise<void> {
    const refresh = tokenStore.getRefreshToken()
    await apiClient.post('/auth/logout', refresh ? { refresh_token: refresh } : {})
  },
}
