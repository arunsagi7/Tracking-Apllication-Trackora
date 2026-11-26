import { apiClient } from '@/services/apiClient'
import type {
  CreateOrganizationInput,
  CreateOrganizationResponse,
  PlatformOrganizationDetail,
  PlatformOrganizationItem,
  PlatformOrganizationListResponse,
  PlatformOverviewResponse,
  UpdateOrganizationInput,
  UpdateOrgStatusInput,
} from '@/types/platform'

export interface ListOrganizationsParams {
  search?: string
  status?: string
  page?: number
  page_size?: number
}

export const platformService = {
  async overview(): Promise<PlatformOverviewResponse> {
    const { data } = await apiClient.get<PlatformOverviewResponse>('/platform/overview')
    return data
  },

  async list(params: ListOrganizationsParams = {}): Promise<PlatformOrganizationListResponse> {
    const { data } = await apiClient.get<PlatformOrganizationListResponse>('/platform/organizations', {
      params,
    })
    return data
  },

  async get(id: string): Promise<PlatformOrganizationDetail> {
    const { data } = await apiClient.get<PlatformOrganizationDetail>(`/platform/organizations/${id}`)
    return data
  },

  async create(payload: CreateOrganizationInput): Promise<CreateOrganizationResponse> {
    const { data } = await apiClient.post<CreateOrganizationResponse>('/platform/organizations', payload)
    return data
  },

  async update(id: string, payload: UpdateOrganizationInput): Promise<PlatformOrganizationItem> {
    const { data } = await apiClient.patch<PlatformOrganizationItem>(`/platform/organizations/${id}`, payload)
    return data
  },

  async updateStatus(id: string, payload: UpdateOrgStatusInput): Promise<PlatformOrganizationItem> {
    const { data } = await apiClient.patch<PlatformOrganizationItem>(`/platform/organizations/${id}/status`, payload)
    return data
  },
}
