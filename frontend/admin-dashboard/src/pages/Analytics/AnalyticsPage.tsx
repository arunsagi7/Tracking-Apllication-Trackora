import { useSearchParams } from 'react-router-dom'
import { ApplicationsTab } from '@/components/analytics/ApplicationsTab'
import { DepartmentsTab } from '@/components/analytics/DepartmentsTab'
import { EmployeesTab } from '@/components/analytics/EmployeesTab'
import { FilterBar } from '@/components/analytics/FilterBar'
import { IdleTab } from '@/components/analytics/IdleTab'
import { OverviewTab } from '@/components/analytics/OverviewTab'
import { TrendsTab } from '@/components/analytics/TrendsTab'
import { AccessRestricted } from '@/components/common/AccessRestricted'
import { PageHeader } from '@/components/common/PageHeader'
import { useAnalyticsFilters } from '@/hooks/useAnalyticsFilters'
import { useDepartments } from '@/hooks/useDepartments'
import { useRemote } from '@/hooks/useRemote'
import { analyticsService } from '@/services/analyticsService'
import { useAuthStore } from '@/stores/authStore'

const TABS = [
  { id: 'overview', label: 'Overview', filters: { department: true, employee: true } },
  { id: 'employees', label: 'Employees', filters: { department: true, employee: false } },
  { id: 'applications', label: 'Applications', filters: { department: true, employee: true } },
  { id: 'idle', label: 'Idle time', filters: { department: true, employee: true } },
  { id: 'trends', label: 'Daily / weekly / monthly', filters: { department: true, employee: true } },
  { id: 'departments', label: 'Departments', filters: { department: true, employee: false } },
] as const

type TabId = (typeof TABS)[number]['id']

export default function AnalyticsPage() {
  const user = useAuthStore((s) => s.user)
  const [searchParams, setSearchParams] = useSearchParams()
  const isManager = user?.role === 'MANAGER'
  const canAccess = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN' || isManager
  const canEditCategories = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN'

  const requested = searchParams.get('tab')
  const tab: TabId = TABS.find((t) => t.id === requested)?.id ?? 'overview'
  const active = TABS.find((t) => t.id === tab) ?? TABS[0]

  const filters = useAnalyticsFilters()
  const { departments } = useDepartments(canAccess && !isManager)
  const people = useRemote(`people:${filters.departmentId}`, () => analyticsService.employees({ department_id: filters.departmentId || undefined, sort_by: 'name', page_size: 100 }), canAccess)

  if (!canAccess) {
    return (
      <>
        <PageHeader title="Analytics" />
        <AccessRestricted description="Productivity analytics are available to managers and administrators." />
      </>
    )
  }

  return (
    <div className="space-y-5 [--color-ink-muted:#6B7280] [--color-ink:#1F2937] [--color-line:#E5E7EB]">
      <PageHeader
        title="Productivity analytics"
        description={isManager ? 'Attendance, activity and application use for your department.' : 'Attendance, activity and application use across your organization.'}
      />
      <div role="tablist" aria-label="Analytics sections" className="flex flex-wrap gap-1 border-b border-line">
        {TABS.map((t) => (
          <button key={t.id} role="tab" type="button" aria-selected={t.id === tab} onClick={() => setSearchParams({ tab: t.id })}
            className={`-mb-px border-b-2 px-4 py-2.5 text-sm font-medium ${t.id === tab ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-muted hover:text-ink'}`}>
            {t.label}
          </button>
        ))}
      </div>
      <FilterBar filters={filters} departments={departments} showDepartment={!isManager && active.filters.department} showEmployee={active.filters.employee}
        employees={(people.data?.items ?? []).map((e) => ({ id: e.employee_id, label: `${e.employee_name} (${e.employee_code})` }))} timezone={people.data?.timezone} />
      <div role="tabpanel">
        {tab === 'overview' && <OverviewTab filters={filters} />}
        {tab === 'employees' && <EmployeesTab filters={filters} />}
        {tab === 'applications' && <ApplicationsTab filters={filters} canEditCategories={canEditCategories} />}
        {tab === 'idle' && <IdleTab filters={filters} />}
        {tab === 'trends' && <TrendsTab filters={filters} />}
        {tab === 'departments' && <DepartmentsTab filters={filters} />}
      </div>
    </div>
  )
}
