/** Shapes returned by the Trackora FastAPI employee and department endpoints (backend app/schemas). */
import type { UserRole } from '@/types/auth'

export type EmploymentStatus = 'ACTIVE' | 'INACTIVE' | 'ON_LEAVE'

export interface EmployeeCtcInputs {
  current_package: string | number
  expected_package: string | number
  offer_hike_percent: string | number
  fixed_gross_annual: string | number
  annual_performance_bonus: string | number
  professional_tax_monthly: string | number
  employee_epf_enabled: boolean
  employer_epf_enabled: boolean
  employee_esi_enabled: boolean
  employer_esi_enabled: boolean
  include_bonus_in_ctc: boolean
  statutory_bonus_percent: string | number
  include_gratuity_in_ctc: boolean
  include_income_tax: boolean
  eligible_for_rebate: boolean
  round_off_annual: string | number
}

export interface MoneySplit { annual: string | number; monthly: string | number }
export interface EmployeeCtcCalculation {
  summary: Record<string, string | number>
  earnings: Record<string, MoneySplit>
  employee_deductions: Record<string, MoneySplit>
  employer_contributions: Record<string, MoneySplit>
  tax: Record<string, string | number>
  checks: { esi_applicable: boolean; annual_ctc_reconciliation: string | number }
}

export interface EmployeeCtcRecord {
  employee_id: string
  inputs: EmployeeCtcInputs
  calculation: EmployeeCtcCalculation
  updated_at: string
}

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

/** Extended HR profile fields are returned only by the admin-only profile endpoint. */
export interface EmployeeProfileData {
  business_unit?: string | null
  organization_role?: string | null
  personal_email?: string | null
  business_function?: string | null
  level?: string | null
  ctc?: string | number | null
  bt_tenure?: string | null
  aadhar_name?: string | null
  aadhar_number?: string | null
  pan_name?: string | null
  pan_number?: string | null
  engagement?: 'CONTRACT' | 'FULL_TIME' | 'PART_TIME' | null
  laptop_details?: string | null
  work_location?: string | null
  probation_period_days?: number | null
  probation_end_date?: string | null
  confirmation_date?: string | null
  confirmation_status?: string | null
  training_period_days?: number | null
  actual_date_of_birth?: string | null
  certified_date_of_birth?: string | null
  gender?: string | null
  blood_group?: string | null
  emergency_contact?: string | null
  emergency_contact_relationship?: string | null
  marital_status?: string | null
  present_address?: string | null
  permanent_address?: string | null
  education_ug?: string | null
  education_pg?: string | null
  experience_history?: EmployeeExperienceEntry[]
  education_history?: EmployeeEducationEntry[]
  fathers_name?: string | null
  spouse_name?: string | null
  fathers_occupation?: string | null
  spouse_occupation?: string | null
  nationality?: string | null
  religion?: string | null
  community?: string | null
  driving_license_number?: string | null
  passport_number?: string | null
  pf_eligible?: boolean | null
  pf_number?: string | null
  uan_number?: string | null
  esi_number?: string | null
  bank_account_name?: string | null
  bank_account_number?: string | null
  bank_ifsc?: string | null
  total_experience_years?: string | number | null
  relevant_experience_years?: string | number | null
  designation_at_joining?: string | null
  referred_by?: string | null
  food_preference?: 'VEG' | 'NON_VEG' | null
  date_of_exit?: string | null
}

export interface EmployeeExperienceEntry {
  title: string
  employment_type?: 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'TEMPORARY' | 'INTERNSHIP' | 'OTHER' | null
  company_name: string
  location?: string | null
  start_date?: string | null
  end_date?: string | null
  currently_working: boolean
  description?: string | null
}

export interface EmployeeEducationEntry {
  school: string
  degree?: string | null
  field_of_study?: string | null
  start_date?: string | null
  end_date?: string | null
  grade?: string | null
  activities?: string | null
}

export interface EmployeeDocumentRecord {
  id: string
  document_type: 'AADHAR' | 'PAN'
  filename: string
  content_type: string
  size_bytes: number
  created_at: string
}

export interface EmployeeAdminProfile {
  employee_id: string
  profile_data: EmployeeProfileData
  documents: EmployeeDocumentRecord[]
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
  role: 'EMPLOYEE' | 'CONSULTANT' | 'ACCOUNTANT' | 'TEAM_LEAD' | 'MANAGER'
  password?: string
  profile_data?: EmployeeProfileData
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
  role?: 'EMPLOYEE' | 'CONSULTANT' | 'ACCOUNTANT' | 'TEAM_LEAD' | 'MANAGER'
  profile_data?: EmployeeProfileData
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
  role?: 'EMPLOYEE' | 'CONSULTANT' | 'ACCOUNTANT' | 'TEAM_LEAD' | 'MANAGER'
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

export type OrganizationStructureCategory = 'ROLE' | 'BUSINESS_UNIT' | 'FUNCTION'

export interface OrganizationStructureOption {
  id: string
  category: OrganizationStructureCategory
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
