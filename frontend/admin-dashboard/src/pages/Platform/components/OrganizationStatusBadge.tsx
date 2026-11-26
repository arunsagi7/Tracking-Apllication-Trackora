import { cn } from '@/utils/cn'
import type { PlatformOrganizationStatus } from '@/types/platform'

interface Props {
  status: PlatformOrganizationStatus | string
  className?: string
}

const STYLES: Record<string, { label: string; badge: string; dot: string }> = {
  ACTIVE: {
    label: 'Active',
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dot: 'bg-emerald-500',
  },
  SUSPENDED: {
    label: 'Suspended',
    badge: 'bg-rose-50 text-rose-700 border-rose-200',
    dot: 'bg-rose-500',
  },
  PENDING: {
    label: 'Pending',
    badge: 'bg-amber-50 text-amber-700 border-amber-200',
    dot: 'bg-amber-500',
  },
}

export function OrganizationStatusBadge({ status, className }: Props) {
  const norm = (status || 'PENDING').toUpperCase()
  const cfg = STYLES[norm] || STYLES.PENDING

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium',
        cfg.badge,
        className,
      )}
    >
      <span className={cn('h-1.5 w-1.5 rounded-full', cfg.dot)} aria-hidden />
      {cfg.label}
    </span>
  )
}
