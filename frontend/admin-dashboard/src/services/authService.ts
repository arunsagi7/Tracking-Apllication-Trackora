import { apiClient } from '@/services/apiClient'
import { tokenStore } from '@/services/tokenStore'
import type { AuthUser, LoginCredentials, LoginResponse, TokenResponse } from '@/types/auth'

export const authService = {
  /** POST /auth/login - body fields exactly as the backend LoginRequest. */
  async login(credentials: LoginCredentials): Promise<LoginResponse> {
    const { data } = await apiClient.post<LoginResponse>('/auth/login', credentials)
    return data
  },

  /** POST /auth/mfa/login — exchange the mfa_token plus a TOTP code (or a recovery code) for tokens. */
  async mfaLogin(mfaToken: string, code?: string, recoveryCode?: string): Promise<TokenResponse> {
    const { data } = await apiClient.post<TokenResponse>('/auth/mfa/login', {
      mfa_token: mfaToken,
      code: code || undefined,
      recovery_code: recoveryCode || undefined,
    })
    return data
  },

  /** POST /auth/forgot-password — always succeeds (never reveals whether the account exists). */
  async forgotPassword(email: string, organizationSlug: string): Promise<void> {
    await apiClient.post('/auth/forgot-password', { email, organization_slug: organizationSlug })
  },

  /** POST /auth/reset-password — set a new password with the emailed token. Does not sign in. */
  async resetPassword(token: string, newPassword: string): Promise<void> {
    await apiClient.post('/auth/reset-password', { token, new_password: newPassword })
  },

  /** POST /auth/change-password — self-service; returns a fresh token pair for THIS device. */
  async changePassword(currentPassword: string, newPassword: string): Promise<TokenResponse> {
    const { data } = await apiClient.post<TokenResponse>('/auth/change-password', {
      current_password: currentPassword,
      new_password: newPassword,
    })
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
