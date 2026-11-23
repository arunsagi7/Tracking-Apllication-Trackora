import type { EmploymentStatus } from '@/types/employee'
import { cn } from '@/utils/cn'
import { STATUS_LABELS } from '@/utils/employee'

const STYLES: Record<EmploymentStatus, { badge: string; dot: string }> = {
  ACTIVE: { badge: 'bg-emerald-50 text-emerald-700 border-emerald-100', dot: 'bg-emerald-500' },
  ON_LEAVE: { badge: 'bg-amber-50 text-amber-700 border-amber-100', dot: 'bg-amber-500' },
  INACTIVE: { badge: 'bg-slate-100 text-slate-600 border-slate-200', dot: 'bg-slate-400' },
}

export function EmploymentBadge({ status }: { status: EmploymentStatus }) {
  const s = STYLES[status]
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium', s.badge)}>
      <span className={cn('h-1.5 w-1.5 rounded-full', s.dot)} aria-hidden />
      {STATUS_LABELS[status]}
    </span>
  )
}
