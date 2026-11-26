import { apiClient } from '@/services/apiClient'
import type { Page } from '@/types/employee'
import type { MyActivitySummary, SessionWithDate } from '@/types/me'

function clean<T extends object>(params: T): Partial<T> {
  return Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== '')) as Partial<T>
}

/** Every call here resolves to the signed-in employee's OWN data; the backend enforces the isolation. */
export const meService = {
  async activitySummary(params: { date_from?: string; date_to?: string }): Promise<MyActivitySummary> {
    const { data } = await apiClient.get<MyActivitySummary>('/activity/my-summary', { params: clean(params) })
    return data
  },
  async sessions(params: { page: number; page_size: number; date_from?: string; date_to?: string }): Promise<Page<SessionWithDate>> {
    const { data } = await apiClient.get<Page<SessionWithDate>>('/attendance/my-sessions', { params: clean(params) })
    return data
  },
}
