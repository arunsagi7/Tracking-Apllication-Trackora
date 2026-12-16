/** Shapes returned by the Trackora FastAPI auth endpoints (see backend app/schemas/auth.py). */

export type UserRole = 'SUPER_ADMIN' | 'ADMIN' | 'MANAGER' | 'TEAM_LEAD' | 'EMPLOYEE'

export interface OrganizationSummary {
  id: string
  name: string
  slug: string
}

/** GET /auth/me */
export interface AuthUser {
  id: string
  organization_id: string
  email: string
  role: UserRole
  is_active: boolean
  created_at: string
  updated_at: string
  organization: OrganizationSummary
  employee_id: string | null
  department_id: string | null
}

/** POST /auth/login and POST /auth/refresh */
export interface TokenResponse {
  access_token: string
  token_type: string
  expires_in: number
  refresh_token: string
  refresh_expires_in: number
}

export interface LoginCredentials {
  organization_slug: string
  email: string
  password: string
}

/** Backend error envelope: {"error": {"code", "message", "details"?}} */
export interface ApiErrorBody {
  error?: {
    code?: string
    message?: string
    details?: Array<{ field?: string; message?: string }>
  }
}
