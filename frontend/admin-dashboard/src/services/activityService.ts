import { apiClient } from '@/services/apiClient'
import type { ActivityReport } from '@/types/activity'

export const activityService = {
  /** Per employee and day: application time, active and idle time. Scoped by the backend to the user's role. */
  async report(params: { date_from?: string; date_to?: string }): Promise<ActivityReport> {
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v))
    return (await apiClient.get<ActivityReport>('/activity/report', { params: clean })).data
  },
}
