import type { EmployeeStatus } from '@/types'
import { cn } from '@/utils/cn'

const STYLES: Record<EmployeeStatus, { label: string; badge: string; dot: string }> = {
  online: { label: 'Online', badge: 'bg-emerald-50 text-emerald-700 border-emerald-100', dot: 'bg-emerald-500' },
  idle: { label: 'Idle', badge: 'bg-amber-50 text-amber-700 border-amber-100', dot: 'bg-amber-500' },
  offline: { label: 'Offline', badge: 'bg-slate-100 text-slate-600 border-slate-200', dot: 'bg-slate-400' },
}

interface StatusBadgeProps {
  status: EmployeeStatus
}

export function StatusBadge({ status }: StatusBadgeProps) {
  const s = STYLES[status]
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium', s.badge)}>
      <span className={cn('h-1.5 w-1.5 rounded-full', s.dot)} aria-hidden />
      {s.label}
    </span>
  )
}
