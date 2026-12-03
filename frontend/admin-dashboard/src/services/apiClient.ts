import axios, { type AxiosError, type InternalAxiosRequestConfig } from 'axios'
import { tokenStore } from '@/services/tokenStore'
import type { TokenResponse } from '@/types/auth'
import { env } from '@/utils/env'

/**
 * Shared Axios instance. Feature-specific API services should import this
 * client; UI components must never call Axios directly.
 */
export const apiClient = axios.create({
  baseURL: env.apiBaseUrl,
  timeout: 15_000,
  headers: { 'Content-Type': 'application/json' },
})

/** Endpoints that must never trigger the refresh/logout-on-401 behaviour (a 401 there is just "wrong password"). */
const AUTH_ENDPOINTS = ['/auth/login', '/auth/refresh', '/auth/logout', '/auth/sso-exchange']

let onSessionExpired: (() => void) | null = null

/** The auth store registers this so the client can end the session without importing the store (no import cycle). */
export function setSessionExpiredHandler(handler: (() => void) | null): void {
  onSessionExpired = handler
}

apiClient.interceptors.request.use((config) => {
  const token = tokenStore.getAccessToken()
  if (token) config.headers.set('Authorization', `Bearer ${token}`)
  return config
})

// One refresh at a time: concurrent 401s wait for the same rotation (the backend revokes a replayed refresh token).
let refreshInFlight: Promise<boolean> | null = null

async function refreshSession(): Promise<boolean> {
  const refresh = tokenStore.getRefreshToken()
  if (!refresh) return false
  try {
    // Plain axios (not apiClient) so this call skips the interceptors.
    const { data } = await axios.post<TokenResponse>(
      `${env.apiBaseUrl}/auth/refresh`,
      { refresh_token: refresh },
      { timeout: 15_000 },
    )
    tokenStore.set(data.access_token, data.refresh_token)
    return true
  } catch {
    return false
  }
}

type RetriableConfig = InternalAxiosRequestConfig & { _retried?: boolean }

apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const config = error.config as RetriableConfig | undefined
    const status = error.response?.status
    const url = config?.url ?? ''
    const isAuthEndpoint = AUTH_ENDPOINTS.some((p) => url.startsWith(p))

    if (status === 401 && config && !isAuthEndpoint) {
      // Access token expired or invalid: try ONE silent refresh, then replay the request.
      if (!config._retried && tokenStore.getRefreshToken()) {
        config._retried = true
        refreshInFlight ??= refreshSession().finally(() => {
          refreshInFlight = null
        })
        if (await refreshInFlight) return apiClient(config)
      }
      tokenStore.clear()
      onSessionExpired?.()
    }
    return Promise.reject(error)
  },
)
