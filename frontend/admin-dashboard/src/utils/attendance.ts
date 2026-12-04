import type { AuthUser } from '@/types/auth'
import type { AttendanceStatus, WorkState } from '@/types/attendance'

export const ATTENDANCE_LABELS: Record<AttendanceStatus, string> = {
  PRESENT: 'Present',
  ABSENT: 'Absent',
  LATE: 'Late',
  HALF_DAY: 'Half day',
  ON_LEAVE: 'On leave',
}

export const STATUS_FILTERS: AttendanceStatus[] = ['PRESENT', 'LATE', 'HALF_DAY', 'ABSENT', 'ON_LEAVE']

export const WORK_STATE_LABELS: Record<WorkState, string> = {
  NOT_CLOCKED_IN: 'Not clocked in',
  WORKING: 'Working',
  ON_BREAK: 'On break',
  CLOCKED_OUT: 'Clocked out',
}

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/** 27300 -> "7h 35m"; under a minute -> "0m". Seconds are only shown by the live timer. */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  return h > 0 ? `${h}h ${m}m` : `${m}m`
}

/** 27305 -> "07:35:05" for the running timer. */
export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`
}

/** "09:05" in the organization's time zone (falls back to the browser's zone if the name is unknown). */
export function formatTime(iso: string | null, timeZone: string): string {
  if (!iso) return '—'
  // 12-hour clock with AM/PM (e.g. 1:49 PM), rendered in the organization's time zone.
  const options: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit', hour12: true }
  try {
    return new Date(iso).toLocaleTimeString('en-US', { ...options, timeZone })
  } catch {
    return new Date(iso).toLocaleTimeString('en-US', options)
  }
}

/** Who sees what on the Attendance page. The backend enforces the same rules. */
export function attendancePermissions(user: AuthUser | null) {
  const role = user?.role
  const admin = role === 'ADMIN' || role === 'SUPER_ADMIN'
  return {
    hasProfile: !!user?.employee_id,
    canViewOrganization: admin || role === 'MANAGER',
    canEditRules: admin,
    isManager: role === 'MANAGER',
  }
}
