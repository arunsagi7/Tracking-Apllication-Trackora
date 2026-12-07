import type { LucideIcon } from 'lucide-react'
import { Card } from '@/components/common/Card'
import { formatDuration } from '@/utils/analytics'

export interface UsageItem {
  label: string
  seconds: number
  /** Optional second line, e.g. "3 employees". */
  detail?: string
}

interface Props {
  title: string
  description?: string
  icon: LucideIcon
  items: UsageItem[]
  emptyText: string
  limit?: number
}

/** A ranked list of names with a time bar each (applications or website domains). */
export function UsageBars({ title, description, icon: Icon, items, emptyText, limit = 10 }: Props) {
  const shown = items.slice(0, limit)
  const max = Math.max(1, ...shown.map((i) => i.seconds))
  return (
    <Card className="p-5">
      <div className="mb-4 flex items-start gap-3">
        <span className="rounded-lg bg-slate-100 p-2 text-ink-muted"><Icon className="h-4 w-4" aria-hidden /></span>
        <div>
          <h2 className="text-sm font-semibold text-ink">{title}</h2>
          {description && <p className="text-xs text-ink-muted">{description}</p>}
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="py-6 text-center text-sm text-ink-muted">{emptyText}</p>
      ) : (
        <ul className="space-y-3">
          {shown.map((item) => (
            <li key={item.label}>
              <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                <span className="truncate font-medium text-ink" title={item.label}>{item.label}</span>
                <span className="shrink-0 tabular-nums text-ink-muted">
                  {formatDuration(item.seconds)}{item.detail ? ` · ${item.detail}` : ''}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-100" aria-hidden>
                <div className="h-1.5 rounded-full bg-brand-500" style={{ width: `${Math.max(2, (item.seconds / max) * 100)}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {items.length > shown.length && (
        <p className="mt-4 text-xs text-ink-muted">Showing the top {shown.length} of {items.length}.</p>
      )}
    </Card>
  )
}
