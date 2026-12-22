import type { WorkTimelineOfficeSchedule } from '@/types/task'

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

/** HRMS defaults, shown only until the organization's own schedule has loaded. */
export const DEFAULT_DAILY_TARGET_HOURS = 10
export const DEFAULT_WORKING_DAYS = [0, 1, 2, 3, 4, 5]
export const DEFAULT_OFFICE_SCHEDULE: WorkTimelineOfficeSchedule = {
  start_time: '09:00',
  end_time: '20:00',
  total_office_hours: 11,
  target_work_hours: DEFAULT_DAILY_TARGET_HOURS,
  break_allowance_hours: 0,
  break_allowance_minutes: 0,
  working_days: DEFAULT_WORKING_DAYS,
  standard_breaks: [],
}

const short = (day: number) => WEEKDAYS[day].slice(0, 3)

/** [0,1,2,3,4,5] -> "Mon–Sat"; [0,2,4] -> "Mon, Wed, Fri"; [] -> "". */
export function formatDays(days: number[]): string {
  const sorted = [...days].sort((a, b) => a - b)
  const runs: number[][] = []
  for (const day of sorted) {
    const run = runs.at(-1)
    if (run && run[run.length - 1] === day - 1) run.push(day)
    else runs.push([day])
  }
  return runs
    .map((run) => (run.length > 2 ? `${short(run[0])}–${short(run[run.length - 1])}` : run.map(short).join(', ')))
    .join(', ')
}

/** "Mon–Sat (Sun off)" */
export function describeWorkingDays(days: number[]): string {
  const off = formatDays(WEEKDAYS.map((_, index) => index).filter((day) => !days.includes(day)))
  return off ? `${formatDays(days)} (${off} off)` : formatDays(days)
}

/** Minutes since midnight for "HH:MM"; NaN when it is not a time. */
export function clockMinutes(hhmm: string): number {
  const [hours, minutes] = hhmm.split(':').map(Number)
  return hours * 60 + minutes
}

/** 810 -> "1:30 PM" */
export function formatClock(value: string | number): string {
  const total = typeof value === 'number' ? value : clockMinutes(value)
  if (!Number.isFinite(total)) return String(value)
  const hours = Math.floor(total / 60) % 24
  return `${hours % 12 || 12}:${String(Math.round(total % 60)).padStart(2, '0')} ${hours >= 12 ? 'PM' : 'AM'}`
}
