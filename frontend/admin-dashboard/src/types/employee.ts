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
  role: UserRole
  is_active: boolean
}

export interface EmployeeRecord {
  id: string
  organization_id: string
  user_id: string
  department_id: string | null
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
  designation?: string | null
  phone?: string | null
  date_of_joining?: string | null
  employment_status: EmploymentStatus
  role: 'EMPLOYEE' | 'MANAGER'
  password?: string
}

/** PUT /employees/{id} - only the fields that are sent are changed. */
export type EmployeeUpdateInput = Partial<
  Pick<
    EmployeeRecord,
    'employee_code' | 'first_name' | 'last_name' | 'department_id' | 'designation' | 'phone' | 'date_of_joining' | 'employment_status'
  >
>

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
