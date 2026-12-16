import type { LucideIcon } from 'lucide-react'

export type EmployeeStatus = 'online' | 'idle' | 'offline'

export interface Employee {
  id: string
  name: string
  employeeId: string
  department: string
  device: string
  status: EmployeeStatus
  /** Hours worked today. */
  workingHours: number
  /** Productivity percentage, 0-100. */
  productivity: number
  checkIn: string | null
  checkOut: string | null
}

export type ActivityType = 'login' | 'session_started' | 'session_ended' | 'attendance_update'

export interface ActivityEvent {
  id: string
  type: ActivityType
  employeeName: string
  detail: string
  time: string
}

export interface DailyActivityPoint {
  day: string
  working: number
  idle: number
}

export interface AppUsageSlice {
  name: string
  value: number
  color: string
}

export interface NavItem {
  label: string
  path: string
  icon: LucideIcon
  section?: string
  /** If set, only these roles see the item (the backend still enforces access). */
  roles?: Array<'SUPER_ADMIN' | 'ADMIN' | 'MANAGER' | 'TEAM_LEAD' | 'EMPLOYEE'>
}
