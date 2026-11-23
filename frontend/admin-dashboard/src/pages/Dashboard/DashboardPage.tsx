import { OverviewTab } from '@/components/analytics/OverviewTab'
import { useAnalyticsFilters } from '@/hooks/useAnalyticsFilters'

/** Workforce overview. Every number comes from the backend (attendance and activity); nothing is sample data. */
export default function DashboardPage() {
  const filters = useAnalyticsFilters('7d')
  return <OverviewTab filters={filters} />
}
