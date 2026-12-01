import { apiClient } from '@/services/apiClient'
import type {
  LeaveDecisionInput,
  LeavePage,
  LeaveRequest,
  LeaveRequestInput,
  LeaveStatus,
} from '@/types/leave'

/** Drop undefined / empty / null params so the backend uses its own defaults. */
function clean<T extends object>(params: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== '' && v !== null),
  ) as Partial<T>
}

/**
 * Leave / permission requests. The employee and organization are always taken from the sign-in,
 * never sent from the client (same convention as attendanceService).
 */
export const leaveService = {
  async create(input: LeaveRequestInput): Promise<LeaveRequest> {
    const { data } = await apiClient.post<LeaveRequest>('/leave-requests/', clean(input))
    return data
  },
  async listMine(params: { page: number; page_size: number }): Promise<LeavePage> {
    const { data } = await apiClient.get<LeavePage>('/leave-requests/mine', { params })
    return data
  },
  async listForReview(params: { page: number; page_size: number; status?: LeaveStatus }): Promise<LeavePage> {
    const { data } = await apiClient.get<LeavePage>('/leave-requests/', { params: clean(params) })
    return data
  },
  async decide(id: string, input: LeaveDecisionInput): Promise<LeaveRequest> {
    const { data } = await apiClient.post<LeaveRequest>(`/leave-requests/${id}/decision`, input)
    return data
  },
}
