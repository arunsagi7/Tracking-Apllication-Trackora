/** Shapes returned by GET /activity/report (backend app/schemas/activity.py). */

export interface ReportWebsite {
  domain: string
  seconds: number
}

export interface ReportApp {
  app_name: string
  seconds: number
  /** For a browser: time on each website (tab domain) inside it. Absent from older servers. */
  websites?: ReportWebsite[]
}

export interface ReportRow {
  employee_id: string
  employee_code: string
  employee_name: string
  department_name: string | null
  date: string
  total_usage_seconds: number
  idle_seconds: number
  active_seconds: number
  apps: ReportApp[]
}

export interface ActivityReport {
  date_from: string
  date_to: string
  timezone: string
  rows: ReportRow[]
}

/** GET /activity/websites: time on each website DOMAIN in browsers (never full addresses). */
export interface WebsiteUsageRow {
  domain: string
  total_seconds: number
  employees: number
  /** Browsers the website was used in. Absent from older servers. */
  browsers?: string[]
}

export interface WebsiteUsageSummary {
  date_from: string
  date_to: string
  total_seconds: number
  websites: WebsiteUsageRow[]
}

/** GET /activity/timeline: one employee's day, event by event. */
export interface TimelineItem {
  kind: 'APP' | 'STATE'
  started_at: string
  ended_at: string
  duration_seconds: number
  app_name: string | null
  process_id: number | null
  domain: string | null
  state: 'ACTIVE' | 'IDLE' | null
}

export interface ActivityTimeline {
  employee_id: string
  employee_name: string
  date: string
  timezone: string
  items: TimelineItem[]
}
