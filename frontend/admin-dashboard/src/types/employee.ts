/** Shapes returned by the Trackora FastAPI employee and department endpoints (backend app/schemas). */
import type { UserRole } from '@/types/auth'

export type EmploymentStatus = 'ACTIVE' | 'INACTIVE' | 'ON_LEAVE'

export interface Department {
  id: string
  organization_id: string
  name: string
  description: string | null
  created_at: string
  /** Employees currently assigned (computed by the backend). */
  employee_count: number
}

export interface EmployeeUser {
  id: string
  organization_id: string
  email: string
  full_name?: string | null
  role: UserRole
  is_active: boolean
}

export interface EmployeeRecord {
  id: string
  organization_id: string
  user_id: string
  department_id: string | null
  reports_to_user_id?: string | null
  reports_to_name?: string | null
  reports_to_role?: UserRole | null
  reports_to_team_lead_order?: number | null
  team_lead_order?: number | null
  employee_code: string
  first_name: string
  last_name: string | null
  designation: string | null
  phone: string | null
  date_of_joining: string | null
  employment_status: EmploymentStatus
  created_at: string
  updated_at: string
  user: EmployeeUser
  department: Department | null
}

export interface Page<T> {
  items: T[]
  total: number
  page: number
  page_size: number
  pages: number
}

/** POST /employees/ */
export interface EmployeeCreateInput {
  email: string
  employee_code: string
  first_name: string
  last_name?: string | null
  department_id?: string | null
  reports_to_user_id?: string | null
  team_lead_order?: number | null
  designation?: string | null
  phone?: string | null
  date_of_joining?: string | null
  employment_status: EmploymentStatus
  role: 'EMPLOYEE' | 'CONSULTANT' | 'TEAM_LEAD' | 'MANAGER'
  password?: string
}

/** PUT /employees/{id} - only the fields that are sent are changed. */
export type EmployeeUpdateInput = Partial<
  Pick<
    EmployeeRecord,
    | 'employee_code'
    | 'first_name'
    | 'last_name'
    | 'department_id'
    | 'reports_to_user_id'
    | 'team_lead_order'
    | 'designation'
    | 'phone'
    | 'date_of_joining'
    | 'employment_status'
  >
> & {
  role?: 'EMPLOYEE' | 'CONSULTANT' | 'TEAM_LEAD' | 'MANAGER'
}

export interface AdminMember {
  id: string
  organization_id: string
  full_name: string | null
  email: string
  role: UserRole
  is_active: boolean
  created_at: string
  updated_at: string
}

export interface AdminCreateInput {
  full_name: string
  email: string
  password: string
  is_active: boolean
}

export interface AdminUpdateInput {
  full_name?: string
  email?: string
  is_active?: boolean
}

export interface EmployeeBulkItemInput {
  email: string
  employee_code: string
  first_name: string
  last_name?: string | null
  department_id?: string | null
  department_name?: string | null
  reports_to_user_id?: string | null
  team_lead_order?: number | null
  designation?: string | null
  employment_status?: EmploymentStatus
  role?: 'EMPLOYEE' | 'CONSULTANT' | 'TEAM_LEAD' | 'MANAGER'
  password?: string
}

export interface EmployeeBulkRowResult {
  index: number
  employee_code: string
  email: string
  status: 'created' | 'failed'
  employee_id: string | null
  error: string | null
}

export interface EmployeeBulkResponse {
  created_count: number
  failed_count: number
  results: EmployeeBulkRowResult[]
}

export interface EmployeeListParams {
  page: number
  page_size: number
  search?: string
  department_id?: string
  employment_status?: EmploymentStatus
}

export interface DepartmentInput {
  name: string
  description: string | null
}

/** GET/PUT /organizations/me */
export interface Organization {
  id: string
  name: string
  slug: string
  email: string | null
  phone: string | null
  is_active: boolean
  created_at: string
  updated_at: string
}

/** PUT /organizations/me - only these three fields are accepted by the backend. */
export interface OrganizationUpdateInput {
  name?: string
  email?: string | null
  phone?: string | null
}
