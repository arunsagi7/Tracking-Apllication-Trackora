export interface AppEnv {
  appName: string
  appVersion: string
  apiBaseUrl: string
  wsBaseUrl: string
  mode: string
  isDev: boolean
}

/** Typed, centralised access to Vite environment variables. */
export const env: AppEnv = {
  appName: import.meta.env.VITE_APP_NAME || 'TRACKORA',
  appVersion: import.meta.env.VITE_APP_VERSION || '0.1.0',
  apiBaseUrl: import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000/api/v1',
  wsBaseUrl: import.meta.env.VITE_WS_BASE_URL || '',
  mode: import.meta.env.MODE,
  isDev: import.meta.env.DEV,
}
