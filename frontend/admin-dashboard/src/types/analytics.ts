/** Shapes returned by the Trackora analytics endpoints (backend app/schemas/analytics.py). */

export interface RangeInfo {
  date_from: string
  date_to: string
  timezone: string
}

export interface Overview extends RangeInfo {
  total_employees: number
  working_now: number
  on_break_now: number
  employees_with_activity: number
  attendance_seconds: number
  active_seconds: number
  idle_seconds: number
  break_seconds: number
  recorded_app_seconds: number
  avg_active_seconds: number
  avg_idle_seconds: number
  definitions: Record<string, string>
}

export interface EmployeeRow {
  employee_id: string
  employee_code: string
  employee_name: string
  department_id: string | null
  department_name: string | null
  attendance_seconds: number
  active_seconds: number
  idle_seconds: number
  break_seconds: number
  has_activity: boolean
  top_app: string | null
  top_app_seconds: number
  last_activity_at: string | null
}

export type EmployeeSort = 'name' | 'code' | 'department' | 'attendance' | 'active' | 'idle' | 'break' | 'last_activity'

export interface EmployeePage extends RangeInfo {
  items: EmployeeRow[]
  total: number
  page: number
  page_size: number
}

export interface DayRow {
  date: string
  attendance_seconds: number
  active_seconds: number
  idle_seconds: number
  break_seconds: number
  app_seconds: number
}

export interface AppRow {
  app_name: string
  category: string | null
  total_seconds: number
  percent: number
  sessions: number
  employees: number
}

export interface CategoryRow {
  category: string | null
  total_seconds: number
  percent: number
}

export interface EmployeeDetail extends RangeInfo {
  employee: EmployeeRow
  days: DayRow[]
  apps: AppRow[]
}

export interface AppsResponse extends RangeInfo {
  total_seconds: number
  apps: AppRow[]
  categories: CategoryRow[]
}

export interface IdleDay {
  date: string
  idle_seconds: number
  periods: number
  longest_seconds: number
}

export interface IdleEmployee {
  employee_id: string
  employee_code: string
  employee_name: string
  department_name: string | null
  idle_seconds: number
  periods: number
  longest_seconds: number
}

export interface IdleResponse extends RangeInfo {
  total_idle_seconds: number
  active_seconds: number
  periods: number
  avg_period_seconds: number
  longest_period_seconds: number
  daily: IdleDay[]
  employees: IdleEmployee[]
}

export type Granularity = 'day' | 'week' | 'month'

export interface TrendPoint {
  bucket: string
  attendance_seconds: number
  active_seconds: number
  idle_seconds: number
  break_seconds: number
  app_seconds: number
}

export interface AppTrendPoint {
  bucket: string
  apps: Record<string, number>
  other_seconds: number
}

export interface TrendsResponse extends RangeInfo {
  granularity: Granularity
  points: TrendPoint[]
  top_apps: string[]
  app_points: AppTrendPoint[]
}

export interface DepartmentRow {
  department_id: string | null
  department_name: string
  employee_count: number
  employees_with_activity: number
  attendance_seconds: number
  active_seconds: number
  idle_seconds: number
  break_seconds: number
  avg_active_seconds: number
  avg_idle_seconds: number
  top_apps: { app_name: string; seconds: number }[]
}

export interface DepartmentsResponse extends RangeInfo {
  items: DepartmentRow[]
}

export interface CategoryConfig {
  classification_policy: string
  categories: { app_name: string; category: string }[]
  note: string
}

/** Query filters shared by the analytics endpoints (empty values are not sent). */
export interface AnalyticsParams {
  date_from?: string
  date_to?: string
  department_id?: string
  employee_id?: string
}

export type ExportKind = 'employees' | 'apps' | 'departments' | 'idle' | 'trends'

export interface AppIcon {
  app_name: string
  display_name: string | null
  /** data:image/png;base64,... */
  icon: string
}

export interface AppIconsResponse {
  items: AppIcon[]
}
