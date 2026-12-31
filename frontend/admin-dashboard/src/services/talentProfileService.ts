import { apiClient } from '@/services/apiClient'

export interface TalentProfile {
  id: string
  status: 'DRAFT' | 'SUBMITTED'
  completed_level: number
  data: { values?: Record<string, string>; chips?: Record<string, string[]>; records?: { education: number; employment: number } }
  created_at: string
  updated_at: string
}
export interface TalentProfileInput { data: TalentProfile['data']; completed_level: number; status: 'DRAFT' | 'SUBMITTED' }
export interface TalentProfileAttachment {
  id: string
  kind: 'RESUME'
  filename: string
  content_type: string
  size_bytes: number
  created_at: string
}

export const talentProfileService = {
  async list(search = '') { return (await apiClient.get<TalentProfile[]>('/talent-profiles/', { params: search ? { search } : undefined })).data },
  async create(input: TalentProfileInput) { return (await apiClient.post<TalentProfile>('/talent-profiles/', input)).data },
  async update(id: string, input: TalentProfileInput) { return (await apiClient.put<TalentProfile>(`/talent-profiles/${id}`, input)).data },
  async attachments(id: string) { return (await apiClient.get<TalentProfileAttachment[]>(`/talent-profiles/${id}/attachments`)).data },
  async uploadResume(id: string, filename: string, content_base64: string) {
    return (await apiClient.post<TalentProfileAttachment>(`/talent-profiles/${id}/attachments/resume`, { filename, content_base64 }, { timeout: 60_000 })).data
  },
  async downloadAttachment(profileId: string, attachmentId: string) {
    return (await apiClient.get<Blob>(`/talent-profiles/${profileId}/attachments/${attachmentId}/download`, { responseType: 'blob' })).data
  },
  async deleteAttachment(profileId: string, attachmentId: string) {
    await apiClient.delete(`/talent-profiles/${profileId}/attachments/${attachmentId}`)
  },
  async delete(id: string) { await apiClient.delete(`/talent-profiles/${id}`) },
}
