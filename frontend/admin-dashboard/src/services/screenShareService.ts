import { apiClient } from '@/services/apiClient'
import type { Page } from '@/types/employee'
import type { MonitorList, ShareMode, ShareRequest, ShareSession, ViewerToken } from '@/types/screenShare'

/** Control plane for live screen sharing (consent requests and authorized direct views). Video never goes through this API. */
export const screenShareService = {
  async employees(): Promise<MonitorList> {
    return (await apiClient.get<MonitorList>('/screen-share/employees')).data
  },
  async request(employeeId: string): Promise<ShareRequest> {
    return (await apiClient.post<ShareRequest>('/screen-share/requests', { employee_id: employeeId })).data
  },
  /**
   * Start a direct live view. The server checks the organization's authorization, the employee's policy acceptance,
   * the work session, role and department, and refuses (no credentials) when any check fails.
   * The reason is required, stored in the audit log and shown to the employee.
   */
  async startDirect(employeeId: string, reason: string): Promise<ShareRequest> {
    return (await apiClient.post<ShareRequest>('/screen-share/direct', { employee_id: employeeId, reason })).data
  },
  async get(requestId: string): Promise<ShareRequest> {
    return (await apiClient.get<ShareRequest>(`/screen-share/requests/${requestId}`)).data
  },
  /** Consent: only after the employee approved. Direct: only while the authorization is in force. Only for the person who asked. */
  async viewerToken(requestId: string): Promise<ViewerToken> {
    return (await apiClient.post<ViewerToken>(`/screen-share/requests/${requestId}/viewer-token`)).data
  },
  async stop(requestId: string): Promise<ShareRequest> {
    return (await apiClient.post<ShareRequest>(`/screen-share/requests/${requestId}/stop`)).data
  },
  /** Viewing history with reasons (administrators only). */
  async sessions(params: { page: number; page_size: number; employee_id?: string; mode?: ShareMode }): Promise<Page<ShareSession>> {
    return (await apiClient.get<Page<ShareSession>>('/screen-share/sessions', { params })).data
  },
}
