import { cn } from '@/utils/cn'
import type { IdleRequestStatus } from '@/types/activity'

const LABEL: Record<IdleRequestStatus, string> = {
  PENDING: 'Waiting for approval',
  APPROVED: 'Approved · counted as work',
  REJECTED: 'Rejected · stays idle',
}
const TONE: Record<IdleRequestStatus, string> = {
  PENDING: 'bg-amber-100 text-amber-800',
  APPROVED: 'bg-emerald-100 text-emerald-800',
  REJECTED: 'bg-rose-100 text-rose-700',
}

export function IdleStatusBadge({ status }: { status: IdleRequestStatus }) {
  return <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', TONE[status])}>{LABEL[status]}</span>
}
