/** Self-service shapes for the employee dashboard (backend: /activity/my-summary, /attendance/my-sessions). */

export interface MyDailyActivity {
  date: string
  active_seconds: number
  idle_seconds: number
}

export interface MyAppUsage {
  app_name: string
  total_seconds: number
  /** For a browser: time on each website (tab domain) inside it. Absent from older servers. */
  websites?: MyWebsiteUsage[]
}

export interface MyActivitySummary {
  date_from: string
  date_to: string
  timezone: string
  total_active_seconds: number
  total_idle_seconds: number
  daily: MyDailyActivity[]
  apps: MyAppUsage[]
  /** Website domains in browsers (absent from older servers). */
  websites?: MyWebsiteUsage[]
}

export interface MyWebsiteUsage {
  domain: string
  total_seconds: number
}

export interface BreakRecord {
  id: string
  break_start_at: string
  break_end_at: string | null
  duration_seconds: number
  status: string
}

export interface SessionWithDate {
  id: string
  attendance_id: string
  clock_in_at: string
  clock_out_at: string | null
  status: string
  total_work_seconds: number
  breaks: BreakRecord[]
  attendance_date: string
}
