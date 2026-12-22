import { type ChangeEvent, useState } from 'react'
import { Clock } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { toUserMessage } from '@/utils/apiError'
import { formatDuration, toLocalInput } from '@/utils/task'
import type { TimerSession } from '@/types/task'

const SMALL = 'w-full rounded-lg border border-line bg-white px-2 py-1 text-sm text-ink outline-none focus:border-brand-400'

export function TaskSessions({ taskId, canRequestCorrection = false }: { taskId: string; canRequestCorrection?: boolean }) {
  const { data, loading, error, reload } = useRemote(`task-sessions-${taskId}`, () => taskService.sessions(taskId))
  const [fixing, setFixing] = useState<string | null>(null)
  const [newEnd, setNewEnd] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)

  const openFix = (s: TimerSession) => {
    setFixing(s.id)
    setNewEnd(s.end_time ? toLocalInput(s.end_time) : '')
    setReason('')
    setMsg(null)
    setOk(null)
  }

  const submitFix = async (sessionId: string) => {
    setMsg(null)
    if (!newEnd) return setMsg('Pick a corrected end time.')
    if (!reason.trim()) return setMsg('Add a reason.')
    setBusy(true)
    try {
      await taskService.requestCorrection({
        session_id: sessionId,
        reason,
        requested_end_time: new Date(newEnd).toISOString(),
      })
      setFixing(null)
      setOk('Correction requested — awaiting review.')
      reload()
    } catch (e) {
      setMsg(toUserMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const items = data ?? []
  return (
    <div>
      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-ink-faint">
        <Clock size={14} aria-hidden /> Time sessions
      </p>
      {ok && <p className="mb-2 text-xs text-emerald-600">{ok}</p>}
      {loading && !data ? (
        <p className="text-xs text-ink-muted">Loading…</p>
      ) : error ? (
        <p className="text-xs text-rose-600">{error}</p>
      ) : items.length === 0 ? (
        <p className="text-xs text-ink-faint">No sessions yet.</p>
      ) : (
        <ul className="space-y-1.5">
          {items.map((s) => (
            <li key={s.id} className="rounded-lg border border-line px-3 py-2 text-sm">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-ink">
                    {formatDuration(s.duration_seconds)}
                    {s.is_rework_session ? ' · rework' : ''}
                    {s.end_time ? '' : ' · running'}
                  </p>
                  <p className="text-xs text-ink-faint">{new Date(s.start_time).toLocaleString()}</p>
                </div>
                {canRequestCorrection && s.end_time && fixing !== s.id && (
                  <button
                    type="button"
                    onClick={() => openFix(s)}
                    className="rounded-md px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50"
                  >
                    Request fix
                  </button>
                )}
              </div>
              {fixing === s.id && (
                <div className="mt-2 space-y-2 border-t border-line pt-2">
                  <div>
                    <label className="mb-1 block text-xs text-ink-muted" htmlFor={`end-${s.id}`}>Corrected end time</label>
                    <input id={`end-${s.id}`} type="datetime-local" className={SMALL} value={newEnd}
                      onChange={(e: ChangeEvent<HTMLInputElement>) => setNewEnd(e.target.value)} />
                  </div>
                  <input className={SMALL} placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
                  {msg && <p className="text-xs text-rose-600">{msg}</p>}
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setFixing(null)} className="rounded-md px-2 py-1 text-xs text-ink-muted hover:bg-slate-100">Cancel</button>
                    <Button variant="primary" className="!bg-[#D14E9A] hover:!bg-[#B83681]" disabled={busy} onClick={() => void submitFix(s.id)}>
                      {busy ? 'Sending…' : 'Submit'}
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
