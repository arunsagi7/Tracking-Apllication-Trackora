import { apiClient } from '@/services/apiClient'
import type {
  AttendanceListParams,
  AttendancePage,
  AttendanceSettings,
  AttendanceSettingsInput,
  AttendanceSummary,
  ClockAction,
  MyStatus,
} from '@/types/attendance'

function clean<T extends object>(params: T): Partial<T> {
  return Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== '')) as Partial<T>
}

/**
 * Nothing here sends an employee id, a time or an organization: the backend takes the person from the
 * sign-in and the time from its own clock.
 */
export const attendanceService = {
  async myStatus(): Promise<MyStatus> {
    const { data } = await apiClient.get<MyStatus>('/attendance/my-status')
    return data
  },
  async act(action: ClockAction): Promise<MyStatus> {
    const { data } = await apiClient.post<MyStatus>(`/attendance/${action}`)
    return data
  },
  async myAttendance(params: { page: number; page_size: number }): Promise<AttendancePage> {
    const { data } = await apiClient.get<AttendancePage>('/attendance/my-attendance', { params })
    return data
  },
  async list(params: AttendanceListParams): Promise<AttendancePage> {
    const { data } = await apiClient.get<AttendancePage>('/attendance/', { params: clean(params) })
    return data
  },
  async summary(params: { date?: string; department_id?: string }): Promise<AttendanceSummary> {
    const { data } = await apiClient.get<AttendanceSummary>('/attendance/summary', { params: clean(params) })
    return data
  },
  async getSettings(): Promise<AttendanceSettings> {
    const { data } = await apiClient.get<AttendanceSettings>('/attendance/settings')
    return data
  },
  async updateSettings(changes: AttendanceSettingsInput): Promise<AttendanceSettings> {
    const { data } = await apiClient.put<AttendanceSettings>('/attendance/settings', changes)
    return data
  },
}
