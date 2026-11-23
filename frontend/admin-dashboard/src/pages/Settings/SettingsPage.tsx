import type { ReactNode } from 'react'
import { Card } from '@/components/common/Card'
import { DemoBanner } from '@/components/common/DemoBanner'
import { PageHeader } from '@/components/common/PageHeader'
import { AttendanceRulesSettings } from '@/components/settings/AttendanceRulesSettings'
import { OrganizationSettings } from '@/components/settings/OrganizationSettings'

function ToggleRow({ label, description }: { label: string; description: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div>
        <p className="text-sm font-medium text-ink">{label}</p>
        <p className="text-xs text-ink-muted">{description}</p>
      </div>
      <input type="checkbox" disabled aria-label={label} className="h-4 w-4 cursor-not-allowed accent-brand-600" />
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="p-5">
      <h2 className="text-base font-semibold text-ink">{title}</h2>
      <div className="mt-4">{children}</div>
    </Card>
  )
}

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" description="Organization, notifications and privacy preferences." />

      <OrganizationSettings />

      <AttendanceRulesSettings />

      <DemoBanner title="Layout preview">The Organization and Attendance rules sections above are live. The sections below are layout previews and stay disabled until backend support exists.</DemoBanner>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Section title="Notifications">
          <div className="divide-y divide-line">
            <ToggleRow label="Email notifications" description="Receive summaries by email." />
            <ToggleRow label="Idle alerts" description="Notify when employees stay idle." />
          </div>
        </Section>
        <Section title="Monitoring & privacy policy">
          <div className="divide-y divide-line">
            <ToggleRow label="Require employee consent" description="Show a consent notice before tracking starts." />
            <ToggleRow label="Work-hours-only tracking" description="Pause tracking outside scheduled hours." />
          </div>
        </Section>
        <Section title="Security">
          <div className="divide-y divide-line">
            <ToggleRow label="Two-factor authentication" description="Require a second factor for admins." />
            <ToggleRow label="Session timeout" description="Sign out inactive admins automatically." />
          </div>
        </Section>
      </div>
    </>
  )
}
