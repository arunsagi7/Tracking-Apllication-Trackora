/** Shapes returned by GET /activity/report (backend app/schemas/activity.py). */

export interface ReportApp {
  app_name: string
  seconds: number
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
}

export interface WebsiteUsageSummary {
  date_from: string
  date_to: string
  total_seconds: number
  websites: WebsiteUsageRow[]
}
