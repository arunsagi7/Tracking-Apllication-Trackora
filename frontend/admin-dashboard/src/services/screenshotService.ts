import { apiClient } from '@/services/apiClient'
import type { Page } from '@/types/employee'

export interface ScreenshotSettings {
  enabled: boolean
  interval_minutes: number
  retention_days: number
}

export interface ScreenshotRecord {
  id: string
  employee_id: string
  employee_name: string
  employee_code: string
  captured_at: string
  size_bytes: number
}

/** Work-session screenshots. Pictures come through the backend, which checks the role and logs every opening. */
export const screenshotService = {
  async settings(): Promise<ScreenshotSettings> {
    return (await apiClient.get<ScreenshotSettings>('/screenshots/settings')).data
  },
  async list(params: { page: number; page_size: number; day?: string }): Promise<Page<ScreenshotRecord>> {
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v))
    return (await apiClient.get<Page<ScreenshotRecord>>('/screenshots/', { params: clean })).data
  },
  /** The picture as a temporary local URL. The caller releases it with URL.revokeObjectURL. */
  async image(id: string): Promise<string> {
    const { data } = await apiClient.get<Blob>(`/screenshots/${id}/image`, { responseType: 'blob', timeout: 30_000 })
    return URL.createObjectURL(data)
  },
  async remove(id: string): Promise<void> {
    await apiClient.delete(`/screenshots/${id}`)
  },
}
