import type { AttendanceStatus } from '@/types/attendance'
import { ATTENDANCE_LABELS } from '@/utils/attendance'
import { cn } from '@/utils/cn'

const STYLES: Record<AttendanceStatus, string> = {
  PRESENT: 'border-emerald-100 bg-emerald-50 text-emerald-700',
  LATE: 'border-amber-100 bg-amber-50 text-amber-700',
  HALF_DAY: 'border-sky-100 bg-sky-50 text-sky-700',
  ABSENT: 'border-red-100 bg-red-50 text-red-700',
  ON_LEAVE: 'border-slate-200 bg-slate-100 text-slate-600',
}

export function AttendanceStatusBadge({ status }: { status: AttendanceStatus }) {
  return (
    <span className={cn('inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium', STYLES[status])}>
      {ATTENDANCE_LABELS[status]}
    </span>
  )
}
