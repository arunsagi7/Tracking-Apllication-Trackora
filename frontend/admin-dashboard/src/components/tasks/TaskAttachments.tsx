import { type ChangeEvent, useRef, useState } from 'react'
import { Download, Paperclip, Trash2, Upload } from 'lucide-react'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { toUserMessage } from '@/utils/apiError'
import { fileToBase64, formatBytes } from '@/utils/task'

/** Lists a task's attachments with upload / download / delete. The backend enforces who may delete. */
export function TaskAttachments({ taskId, canUpload = true }: { taskId: string; canUpload?: boolean }) {
  const { data, loading, error, reload } = useRemote(`task-att-${taskId}`, () => taskService.listAttachments(taskId))
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  const onPick = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    if (files.length === 0) return
    setMsg(null)
    setBusy(true)
    try {
      for (const file of files) {
        const content_base64 = await fileToBase64(file)
        await taskService.addAttachment(taskId, { filename: file.name, content_type: file.type, content_base64 })
      }
      reload()
    } catch (err) {
      setMsg(toUserMessage(err))
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const remove = async (id: string) => {
    setBusy(true)
    setMsg(null)
    try {
      await taskService.deleteAttachment(taskId, id)
      reload()
    } catch (err) {
      setMsg(toUserMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const items = data ?? []
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-ink-faint">
          <Paperclip size={14} aria-hidden /> Attachments
        </p>
        {canUpload && (
          <>
            <input ref={fileRef} type="file" multiple className="hidden" onChange={(e) => void onPick(e)} />
            <button
              type="button"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1 text-xs font-medium text-ink-muted hover:bg-slate-50 disabled:opacity-50"
            >
              <Upload size={13} aria-hidden /> {busy ? 'Uploading…' : 'Upload'}
            </button>
          </>
        )}
      </div>
      {msg && <p className="mb-2 text-xs text-rose-600">{msg}</p>}
      {loading && !data ? (
        <p className="text-xs text-ink-muted">Loading…</p>
      ) : error ? (
        <p className="text-xs text-rose-600">{error}</p>
      ) : items.length === 0 ? (
        <p className="text-xs text-ink-faint">No attachments.</p>
      ) : (
        <ul className="space-y-1.5">
          {items.map((a) => (
            <li key={a.id} className="flex items-center justify-between rounded-lg border border-line px-3 py-2 text-sm">
              <div className="min-w-0">
                <p className="truncate text-ink">{a.filename}</p>
                <p className="text-xs text-ink-faint">
                  {formatBytes(a.size_bytes)}
                  {a.uploaded_by_name ? ` · ${a.uploaded_by_name}` : ''}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => void taskService.downloadAttachment(taskId, a.id, a.filename)}
                  className="rounded-md p-1.5 text-ink-muted hover:bg-slate-100"
                  title="Download"
                >
                  <Download size={15} aria-hidden />
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void remove(a.id)}
                  className="rounded-md p-1.5 text-ink-muted hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                  title="Delete"
                >
                  <Trash2 size={15} aria-hidden />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
