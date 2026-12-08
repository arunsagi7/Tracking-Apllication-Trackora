import { type FormEvent, useState } from 'react'
import { Button } from '@/components/common/Button'
import { Modal } from '@/components/common/Modal'
import { activityService } from '@/services/activityService'
import { formatDuration } from '@/utils/analytics'
import { toUserMessage } from '@/utils/apiError'
import { composeIdleReason, IDLE_REASON_PRESETS } from '@/utils/idleReasons'

const INPUT = 'w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-brand-400'

/** The employee says an idle period was work and gives a reason; an admin or manager then decides. */
export function IdleRequestDialog({ clientEventId, seconds, onClose, onSent }: {
  clientEventId: string
  seconds: number
  onClose: () => void
  onSent: () => void
}) {
  const [preset, setPreset] = useState<string>(IDLE_REASON_PRESETS[0])
  const [details, setDetails] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const reason = composeIdleReason(preset, details)
    if (!reason) { setError('Please describe what you were doing.'); return }
    setBusy(true)
    setError(null)
    try {
      await activityService.requestIdleWork(clientEventId, reason)
      onSent()
    } catch (err) {
      setError(toUserMessage(err))
      setBusy(false)
    }
  }

  return (
    <Modal title="Were you working?" description={`${formatDuration(seconds)} of idle time. Your admin will approve or reject it; until then it stays idle.`} onClose={onClose} busy={busy}>
      <form className="space-y-4 px-6 py-5" onSubmit={(e) => void submit(e)}>
        <div>
          <label htmlFor="idle-preset" className="mb-1 block text-xs font-medium text-ink-muted">What were you doing?</label>
          <select id="idle-preset" className={INPUT} value={preset} onChange={(e) => setPreset(e.target.value)}>
            {IDLE_REASON_PRESETS.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="idle-details" className="mb-1 block text-xs font-medium text-ink-muted">Details {preset === 'Other' ? '(required)' : '(optional)'}</label>
          <textarea id="idle-details" rows={3} maxLength={400} className={INPUT} value={details} onChange={(e) => setDetails(e.target.value)} />
        </div>
        {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Sending…' : 'Send for approval'}</Button>
        </div>
      </form>
    </Modal>
  )
}
