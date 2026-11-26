import { OverviewTab } from '@/components/analytics/OverviewTab'
import PlatformOverview from '@/pages/Dashboard/PlatformOverview'
import { useAnalyticsFilters } from '@/hooks/useAnalyticsFilters'
import { useAuthStore } from '@/stores/authStore'

/**
 * Workforce overview. Every number comes from the backend (attendance and activity); nothing is sample data.
 * SUPER_ADMIN accounts belong to the platform organization and have no workforce of their own, so they get
 * the platform-level overview instead of an empty attendance/activity dashboard.
 */
export default function DashboardPage() {
  const role = useAuthStore((s) => s.user?.role)
  const filters = useAnalyticsFilters('7d')

  if (role === 'SUPER_ADMIN') return <PlatformOverview />
  return <OverviewTab filters={filters} />
}
