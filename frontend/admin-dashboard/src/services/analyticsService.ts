import { apiClient } from '@/services/apiClient'
import type {
  AnalyticsParams, AppIconsResponse, AppsResponse, CategoryConfig, DepartmentsResponse, EmployeeDetail, EmployeePage, EmployeeSort,
  ExportKind, Granularity, IdleResponse, Overview, TrendsResponse,
} from '@/types/analytics'

function clean<T extends object>(params: T): Partial<T> {
  return Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== '' && v !== null)) as Partial<T>
}

export interface EmployeeQuery extends AnalyticsParams {
  search?: string
  sort_by?: EmployeeSort
  sort_dir?: 'asc' | 'desc'
  page?: number
  page_size?: number
}

/** Every call is scoped by the backend to the signed-in user's organization and role. */
export const analyticsService = {
  async overview(p: AnalyticsParams): Promise<Overview> {
    return (await apiClient.get<Overview>('/analytics/overview', { params: clean(p) })).data
  },
  async employees(p: EmployeeQuery): Promise<EmployeePage> {
    return (await apiClient.get<EmployeePage>('/analytics/employees', { params: clean(p) })).data
  },
  async employee(id: string, p: AnalyticsParams): Promise<EmployeeDetail> {
    return (await apiClient.get<EmployeeDetail>(`/analytics/employees/${id}`, { params: clean({ date_from: p.date_from, date_to: p.date_to }) })).data
  },
  /** Each application's own icon and product name, as sent by the desktop app (application data, not people). */
  async appIcons(): Promise<AppIconsResponse> {
    return (await apiClient.get<AppIconsResponse>('/analytics/app-icons')).data
  },
  async apps(p: AnalyticsParams): Promise<AppsResponse> {
    return (await apiClient.get<AppsResponse>('/analytics/apps', { params: clean(p) })).data
  },
  async idle(p: AnalyticsParams): Promise<IdleResponse> {
    return (await apiClient.get<IdleResponse>('/analytics/idle', { params: clean(p) })).data
  },
  async trends(p: AnalyticsParams, granularity: Granularity): Promise<TrendsResponse> {
    return (await apiClient.get<TrendsResponse>('/analytics/trends', { params: clean({ ...p, granularity }) })).data
  },
  async departments(p: AnalyticsParams): Promise<DepartmentsResponse> {
    return (await apiClient.get<DepartmentsResponse>('/analytics/departments', { params: clean({ date_from: p.date_from, date_to: p.date_to, department_id: p.department_id }) })).data
  },
  async categories(): Promise<CategoryConfig> {
    return (await apiClient.get<CategoryConfig>('/analytics/app-categories')).data
  },
  async setCategory(app_name: string, category: string | null): Promise<CategoryConfig> {
    return (await apiClient.put<CategoryConfig>('/analytics/app-categories', { app_name, category })).data
  },
  async setPolicy(classification_policy: string): Promise<CategoryConfig> {
    return (await apiClient.put<CategoryConfig>('/analytics/classification-policy', { classification_policy })).data
  },
  /** Downloads the CSV the server builds for the same filters. Returns the file name used. */
  async exportCsv(kind: ExportKind, p: EmployeeQuery & { granularity?: Granularity }): Promise<string> {
    const res = await apiClient.get<Blob>(`/analytics/export/${kind}`, { params: clean(p), responseType: 'blob' })
    const disposition = String(res.headers['content-disposition'] ?? '')
    const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? `trackora-${kind}.csv`
    const url = URL.createObjectURL(res.data)
    const link = document.createElement('a')
    link.href = url
    link.download = name
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
    return name
  },
}
