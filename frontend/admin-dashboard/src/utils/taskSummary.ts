import type { ProjectSummary, Task, TaskPriority, TaskQuality, TaskStatus } from '@/types/task'
import { RECURRING_OUTCOMES } from '@/utils/task'

/** The summary-tab totals, worked out from tasks already on screen. */
export function buildSummaryFromTasks(tasks: Task[]): ProjectSummary {
  const total = tasks.length
  const backlog = tasks.filter((t) => ['NOT_STARTED', 'ON_HOLD'].includes(t.status)).length
  const completed = tasks.filter((t) => t.status === 'COMPLETED').length
  const in_review = tasks.filter((t) => ['SUBMITTED', 'RESUBMITTED'].includes(t.status)).length
  // Closed without being completed: cancelled, or a recurring day that was missed, expired or rejected.
  const cancelled = tasks.filter((t) => t.status === 'CANCELLED' || RECURRING_OUTCOMES.includes(t.status)).length
  const active = tasks.filter((t) =>
    ['IN_PROGRESS', 'PAUSED', 'REWORK_NEEDED'].includes(t.status),
  ).length
  const total_hours = tasks.reduce((sum, t) => sum + Number(t.total_time_taken || 0), 0)
  const allotted_hours = tasks.reduce((sum, t) => sum + Number(t.allotted_time || 0), 0)
  const statusMap = new Map<TaskStatus, number>()
  const prioMap = new Map<TaskPriority, number>()
  const qualMap = new Map<TaskQuality, number>()
  for (const t of tasks) {
    statusMap.set(t.status, (statusMap.get(t.status) ?? 0) + 1)
    prioMap.set(t.priority, (prioMap.get(t.priority) ?? 0) + 1)
    if (t.quality_of_task) {
      qualMap.set(t.quality_of_task, (qualMap.get(t.quality_of_task) ?? 0) + 1)
    }
  }
  return {
    total,
    backlog,
    active,
    in_review,
    completed,
    cancelled,
    completion_percentage: total ? Math.round((completed / total) * 100) : 0,
    total_hours,
    allotted_hours,
    by_status: Array.from(statusMap, ([status, count]) => ({ status, count })),
    by_priority: Array.from(prioMap, ([priority, count]) => ({ priority, count })),
    by_quality: Array.from(qualMap, ([quality, count]) => ({ quality, count })),
  }
}
