import { useEffect, useState } from 'react'
import { Play, Trash2, Video } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { Modal } from '@/components/common/Modal'
import { PageHeader } from '@/components/common/PageHeader'
import { useRemote } from '@/hooks/useRemote'
import { recordingService, type RecordedSession, type RecordingSegment, type RecordingSettings } from '@/services/recordingService'
import { useAuthStore } from '@/stores/authStore'
import { toUserMessage } from '@/utils/apiError'
import { cn } from '@/utils/cn'

const PAGE_SIZE = 50
const date = (iso: string) => new Date(iso).toLocaleDateString([], { dateStyle: 'medium' })
const time = (iso: string) => new Date(iso).toLocaleTimeString([], { timeStyle: 'short' })
const length = (seconds: number) => {
  const minutes = Math.round(seconds / 60)
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${Math.max(1, minutes)} min`
}
const size = (bytes: number) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`)

export default function RecordingsPage() {
  const role = useAuthStore((s) => s.user?.role)
  const isAdmin = role === 'ADMIN' || role === 'SUPER_ADMIN'
  const settings = useRemote('recording-settings', () => recordingService.settings(), true, { live: false })

  if (settings.data?.enabled && isAdmin) return <SessionList settings={settings.data} />
  return (
    <>
      <PageHeader title="Screen Recordings" />
      <Card>
        {!settings.data ? (
          settings.error
            ? <p role="alert" className="px-6 py-10 text-center text-sm text-rose-600">{settings.error}</p>
            : <p className="px-6 py-10 text-center text-sm text-ink-muted">Loading…</p>
        ) : !settings.data.enabled ? (
          <EmptyState icon={Video} title="Screen recording is not collected" description="Screen recording is switched off for your organization, and the monitoring policy your employees accept says so." />
        ) : (
          <EmptyState icon={Video} title="Administrators only" description="Only administrators of your organization can play recordings." />
        )}
      </Card>
    </>
  )
}

function SessionList({ settings }: { settings: RecordingSettings }) {
  const [day, setDay] = useState('')
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState<RecordedSession | null>(null)
  const list = useRemote(`recordings-${day}-${page}`, () => recordingService.sessions({ page, page_size: PAGE_SIZE, day }))
  const items = list.data?.items ?? []
  const pages = list.data?.pages ?? 0
  const stored = settings.stored_bytes ?? 0

  return (
    <>
      <PageHeader
        title="Screen Recordings"
        description={`Recorded while an employee is clocked in and not on a break. Deleted after ${settings.retention_days} days. Every time one is played, it is logged.`}
      />
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-ink-muted">
        <label className="flex items-center gap-2">
          Day
          <input type="date" value={day} onChange={(e) => { setDay(e.target.value); setPage(1) }} className="rounded-lg border border-line bg-white px-3 py-1.5 text-sm text-ink" />
        </label>
        {stored > 0 && <span>Your organization uses {size(stored)}{settings.max_storage_gb > 0 && ` (server limit ${settings.max_storage_gb} GB)`}</span>}
      </div>
      <Card>
        {list.loading && !list.data ? (
          <p className="px-6 py-10 text-center text-sm text-ink-muted">Loading…</p>
        ) : list.error ? (
          <p role="alert" className="px-6 py-10 text-center text-sm text-rose-600">{list.error}</p>
        ) : items.length === 0 ? (
          <EmptyState icon={Video} title="No recordings" description="There are none for this day. Employees are recorded only after they accept the current monitoring policy in the desktop app." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-faint">
                  <th className="px-6 py-3 font-medium">Employee</th>
                  <th className="px-6 py-3 font-medium">Work session</th>
                  <th className="px-6 py-3 font-medium">Recorded</th>
                  <th className="px-6 py-3 font-medium">Size</th>
                  <th className="px-6 py-3 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody>
                {items.map((s) => (
                  <tr key={s.work_session_id} className="border-b border-line/70 last:border-0">
                    <td className="px-6 py-3">
                      <p className="font-medium text-ink">{s.employee_name}</p>
                      <p className="text-xs text-ink-faint">{s.employee_code}</p>
                    </td>
                    <td className="px-6 py-3 text-ink-muted">{date(s.first_started_at)}, {time(s.first_started_at)} – {time(s.last_ended_at)}</td>
                    <td className="px-6 py-3 text-ink-muted">{length(s.recorded_seconds)}</td>
                    <td className="px-6 py-3 text-ink-muted">{size(s.size_bytes)}</td>
                    <td className="px-6 py-3 text-right">
                      <Button onClick={() => setOpen(s)}><Play size={15} aria-hidden /> Play</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-3 text-sm text-ink-muted">
          <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span>Page {page} of {pages}</span>
          <Button disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
      {open && <Player session={open} onClose={() => { setOpen(null); list.reload() }} />}
    </>
  )
}

/** Plays the segments of one work session one after the other. */
function Player({ session, onClose }: { session: RecordedSession; onClose: () => void }) {
  const list = useRemote(`recording-${session.work_session_id}`, () => recordingService.segments(session.work_session_id), true, { live: false })
  const [removed, setRemoved] = useState<string[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const segments = (list.data ?? []).filter((s) => !removed.includes(s.id))
  const index = Math.max(0, segments.findIndex((s) => s.id === selected))
  const current = segments[index] as RecordingSegment | undefined
  const next = segments[index + 1] as RecordingSegment | undefined

  return (
    <Modal
      title={session.employee_name}
      description={`${date(session.first_started_at)}, ${time(session.first_started_at)} – ${time(session.last_ended_at)}`}
      onClose={onClose}
      panelClassName="!max-w-5xl"
    >
      <div className="space-y-4 p-6">
        {list.error && <p role="alert" className="text-sm text-rose-600">{list.error}</p>}
        {current ? (
          <SegmentVideo
            key={current.id}
            segment={current}
            onEnded={() => { if (next) setSelected(next.id) }}
            onDeleted={() => { setRemoved([...removed, current.id]); setSelected(next?.id ?? null) }}
          />
        ) : (
          !list.error && <p className="py-16 text-center text-sm text-ink-muted">{list.data ? 'There is nothing left to play.' : 'Opening…'}</p>
        )}
        {segments.length > 1 && (
          <div className="flex max-h-32 flex-wrap gap-2 overflow-y-auto" role="group" aria-label="Parts of this recording">
            {segments.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-pressed={s.id === current?.id}
                onClick={() => setSelected(s.id)}
                className={cn('rounded-lg border px-2.5 py-1 text-xs', s.id === current?.id ? 'border-ink bg-ink text-white' : 'border-line text-ink-muted hover:text-ink')}
              >
                {time(s.started_at)}
              </button>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}

function SegmentVideo({ segment, onEnded, onDeleted }: { segment: RecordingSegment; onEnded: () => void; onDeleted: () => void }) {
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    let created: string | null = null
    recordingService.video(segment.id)
      .then((u) => {
        if (cancelled) { URL.revokeObjectURL(u); return }
        created = u
        setUrl(u)
      })
      .catch((e: unknown) => { if (!cancelled) setError(toUserMessage(e)) })
    return () => {
      cancelled = true
      if (created) URL.revokeObjectURL(created)
    }
  }, [segment.id])

  const remove = async () => {
    if (!confirming) { setConfirming(true); return }
    setBusy(true)
    try {
      await recordingService.remove(segment.id)
      onDeleted()
    } catch (e) {
      setError(toUserMessage(e))
      setBusy(false)
    }
  }

  return (
    <div>
      {error && <p role="alert" className="mb-4 text-sm text-rose-600">{error}</p>}
      {url
        ? <video src={url} controls autoPlay muted onEnded={onEnded} aria-label={`Recording from ${time(segment.started_at)}`} className="aspect-video max-h-[65vh] w-full rounded-lg border border-line bg-black" />
        : !error && <p className="flex aspect-video max-h-[65vh] w-full items-center justify-center text-sm text-ink-muted">Opening…</p>}
      <div className="mt-3 flex items-center justify-between gap-3 text-sm text-ink-muted">
        <span>{time(segment.started_at)} – {time(segment.ended_at)}</span>
        <Button onClick={() => void remove()} disabled={busy}><Trash2 size={15} aria-hidden /> {confirming ? 'Delete this part permanently?' : 'Delete this part'}</Button>
      </div>
    </div>
  )
}
