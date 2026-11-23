import { Download } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/common/Button'
import { analyticsService, type EmployeeQuery } from '@/services/analyticsService'
import type { ExportKind, Granularity } from '@/types/analytics'
import { toUserMessage } from '@/utils/apiError'

interface Props {
  kind: ExportKind
  query: EmployeeQuery
  granularity?: Granularity
  disabled?: boolean
}

/** Downloads the CSV for exactly the filters on screen. The server builds it (role and organization scoped). */
export function ExportButton({ kind, query, granularity, disabled }: Props) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  const run = async () => {
    setBusy(true)
    setMessage(null)
    try {
      const name = await analyticsService.exportCsv(kind, { ...query, granularity })
      setMessage({ ok: true, text: `Saved ${name}` })
    } catch (e: unknown) {
      setMessage({ ok: false, text: toUserMessage(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button onClick={() => void run()} disabled={busy || disabled}>
        <Download size={15} aria-hidden /> {busy ? 'Exporting…' : 'Export CSV'}
      </Button>
      {message && (
        <p role={message.ok ? 'status' : 'alert'} className={message.ok ? 'text-xs text-ink-muted' : 'text-xs text-red-600'}>
          {message.text}
        </p>
      )}
    </div>
  )
}
