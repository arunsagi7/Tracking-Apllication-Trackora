import { AppWindow, Globe } from 'lucide-react'
import { useState } from 'react'
import { UsageBars } from '@/components/activity/UsageBars'
import { DataState } from '@/components/analytics/DataState'
import { PageHeader } from '@/components/common/PageHeader'
import { useRemote } from '@/hooks/useRemote'
import { meService } from '@/services/meService'
import { presetRange, type Preset } from '@/utils/analytics'

const RANGES: { value: Preset; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
]

/** The employee's OWN applications and websites: exactly what Trackora recorded about them. */
export default function MyAppsPage() {
  const [range, setRange] = useState<Preset>('today')
  const summary = useRemote(`my-apps:${range}`, () => meService.activitySummary(presetRange(range, '', '')))
  const apps = summary.data?.apps ?? []
  const websites = summary.data?.websites ?? []

  return (
    <>
      <PageHeader
        title="Applications"
        description="The applications and websites you used while clocked in, and for how long. For websites only the domain is recorded."
        actions={
          <label className="flex items-center gap-2 text-sm text-ink-muted">
            Period
            <select value={range} onChange={(e) => setRange(e.target.value as Preset)}
              className="rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink">
              {RANGES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </label>
        }
      />
      <DataState loading={summary.loading} error={summary.error} hasData={summary.data !== null} onRetry={summary.reload}
        empty={false}>
        <div className="grid gap-6 lg:grid-cols-2">
          <UsageBars title="Applications" icon={AppWindow}
            items={apps.map((a) => ({ label: a.app_name, seconds: a.total_seconds }))}
            emptyText="No application time recorded for this period." />
          <UsageBars title="Websites" icon={Globe}
            description="Chrome, Edge, Firefox, Brave and Opera. Domain only, never the full address."
            items={websites.map((w) => ({ label: w.domain, seconds: w.total_seconds }))}
            emptyText="No website time recorded for this period." />
        </div>
      </DataState>
    </>
  )
}
