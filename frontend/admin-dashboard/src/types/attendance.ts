/** Shapes returned by the Trackora FastAPI attendance endpoints (backend app/schemas/attendance.py). */
import type { Page } from '@/types/employee'

export type AttendanceStatus = 'PRESENT' | 'ABSENT' | 'LATE' | 'HALF_DAY' | 'ON_LEAVE'
export type WorkState = 'NOT_CLOCKED_IN' | 'WORKING' | 'ON_BREAK' | 'CLOCKED_OUT'

export interface MyStatus {
  state: WorkState
  server_time: string
  timezone: string
  attendance_date: string | null
  attendance_status: AttendanceStatus | null
  first_clock_in: string | null
  last_clock_out: string | null
  today_work_seconds: number
  today_break_seconds: number
  active_session: { id: string; clock_in_at: string; work_seconds: number; break_seconds: number } | null
  active_break: { id: string; break_start_at: string; seconds: number } | null
  allowed_actions: { clock_in: boolean; clock_out: boolean; break_start: boolean; break_end: boolean }
}

export type ClockAction = 'clock-in' | 'clock-out' | 'break-start' | 'break-end'

export interface AttendanceRecord {
  /** null for days that are derived (ABSENT / ON_LEAVE) and have no stored row */
  id: string | null
  is_recorded: boolean
  employee_id: string
  employee_code: string
  employee_name: string
  department_id: string | null
  department_name: string | null
  attendance_date: string
  status: AttendanceStatus
  first_clock_in: string | null
  last_clock_out: string | null
  total_work_seconds: number
  total_break_seconds: number
  live_work_seconds: number
  live_state: 'WORKING' | 'ON_BREAK' | null
  notes: string | null
}

export interface AttendanceSummary {
  date: string
  timezone: string
  is_working_day: boolean
  absence_counted: boolean
  cutoff_time: string
  total_employees: number
  present: number
  late: number
  half_day: number
  absent: number
  on_leave: number
  working_now: number
  on_break: number
  total_work_seconds: number
  server_time: string
}

export interface AttendanceListParams {
  page: number
  page_size: number
  date_from?: string
  date_to?: string
  status?: AttendanceStatus | ''
  department_id?: string
  search?: string
}

export interface AttendanceSettings {
  timezone: string
  working_days: number[]
  expected_start_time: string
  expected_end_time: string
  grace_period_minutes: number
  half_day_min_hours: string
  is_default: boolean
}

export type AttendanceSettingsInput = Partial<Omit<AttendanceSettings, 'is_default'>>

export type AttendancePage = Page<AttendanceRecord>
