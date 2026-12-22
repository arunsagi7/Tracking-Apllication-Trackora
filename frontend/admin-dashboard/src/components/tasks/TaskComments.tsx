import { type FormEvent, useState } from 'react'
import { MessageSquare, Send } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { toUserMessage } from '@/utils/apiError'

export function TaskComments({ taskId }: { taskId: string }) {
  const { data, loading, error, reload } = useRemote(`task-comments-${taskId}`, () => taskService.listComments(taskId))
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  const post = async (e: FormEvent) => {
    e.preventDefault()
    if (!text.trim()) return
    setBusy(true)
    setMsg(null)
    try {
      await taskService.addComment(taskId, text.trim())
      setText('')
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
      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-ink-faint">
        <MessageSquare size={14} aria-hidden /> Comments
      </p>
      {loading && !data ? (
        <p className="text-xs text-ink-muted">Loading…</p>
      ) : error ? (
        <p className="text-xs text-rose-600">{error}</p>
      ) : items.length === 0 ? (
        <p className="text-xs text-ink-faint">No comments yet.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((c) => (
            <li key={c.id} className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
              <p className="whitespace-pre-wrap text-ink">{c.text}</p>
              <p className="mt-0.5 text-xs text-ink-faint">
                {c.actor_name ?? 'Someone'} · {new Date(c.created_at).toLocaleString()}
              </p>
            </li>
          ))}
        </ul>
      )}
      <form className="mt-2 flex gap-2" onSubmit={(e) => void post(e)}>
        <input
          className="flex-1 rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100"
          placeholder="Write a comment…"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Button type="submit" variant="primary" className="!bg-[#D14E9A] hover:!bg-[#B83681]" disabled={busy || !text.trim()}>
          <Send size={15} aria-hidden />
        </Button>
      </form>
      {msg && <p className="mt-1 text-xs text-rose-600">{msg}</p>}
    </div>
  )
}
