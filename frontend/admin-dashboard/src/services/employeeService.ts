import { apiClient } from '@/services/apiClient'
import type {
  AdminCreateInput,
  AdminMember,
  AdminUpdateInput,
  Department,
  DepartmentInput,
  Organization,
  OrganizationUpdateInput,
  EmployeeBulkItemInput,
  EmployeeBulkResponse,
  EmployeeCreateInput,
  EmployeeListParams,
  EmployeeRecord,
  EmployeeUpdateInput,
  Page,
} from '@/types/employee'

/** Drops empty filters so they are not sent as `?search=`. */
function clean<T extends object>(params: T): Partial<T> {
  return Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== '')) as Partial<T>
}

export const employeeService = {
  async list(params: EmployeeListParams): Promise<Page<EmployeeRecord>> {
    const { data } = await apiClient.get<Page<EmployeeRecord>>('/employees/', { params: clean(params) })
    return data
  },
  async get(id: string): Promise<EmployeeRecord> {
    const { data } = await apiClient.get<EmployeeRecord>(`/employees/${id}`)
    return data
  },
  async create(input: EmployeeCreateInput): Promise<EmployeeRecord> {
    const { data } = await apiClient.post<EmployeeRecord>('/employees/', input)
    return data
  },
  async update(id: string, changes: EmployeeUpdateInput): Promise<EmployeeRecord> {
    const { data } = await apiClient.put<EmployeeRecord>(`/employees/${id}`, changes)
    return data
  },
  /** Permanently removes the employee profile AND its login (backend behaviour). */
  async remove(id: string): Promise<void> {
    await apiClient.delete(`/employees/${id}`)
  },
  /** Admin-only: set a new password for this employee. Ends all their sessions and clears any lockout. */
  async setPassword(id: string, newPassword: string): Promise<void> {
    await apiClient.post(`/employees/${id}/set-password`, { new_password: newPassword })
  },
  /** Total number of employees matching a status, read from the list endpoint's `total`. */
  async countByStatus(status?: EmployeeListParams['employment_status']): Promise<number> {
    const page = await employeeService.list({ page: 1, page_size: 1, employment_status: status })
    return page.total
  },
  async bulkCreate(payload: {
    employees: EmployeeBulkItemInput[]
    create_missing_departments?: boolean
  }): Promise<EmployeeBulkResponse> {
    const { data } = await apiClient.post<EmployeeBulkResponse>('/employees/bulk', payload)
    return data
  },
}

export const adminService = {
  async list(): Promise<AdminMember[]> {
    const { data } = await apiClient.get<AdminMember[]>('/admins/')
    return data
  },
  async create(input: AdminCreateInput): Promise<AdminMember> {
    const { data } = await apiClient.post<AdminMember>('/admins/', input)
    return data
  },
  async update(id: string, changes: AdminUpdateInput): Promise<AdminMember> {
    const { data } = await apiClient.patch<AdminMember>(`/admins/${id}`, changes)
    return data
  },
  async remove(id: string): Promise<void> {
    await apiClient.delete(`/admins/${id}`)
  },
  async setPassword(id: string, newPassword: string): Promise<void> {
    await apiClient.post(`/admins/${id}/set-password`, { new_password: newPassword })
  },
}

export const departmentService = {
  async list(params: { page: number; page_size: number; search?: string }): Promise<Page<Department>> {
    const { data } = await apiClient.get<Page<Department>>('/departments/', { params: clean(params) })
    return data
  },
  async get(id: string): Promise<Department> {
    const { data } = await apiClient.get<Department>(`/departments/${id}`)
    return data
  },
  async create(input: DepartmentInput): Promise<Department> {
    const { data } = await apiClient.post<Department>('/departments/', input)
    return data
  },
  async update(id: string, changes: Partial<DepartmentInput>): Promise<Department> {
    const { data } = await apiClient.put<Department>(`/departments/${id}`, changes)
    return data
  },
  /**
   * The backend refuses (409) while employees are assigned. `unassignEmployees` is the caller's explicit
   * confirmation that they may be left without a department (employees are never deleted).
   */
  async remove(id: string, unassignEmployees = false): Promise<void> {
    await apiClient.delete(`/departments/${id}`, { params: unassignEmployees ? { unassign_employees: true } : undefined })
  },
  /** Fetches every page (the API caps page_size at 100) so dropdowns are complete. */
  async listAll(): Promise<Department[]> {
    const all: Department[] = []
    for (let page = 1; page <= 50; page++) {
      const data = await departmentService.list({ page, page_size: 100 })
      all.push(...data.items)
      if (page >= data.pages) break
    }
    return all
  },
}

export const organizationService = {
  async get(): Promise<Organization> {
    const { data } = await apiClient.get<Organization>('/organizations/me')
    return data
  },
  async update(changes: OrganizationUpdateInput): Promise<Organization> {
    const { data } = await apiClient.put<Organization>('/organizations/me', changes)
    return data
  },
}
