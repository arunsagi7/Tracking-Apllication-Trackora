import { Bell, CheckCheck } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { createPortal } from 'react-dom'
import { notificationService, type AppNotification } from '@/services/notificationService'
import { cn } from '@/utils/cn'

const POLL_MS = 30_000

function ago(iso: string, now = Date.now()): string {
  const mins = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000))
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.round(hours / 24)}d ago`
}

/**
 * Header bell for every signed-in user: shows the real unread count (polled), lists recent notifications,
 * and opening one marks only that one read (10 → 9) before following its link.
 */
export function NotificationBell() {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [count, setCount] = useState(0)
  const [items, setItems] = useState<AppNotification[] | null>(null)
  const [error, setError] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null)
  const [panelRef, setPanelRef] = useState<HTMLDivElement | null>(null)
  useEffect(() => {
    const handler = (event: MouseEvent) => {
      const target = event.target as Node
      if (!rootRef.current?.contains(target) && !panelRef?.contains(target)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [panelRef])

  const refreshCount = useCallback(() => {
    notificationService.unreadCount().then(setCount).catch(() => undefined)
  }, [])

  useEffect(() => {
    refreshCount()
    const timer = window.setInterval(refreshCount, POLL_MS)
    window.addEventListener('focus', refreshCount)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshCount)
    }
  }, [refreshCount])

  const toggle = () => {
    const next = !open
    setOpen(next)
    if (!next) return
    setError(false)
    notificationService.list()
      .then((list) => {
        setItems(list)
        setCount(list.filter((n) => !n.is_read).length)
      })
      .catch(() => setError(true))
    refreshCount()
  }

  const openOne = async (n: AppNotification) => {
    if (!n.is_read) {
      setItems((list) => list?.map((x) => (x.id === n.id ? { ...x, is_read: true } : x)) ?? list)
      setCount((c) => Math.max(0, c - 1))
      try {
        await notificationService.markRead(n.id)
      } catch {
        refreshCount()
      }
    }
    if (n.action_url) {
      setOpen(false)
      navigate(n.action_url)
    }
  }

  const markAll = async () => {
    setItems((list) => list?.map((x) => ({ ...x, is_read: true })) ?? list)
    setCount(0)
    try {
      await notificationService.markAllRead()
    } catch {
      refreshCount()
    }
  }

  const label = count > 0 ? `Notifications, ${count} unread` : 'Notifications'

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={toggle}
        className="relative rounded-lg p-2 text-ink-muted hover:bg-slate-100"
        aria-label={label}
        aria-expanded={open}
        ref={setAnchor}
      >
        <Bell size={20} />
        {count > 0 && (
          <span
            data-testid="notification-count"
            className="absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-none text-white"
          >
            {count > 9 ? '9+' : count}
          </span>
        )}
      </button>
      {open && createPortal(
        <div
          ref={setPanelRef}
          className="fixed z-[100] w-80 rounded-xl border border-line bg-white p-2 shadow-pop"
          style={{
            top: anchor ? anchor.getBoundingClientRect().bottom + 8 : 72,
            right: anchor ? Math.max(8, window.innerWidth - anchor.getBoundingClientRect().right) : 8,
          }}
        >
          <div className="flex items-center justify-between px-2 py-1.5">
            <p className="text-xs font-semibold uppercase tracking-wide text-ink-faint">Notifications</p>
            {count > 0 && (
              <button type="button" onClick={() => void markAll()} className="flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline">
                <CheckCheck size={14} aria-hidden /> Mark all read
              </button>
            )}
          </div>
          {error && <p className="px-2 py-2 text-sm text-red-600">Couldn't load notifications.</p>}
          {!error && items === null && <p className="px-2 py-2 text-sm text-ink-muted">Loading…</p>}
          {!error && items?.length === 0 && <p className="px-2 py-2 text-sm text-ink-muted">No notifications yet.</p>}
          {!error && items && items.length > 0 && (
            <ul className="max-h-96 overflow-y-auto">
              {items.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => void openOne(n)}
                    className={cn('flex w-full gap-2 rounded-lg px-2 py-2 text-left hover:bg-slate-50', !n.is_read && 'bg-brand-50/60')}
                  >
                    <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', n.is_read ? 'bg-transparent' : 'bg-brand-600')} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className={cn('block truncate text-sm', n.is_read ? 'text-ink-muted' : 'font-semibold text-ink')}>{n.title}</span>
                      {n.message && <span className="line-clamp-2 block text-xs text-ink-muted">{n.message}</span>}
                      <span className="block text-[11px] text-ink-faint">
                        {n.sender_name ? `${n.sender_name} · ` : ''}{ago(n.created_at)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>,
        document.body,
      )}
    </div>
  )
}
