export type PlatformOrganizationStatus = 'ACTIVE' | 'SUSPENDED' | 'PENDING'

export interface AdminSummary {
  id: string
  name: string | null
  email: string
  phone: string | null
}

export interface DepartmentSummary {
  id: string
  name: string
  employee_count: number
}

export interface PlatformOrganizationItem {
  id: string
  name: string
  slug: string
  email: string | null
  phone: string | null
  country: string | null
  timezone: string
  is_active: boolean
  status: PlatformOrganizationStatus
  created_at: string
  updated_at: string
  employee_count: number
  department_count: number
  admin: AdminSummary | null
}

export interface PlatformOrganizationSummary {
  total_organizations: number
  active_organizations: number
  suspended_organizations: number
  pending_organizations: number
}

export interface PlatformOrganizationListResponse {
  items: PlatformOrganizationItem[]
  total: number
  page: number
  page_size: number
  summary: PlatformOrganizationSummary
}

export interface CreateOrganizationInput {
  name: string
  slug: string
  email: string
  phone?: string
  country?: string
  timezone: string
  admin_full_name: string
  admin_email: string
  admin_phone?: string
  status: PlatformOrganizationStatus
}

export interface CreateOrganizationResponse {
  organization: PlatformOrganizationItem
  temporary_password: string
}

export interface UpdateOrganizationInput {
  name?: string
  email?: string
  phone?: string
  country?: string
  timezone?: string
}

export interface UpdateOrgStatusInput {
  status: PlatformOrganizationStatus
  reason?: string
}

export interface AccountHistoryEntry {
  id: string
  action: string
  description: string
  timestamp: string
  actor: string
}

export interface PlatformOrganizationDetail extends PlatformOrganizationItem {
  departments: DepartmentSummary[]
  last_activity_at: string | null
  account_history: AccountHistoryEntry[]
}

/** One organization on the platform dashboard: counts only, never employee names or activity. */
export interface PlatformOrgPod {
  id: string
  name: string
  slug: string
  status: PlatformOrganizationStatus
  employee_count: number
  department_count: number
  working_now: number
}

export interface PlatformOverviewResponse {
  summary: PlatformOrganizationSummary
  total_employees: number
  total_departments: number
  working_now: number
  on_break_now: number
  organizations: PlatformOrgPod[]
  signups: { date: string; count: number }[]
  recent: PlatformOrgPod[]
}
