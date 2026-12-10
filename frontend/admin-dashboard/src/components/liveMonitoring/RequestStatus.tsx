import type { ViewerConnection } from '@/components/liveMonitoring/LiveViewer'
import { requestStatusText, useNow } from '@/components/liveMonitoring/requestStatusText'
import type { ShareRequest } from '@/types/screenShare'
import { cn } from '@/utils/cn'

export function RequestStatus({ request, connection, name }: { request: ShareRequest; connection: ViewerConnection | null; name: string }) {
  const now = useNow(request.status === 'PENDING')
  const { text, tone } = requestStatusText(request, connection, name, now)
  return (
    <p className={cn('flex items-center gap-2 text-sm font-medium', tone)} role="status" data-testid="request-status">
      {request.status === 'ACTIVE' && connection === 'live' && <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" aria-hidden />}
      {text}
    </p>
  )
}
