import { apiClient } from '@/services/apiClient'
import type { ActivityReport, ActivityTimeline, IdleRequest, IdleRequestStatus, WebsiteUsageSummary } from '@/types/activity'

export const activityService = {
  /** Per employee and day: application time, active and idle time. Scoped by the backend to the user's role. */
  async report(params: { date_from?: string; date_to?: string }): Promise<ActivityReport> {
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v))
    return (await apiClient.get<ActivityReport>('/activity/report', { params: clean })).data
  },
  /** Time on each website domain in browsers. Domains only: the backend never stores full addresses. */
  async websites(params: { date_from?: string; date_to?: string }): Promise<WebsiteUsageSummary> {
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v))
    return (await apiClient.get<WebsiteUsageSummary>('/activity/websites', { params: clean })).data
  },
  /** One day, event by event (apps with their website domain, and active/idle periods).
   *  Without employee_id: the signed-in user's own day. Managers/admins may pass an employee in their scope. */
  async timeline(params: { employee_id?: string; day?: string }): Promise<ActivityTimeline> {
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v))
    return (await apiClient.get<ActivityTimeline>('/activity/timeline', { params: clean })).data
  },
  /** Employee: ask for one of my idle segments to count as work. Stays idle until an admin approves it. */
  async requestIdleWork(clientEventId: string, reason: string): Promise<IdleRequest> {
    return (await apiClient.post<IdleRequest>('/activity/idle/requests', { client_event_id: clientEventId, reason })).data
  },
  /** Employee: my own idle requests. */
  async myIdleRequests(status?: IdleRequestStatus): Promise<IdleRequest[]> {
    return (await apiClient.get<IdleRequest[]>('/activity/idle/requests/mine', { params: status ? { status } : {} })).data
  },
  /** Admin/manager: requests to review (managers: own department). */
  async idleRequests(status?: IdleRequestStatus): Promise<IdleRequest[]> {
    return (await apiClient.get<IdleRequest[]>('/activity/idle/requests', { params: status ? { status } : {} })).data
  },
  /** Admin/manager: approve (counts as work) or reject (stays idle). */
  async decideIdleRequest(id: string, decision: 'APPROVE' | 'REJECT', note?: string): Promise<IdleRequest> {
    return (await apiClient.post<IdleRequest>(`/activity/idle/requests/${id}/decision`, { decision, note: note || undefined })).data
  },
}
