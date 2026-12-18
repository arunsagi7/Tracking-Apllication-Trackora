import { useEffect, useState } from 'react'
import { Eye, Image, Trash2 } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { Modal } from '@/components/common/Modal'
import { PageHeader } from '@/components/common/PageHeader'
import { useRemote } from '@/hooks/useRemote'
import { screenshotService, type ScreenshotRecord } from '@/services/screenshotService'
import { useAuthStore } from '@/stores/authStore'
import { toUserMessage } from '@/utils/apiError'

const PAGE_SIZE = 50
const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })

export default function ScreenshotsPage() {
  const role = useAuthStore((s) => s.user?.role)
  const isAdmin = role === 'ADMIN' || role === 'SUPER_ADMIN'
  const settings = useRemote('screenshot-settings', () => screenshotService.settings(), true, { live: false })

  if (!settings.data) {
    return (
      <>
        <PageHeader title="Screenshots" />
        <Card>
          {settings.error
            ? <p role="alert" className="px-6 py-10 text-center text-sm text-rose-600">{settings.error}</p>
            : <p className="px-6 py-10 text-center text-sm text-ink-muted">Loading…</p>}
        </Card>
      </>
    )
  }
  if (!settings.data.enabled) {
    return (
      <>
        <PageHeader title="Screenshots" />
        <Card>
          <EmptyState icon={Image} title="Screenshots are not collected" description="Screenshots are switched off for your organization, and the monitoring policy your employees accept says so." />
        </Card>
      </>
    )
  }
  if (!isAdmin) {
    return (
      <>
        <PageHeader title="Screenshots" />
        <Card>
          <EmptyState icon={Image} title="Administrators only" description="Only administrators of your organization can open screenshots." />
        </Card>
      </>
    )
  }
  return <ScreenshotList interval={settings.data.interval_minutes} retention={settings.data.retention_days} />
}

function ScreenshotList({ interval, retention }: { interval: number; retention: number }) {
  const [day, setDay] = useState('')
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState<ScreenshotRecord | null>(null)
  const list = useRemote(`screenshots-${day}-${page}`, () => screenshotService.list({ page, page_size: PAGE_SIZE, day }))
  const items = list.data?.items ?? []
  const pages = list.data?.pages ?? 0

  return (
    <>
      <PageHeader
        title="Screenshots"
        description={`Taken about every ${interval} minutes while an employee is clocked in and not on a break. Deleted after ${retention} days. Every time one is opened, it is logged.`}
      />
      <label className="flex items-center gap-2 text-sm text-ink-muted">
        Day
        <input type="date" value={day} onChange={(e) => { setDay(e.target.value); setPage(1) }} className="rounded-lg border border-line bg-white px-3 py-1.5 text-sm text-ink" />
      </label>
      <Card>
        {list.loading && !list.data ? (
          <p className="px-6 py-10 text-center text-sm text-ink-muted">Loading…</p>
        ) : list.error ? (
          <p role="alert" className="px-6 py-10 text-center text-sm text-rose-600">{list.error}</p>
        ) : items.length === 0 ? (
          <EmptyState icon={Image} title="No screenshots" description="There are none for this day. Employees are included only after they accept the current monitoring policy." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-faint">
                  <th className="px-6 py-3 font-medium">Employee</th>
                  <th className="px-6 py-3 font-medium">Taken</th>
                  <th className="px-6 py-3 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody>
                {items.map((s) => (
                  <tr key={s.id} className="border-b border-line/70 last:border-0">
                    <td className="px-6 py-3">
                      <p className="font-medium text-ink">{s.employee_name}</p>
                      <p className="text-xs text-ink-faint">{s.employee_code}</p>
                    </td>
                    <td className="px-6 py-3 text-ink-muted">{when(s.captured_at)}</td>
                    <td className="px-6 py-3 text-right">
                      <Button onClick={() => setOpen(s)}><Eye size={15} aria-hidden /> Open</Button>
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
      {open && <ScreenshotViewer shot={open} onClose={() => setOpen(null)} onDeleted={() => { setOpen(null); list.reload() }} />}
    </>
  )
}

function ScreenshotViewer({ shot, onClose, onDeleted }: { shot: ScreenshotRecord; onClose: () => void; onDeleted: () => void }) {
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    let created: string | null = null
    screenshotService.image(shot.id)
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
  }, [shot.id])

  const remove = async () => {
    if (!confirming) { setConfirming(true); return }
    setBusy(true)
    try {
      await screenshotService.remove(shot.id)
      onDeleted()
    } catch (e) {
      setError(toUserMessage(e))
      setBusy(false)
    }
  }

  return (
    <Modal title={shot.employee_name} description={when(shot.captured_at)} onClose={onClose} busy={busy} panelClassName="!max-w-5xl">
      <div className="p-6">
        {error && <p role="alert" className="mb-4 text-sm text-rose-600">{error}</p>}
        {url
          ? <img src={url} alt={`Screen of ${shot.employee_name}, ${when(shot.captured_at)}`} className="max-h-[70vh] w-full rounded-lg border border-line object-contain" />
          : !error && <p className="py-16 text-center text-sm text-ink-muted">Opening…</p>}
        <div className="mt-4 flex justify-end">
          <Button onClick={() => void remove()} disabled={busy}><Trash2 size={15} aria-hidden /> {confirming ? 'Delete permanently?' : 'Delete'}</Button>
        </div>
      </div>
    </Modal>
  )
}
