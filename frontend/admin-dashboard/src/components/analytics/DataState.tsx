import { AlertCircle, Inbox, Loader2, RefreshCw } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'

interface Props {
  loading: boolean
  error: string | null
  /** True when the request worked but there is nothing to show. */
  empty?: boolean
  emptyTitle?: string
  emptyDescription?: string
  emptyIcon?: LucideIcon
  hasData: boolean
  onRetry?: () => void
  children: ReactNode
}

/** One consistent loading / error / empty treatment for every analytics panel. */
export function DataState({ loading, error, empty, emptyTitle, emptyDescription, emptyIcon, hasData, onRetry, children }: Props) {
  if (error) {
    return (
      <Card>
        <div role="alert" className="flex flex-col items-center gap-3 px-6 py-12 text-center">
          <AlertCircle className="text-red-500" size={26} aria-hidden />
          <p className="text-sm font-semibold text-ink">Could not load this report</p>
          <p className="max-w-md text-sm text-ink-muted">{error}</p>
          {onRetry && (
            <Button onClick={onRetry}>
              <RefreshCw size={14} aria-hidden /> Try again
            </Button>
          )}
        </div>
      </Card>
    )
  }
  if (!hasData && loading) {
    return (
      <Card>
        <div role="status" className="flex items-center justify-center gap-2 px-6 py-14 text-sm text-ink-muted">
          <Loader2 className="animate-spin" size={18} aria-hidden /> Loading report…
        </div>
      </Card>
    )
  }
  if (empty) {
    return (
      <Card>
        <EmptyState
          icon={emptyIcon ?? Inbox}
          title={emptyTitle ?? 'No data for this selection'}
          description={emptyDescription ?? 'No activity was recorded for the selected dates and filters. Nothing is estimated or filled in.'}
        />
      </Card>
    )
  }
  return (
    <div className={loading ? 'opacity-60 transition-opacity' : undefined} aria-busy={loading}>
      {children}
    </div>
  )
}
