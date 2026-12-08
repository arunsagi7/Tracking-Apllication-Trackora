import { ChevronDown, ChevronRight, Globe } from 'lucide-react'
import { useState } from 'react'
import { formatDuration } from '@/utils/analytics'
import { appDisplayName } from '@/utils/appNames'
import { cn } from '@/utils/cn'

export interface AppWithWebsites {
  app_name: string
  seconds: number
  websites: { domain: string; seconds: number }[]
}

/**
 * Applications ranked by time. A browser row can be expanded to show the websites (tab domains)
 * used inside it, e.g. Google Chrome → linkedin.com 1h 10m, github.com 20m.
 */
export function AppWebsiteList({ apps, emptyText, defaultOpen = true }: { apps: AppWithWebsites[]; emptyText: string; defaultOpen?: boolean }) {
  const [closed, setClosed] = useState<Set<string>>(() => (defaultOpen ? new Set() : new Set(apps.map((a) => a.app_name))))
  const max = Math.max(1, ...apps.map((a) => a.seconds))
  if (apps.length === 0) return <p className="py-6 text-center text-sm text-ink-muted">{emptyText}</p>

  const toggle = (name: string) =>
    setClosed((s) => {
      const next = new Set(s)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })

  return (
    <ul className="space-y-3">
      {apps.map((a) => {
        const hasSites = a.websites.length > 0
        const open = hasSites && !closed.has(a.app_name)
        const siteMax = Math.max(1, ...a.websites.map((w) => w.seconds))
        return (
          <li key={a.app_name}>
            <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
              {hasSites ? (
                <button
                  type="button"
                  onClick={() => toggle(a.app_name)}
                  aria-expanded={open}
                  className="flex min-w-0 items-center gap-1 font-medium text-ink hover:text-brand-700"
                >
                  {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
                  <span className="truncate">{appDisplayName(a.app_name)}</span>
                  <span className="shrink-0 text-xs font-normal text-ink-faint">· {a.websites.length} website{a.websites.length === 1 ? '' : 's'}</span>
                </button>
              ) : (
                <span className="truncate font-medium text-ink" title={a.app_name}>{appDisplayName(a.app_name)}</span>
              )}
              <span className="shrink-0 tabular-nums text-ink-muted">{formatDuration(a.seconds)}</span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-100" aria-hidden>
              <div className="h-1.5 rounded-full bg-brand-500" style={{ width: `${Math.max(2, (a.seconds / max) * 100)}%` }} />
            </div>
            {open && (
              <ul aria-label={`Websites in ${appDisplayName(a.app_name)}`} className="mt-2 space-y-1.5 border-l-2 border-brand-100 pl-4">
                {a.websites.map((w) => (
                  <li key={w.domain} className="text-xs">
                    <div className="flex items-center justify-between gap-3">
                      <span className="flex min-w-0 items-center gap-1.5 text-ink">
                        <Globe size={12} className="shrink-0 text-ink-faint" aria-hidden />
                        <span className="truncate">{w.domain}</span>
                      </span>
                      <span className="shrink-0 tabular-nums text-ink-muted">{formatDuration(w.seconds)}</span>
                    </div>
                    <div className="mt-0.5 h-1 rounded-full bg-slate-100" aria-hidden>
                      <div className={cn('h-1 rounded-full bg-sky-400')} style={{ width: `${Math.max(2, (w.seconds / siteMax) * 100)}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </li>
        )
      })}
    </ul>
  )
}
