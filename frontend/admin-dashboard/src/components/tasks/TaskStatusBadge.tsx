import type { TaskStatus } from '@/types/task'
import { cn } from '@/utils/cn'
import { TASK_STATUS_BADGE, TASK_STATUS_LABELS } from '@/utils/task'

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium',
        TASK_STATUS_BADGE[status],
      )}
    >
      {TASK_STATUS_LABELS[status]}
    </span>
  )
}
