import { CalendarCheck, ChartColumn, Clock, LayoutGrid } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Card } from '@/components/common/Card'
import { PageHeader } from '@/components/common/PageHeader'
import { useAuthStore } from '@/stores/authStore'

interface ReportType {
  title: string
  description: string
  icon: LucideIcon
  to: string
  action: string
}

const REPORTS: ReportType[] = [
  { title: 'Productivity report', description: 'Attendance, active and idle time per employee, with search, sorting and CSV export.', icon: ChartColumn, to: '/analytics?tab=employees', action: 'Open employee report' },
  { title: 'Attendance report', description: 'Check-in, check-out and lateness records for each day.', icon: CalendarCheck, to: '/attendance', action: 'Open attendance' },
  { title: 'Working hours report', description: 'Daily, weekly and monthly attendance, active and idle hours.', icon: Clock, to: '/analytics?tab=trends', action: 'Open trends' },
  { title: 'Application usage report', description: 'Time per application, usage distribution and admin-defined categories.', icon: LayoutGrid, to: '/analytics?tab=applications', action: 'Open application usage' },
]

export default function ReportsPage() {
  const role = useAuthStore((s) => s.user?.role)
  const canSeeAnalytics = role === 'SUPER_ADMIN' || role === 'ADMIN' || role === 'MANAGER'
  return (
    <>
      <PageHeader title="Reports" description="Open a report and export it as CSV." />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {REPORTS.map(({ title, description, icon: Icon, to, action }) => {
          const allowed = canSeeAnalytics || to === '/attendance'
          return (
            <Card key={title} className="flex items-start gap-4 p-5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
                <Icon size={20} aria-hidden />
              </div>
              <div className="flex-1">
                <h2 className="text-base font-semibold text-ink">{title}</h2>
                <p className="mt-1 text-sm text-ink-muted">{description}</p>
                {allowed ? (
                  <Link to={to} className="mt-4 inline-flex rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-brand-700">{action}</Link>
                ) : (
                  <p className="mt-4 text-xs text-ink-faint">Available to managers and administrators.</p>
                )}
              </div>
            </Card>
          )
        })}
      </div>
    </>
  )
}
