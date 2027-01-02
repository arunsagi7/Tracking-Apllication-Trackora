import { apiClient } from '@/services/apiClient'

export interface TalentProfile {
  id: string
  status: 'DRAFT' | 'SUBMITTED'
  completed_level: number
  data: { values?: Record<string, string>; chips?: Record<string, string[]>; records?: { education: number; employment: number }; recruitment?: RecruitmentDetails }
  created_at: string
  updated_at: string
}
export interface RecruitmentDetails {
  stage?: string
  owner?: string
  next?: string
  due?: string
  score?: string
  interview?: string
  offer?: string
  joining?: string
  pool?: boolean
  notes?: string[]
}
export interface TalentProfileInput { data: TalentProfile['data']; completed_level: number; status: 'DRAFT' | 'SUBMITTED' }
export interface PublicApplicationInput { data: TalentProfile['data']; completed_level: number }
export interface PublicOrganization { name: string; slug: string }
export interface PublicApplicationCreated { profile: TalentProfile; application_token: string }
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
  async publicOrganization(slug: string) {
    return (await apiClient.get<PublicOrganization>(`/talent-profiles/public/talent-applications/${encodeURIComponent(slug)}`)).data
  },
  async createPublic(slug: string, input: PublicApplicationInput) {
    return (await apiClient.post<PublicApplicationCreated>(`/talent-profiles/public/talent-applications/${encodeURIComponent(slug)}`, input)).data
  },
  async updatePublic(id: string, token: string, input: PublicApplicationInput) {
    return (await apiClient.put<TalentProfile>(`/talent-profiles/public/talent-applications/${id}`, input, { headers: { 'X-Application-Token': token } })).data
  },
  async getPublic(id: string, token: string) {
    return (await apiClient.get<TalentProfile>(`/talent-profiles/public/talent-applications/${id}`, { headers: { 'X-Application-Token': token } })).data
  },
  async publicAttachments(id: string, token: string) {
    return (await apiClient.get<TalentProfileAttachment[]>(`/talent-profiles/public/talent-applications/${id}/attachments`, { headers: { 'X-Application-Token': token } })).data
  },
  async uploadPublicResume(id: string, token: string, filename: string, content_base64: string) {
    return (await apiClient.post<TalentProfileAttachment>(`/talent-profiles/public/talent-applications/${id}/resume`, { filename, content_base64 }, { headers: { 'X-Application-Token': token }, timeout: 60_000 })).data
  },
  async delete(id: string) { await apiClient.delete(`/talent-profiles/${id}`) },
}
