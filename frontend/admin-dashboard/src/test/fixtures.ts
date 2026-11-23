import type { AppsResponse, DepartmentsResponse, EmployeeDetail, EmployeePage, IdleResponse, Overview, TrendsResponse } from '@/types/analytics'

const range = { date_from: '2026-11-03', date_to: '2026-11-04', timezone: 'UTC' }

export const overview: Overview = {
  ...range, total_employees: 12, working_now: 5, on_break_now: 1, employees_with_activity: 4,
  attendance_seconds: 36000, active_seconds: 18000, idle_seconds: 3600, break_seconds: 1800, recorded_app_seconds: 17000,
  avg_active_seconds: 4500, avg_idle_seconds: 900,
  definitions: { attendance: 'Attendance meaning', active: 'Active meaning', idle: 'Idle meaning', break: 'Break meaning', app_usage: 'x', gap: 'Gap meaning' },
}

export const emptyOverview: Overview = {
  ...overview, total_employees: 0, working_now: 0, on_break_now: 0, employees_with_activity: 0, attendance_seconds: 0,
  active_seconds: 0, idle_seconds: 0, break_seconds: 0, recorded_app_seconds: 0, avg_active_seconds: 0, avg_idle_seconds: 0,
}

export const employeePage: EmployeePage = {
  ...range, total: 12, page: 1, page_size: 10,
  items: [{
    employee_id: 'e1', employee_code: 'ANN-1', employee_name: 'Ann Lee', department_id: 'd1', department_name: 'Dev',
    attendance_seconds: 30600, active_seconds: 11400, idle_seconds: 1800, break_seconds: 1800, has_activity: true,
    top_app: 'code', top_app_seconds: 6000, last_activity_at: '2026-11-04T09:50:00Z',
  }, {
    employee_id: 'e2', employee_code: 'NEW-1', employee_name: 'New Hire', department_id: null, department_name: null,
    attendance_seconds: 0, active_seconds: 0, idle_seconds: 0, break_seconds: 0, has_activity: false,
    top_app: null, top_app_seconds: 0, last_activity_at: null,
  }],
}

export const apps: AppsResponse = {
  ...range, total_seconds: 15000, categories: [],
  apps: [
    { app_name: 'chrome', category: null, total_seconds: 9000, percent: 60, sessions: 3, employees: 2 },
    { app_name: 'code', category: 'Development', total_seconds: 6000, percent: 40, sessions: 2, employees: 1 },
  ],
}

export const idle: IdleResponse = {
  ...range, total_idle_seconds: 2400, active_seconds: 9000, periods: 3, avg_period_seconds: 800, longest_period_seconds: 1200,
  daily: [{ date: '2026-11-03', idle_seconds: 1800, periods: 2, longest_seconds: 1200 }], employees: [],
}

export const trends: TrendsResponse = {
  ...range, granularity: 'day', top_apps: ['chrome'],
  points: [{ bucket: '2026-11-03', attendance_seconds: 3600, active_seconds: 1800, idle_seconds: 600, break_seconds: 0, app_seconds: 1800 }],
  app_points: [{ bucket: '2026-11-03', apps: { chrome: 1800 }, other_seconds: 0 }],
}

export const employeeDetail: EmployeeDetail = {
  ...range, employee: employeePage.items[0], days: [],
  apps: [{ app_name: 'chrome', category: null, total_seconds: 5400, percent: 60, sessions: 4, employees: 1 },
         { app_name: 'code', category: null, total_seconds: 3600, percent: 40, sessions: 2, employees: 1 }],
}

export const departments: DepartmentsResponse = {
  ...range,
  items: [
    { department_id: 'd1', department_name: 'Engineering', employee_count: 4, employees_with_activity: 2, attendance_seconds: 20000,
      active_seconds: 9000, idle_seconds: 1000, break_seconds: 900, avg_active_seconds: 4500, avg_idle_seconds: 500, top_apps: [] },
    { department_id: 'd2', department_name: 'Design', employee_count: 2, employees_with_activity: 0, attendance_seconds: 0,
      active_seconds: 0, idle_seconds: 0, break_seconds: 0, avg_active_seconds: 0, avg_idle_seconds: 0, top_apps: [] },
  ],
}
