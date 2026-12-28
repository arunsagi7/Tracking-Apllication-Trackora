import { FINISHED_STATUSES } from '@/utils/task'
import type { Task, TaskStatus } from '@/types/task'

const dayOf = (task: Task) => task.generated_for_date ?? task.due_date ?? task.created_at.slice(0, 10)

/** The statuses a recurring row may stand for in a table; null = any (HRMS keeps the newest day). */
const VIEW_STATUSES: Partial<Record<string, TaskStatus[]>> = {
  review: ['SUBMITTED', 'RESUBMITTED'],
  submitted: ['SUBMITTED', 'RESUBMITTED'],
  completed: FINISHED_STATUSES,
}

/** HRMS recurring tables: one row per schedule, its newest day for that tab. The other days are in its history. */
export function collapseRecurringRows(tasks: Task[], view: string): Task[] {
  const allowed = VIEW_STATUSES[view]
  const newest = new Map<string, Task>()
  for (const task of tasks) {
    if (allowed && !allowed.includes(task.status)) continue
    const key = task.recurring_source_id ?? task.id
    const current = newest.get(key)
    if (!current || dayOf(task) > dayOf(current)) newest.set(key, task)
  }
  // Keeps the order in which the server sent the rows.
  return tasks.filter((task) => newest.get(task.recurring_source_id ?? task.id) === task)
}
