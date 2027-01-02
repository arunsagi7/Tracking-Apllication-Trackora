import { apiClient } from '@/services/apiClient'
import type { Page } from '@/types/employee'

export interface RecordingSettings {
  enabled: boolean
  retention_days: number
  stored_bytes: number | null
  /** 0 = no limit */
  max_storage_gb: number
}

/** One work session that has recordings. */
export interface RecordedSession {
  work_session_id: string
  employee_id: string
  employee_name: string
  employee_code: string
  first_started_at: string
  last_ended_at: string
  recorded_seconds: number
  segments: number
  size_bytes: number
}

export interface RecordingSegment {
  id: string
  started_at: string
  ended_at: string
  duration_seconds: number
  size_bytes: number
}

/** Work-session recordings. Video comes through the backend, which checks the role, decrypts it and logs every opening. */
export const recordingService = {
  async settings(): Promise<RecordingSettings> {
    return (await apiClient.get<RecordingSettings>('/recordings/settings')).data
  },
  async sessions(params: { page: number; page_size: number; day?: string; employee_id?: string }): Promise<Page<RecordedSession>> {
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v))
    return (await apiClient.get<Page<RecordedSession>>('/recordings/sessions', { params: clean })).data
  },
  async segments(workSessionId: string): Promise<RecordingSegment[]> {
    return (await apiClient.get<RecordingSegment[]>(`/recordings/sessions/${workSessionId}`)).data
  },
  /** The video as a temporary local URL. The caller releases it with URL.revokeObjectURL. */
  async video(id: string): Promise<string> {
    const { data } = await apiClient.get<Blob>(`/recordings/${id}/video`, { responseType: 'blob', timeout: 120_000 })
    return URL.createObjectURL(data)
  },
  async remove(id: string): Promise<void> {
    await apiClient.delete(`/recordings/${id}`)
  },
}
