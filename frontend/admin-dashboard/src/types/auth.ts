/** Shapes returned by the Trackora FastAPI auth endpoints (see backend app/schemas/auth.py). */

export type UserRole = 'SUPER_ADMIN' | 'ADMIN' | 'MANAGER' | 'TEAM_LEAD' | 'EMPLOYEE' | 'CONSULTANT' | 'ACCOUNTANT' | 'GUEST'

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

/** POST /auth/login — either the full token pair, or an MFA challenge to complete at /auth/mfa/login. */
export interface LoginResponse extends Partial<TokenResponse> {
  mfa_required: boolean
  mfa_token?: string
  mfa_methods?: string[]
}

/** Backend error envelope: {"error": {"code", "message", "details"?}} */
export interface ApiErrorBody {
  error?: {
    code?: string
    message?: string
    details?: Array<{ field?: string; message?: string }>
  }
}
