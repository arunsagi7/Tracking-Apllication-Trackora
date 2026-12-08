import { Coffee, Globe, Monitor } from 'lucide-react'
import { useMemo, useState } from 'react'
import { formatDuration } from '@/utils/analytics'
import { appDisplayName } from '@/utils/appNames'
import { cn } from '@/utils/cn'
import { mergeTimeline } from '@/utils/activityTimeline'
import type { ActivityTimeline } from '@/types/activity'

/** One day, entry by entry: which application (and which website tab in a browser) and for how long. */
export function ActivityTimelineList({ timeline }: { timeline: ActivityTimeline }) {
  const [websitesOnly, setWebsitesOnly] = useState(false)
  const entries = useMemo(() => mergeTimeline(timeline), [timeline])
  const shown = websitesOnly ? entries.filter((e) => e.domain) : entries
  const fmt = useMemo(() => {
    try {
      return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', timeZone: timeline.timezone })
    } catch {
      return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })
    }
  }, [timeline.timezone])

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-xs text-ink-muted">{shown.length} entr{shown.length === 1 ? 'y' : 'ies'} · times in {timeline.timezone}</p>
        <label className="flex items-center gap-2 text-xs text-ink-muted">
          <input type="checkbox" checked={websitesOnly} onChange={(e) => setWebsitesOnly(e.target.checked)} />
          Websites only
        </label>
      </div>
      {shown.length === 0 ? (
        <p className="py-6 text-center text-sm text-ink-muted">
          {websitesOnly ? 'No website time recorded on this day.' : 'No activity recorded on this day.'}
        </p>
      ) : (
        <ol className="max-h-[28rem] divide-y divide-line overflow-y-auto rounded-lg border border-line" aria-label="Activity timeline">
          {shown.map((e) => (
            <li key={e.key} className={cn('flex items-center gap-3 px-3 py-2 text-sm', e.kind === 'IDLE' && 'bg-amber-50/60')}>
              <span className="w-28 shrink-0 tabular-nums text-xs text-ink-muted">
                {fmt.format(new Date(e.start))} – {fmt.format(new Date(e.end))}
              </span>
              {e.kind === 'IDLE' ? (
                <span className="flex flex-1 items-center gap-2 text-amber-700"><Coffee size={14} aria-hidden /> Idle</span>
              ) : (
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  {e.domain ? <Globe size={14} className="shrink-0 text-sky-500" aria-hidden /> : <Monitor size={14} className="shrink-0 text-ink-faint" aria-hidden />}
                  <span className="truncate text-ink">{appDisplayName(e.app)}</span>
                  {e.domain && (
                    <span className="truncate rounded-full bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-700">{e.domain}</span>
                  )}
                </span>
              )}
              <span className="shrink-0 tabular-nums text-xs text-ink-muted">{formatDuration(e.seconds)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
