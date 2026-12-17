import type { TaskReporterOption } from '@/types/task'

/** HRMS reporter labels: "Name (Admin)", "TL - 1: Name(Dept)", "Name (Reporting To)". */
export function reporterLabel(reporter: TaskReporterOption): string {
  if (reporter.is_reporting_to) return `${reporter.name} (Reporting To)`
  if (reporter.role === 'TEAM_LEAD') {
    const department = reporter.department_name ? `(${reporter.department_name})` : ''
    return reporter.team_lead_order != null
      ? `TL - ${reporter.team_lead_order}: ${reporter.name}${department}`
      : `TL: ${reporter.name}${department}`
  }
  return `${reporter.name} (${reporter.role === 'MANAGER' ? 'Manager' : 'Admin'})`
}
