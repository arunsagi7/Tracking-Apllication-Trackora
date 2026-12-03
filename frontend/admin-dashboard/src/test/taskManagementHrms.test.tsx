import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TaskManagementLayout } from '@/layouts/TaskManagementLayout'
import TasksDashboardPage from '@/pages/TaskManagement/TasksDashboardPage'
import TasksDepartmentsPage from '@/pages/TaskManagement/TasksDepartmentsPage'
import TasksTeamAccessPage from '@/pages/TaskManagement/TasksTeamAccessPage'
import { departmentService, employeeService, adminService } from '@/services/employeeService'
import { taskService } from '@/services/taskService'
import { useAuthStore } from '@/stores/authStore'

vi.mock('@/services/taskService', () => ({
  taskService: {
    reportAdmin: vi.fn(),
    activeSession: vi.fn(),
    assignedHours: vi.fn(),
    dailyTimeline: vi.fn(),
    overview: vi.fn(),
  },
}))

vi.mock('@/services/employeeService', () => ({
  employeeService: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    setPassword: vi.fn(),
    bulkCreate: vi.fn(),
  },
  departmentService: {
    listAll: vi.fn(),
    create: vi.fn(),
  },
  adminService: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    setPassword: vi.fn(),
  },
}))

const mockTask = vi.mocked(taskService)
const mockEmp = vi.mocked(employeeService)
const mockDept = vi.mocked(departmentService)
const mockAdmin = vi.mocked(adminService)

beforeEach(() => {
  vi.resetAllMocks()
  useAuthStore.setState({
    user: {
      id: 'u-admin',
      organization_id: 'org-1',
      email: 'admin@trackora.test',
      role: 'ADMIN',
      is_active: true,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      organization: { id: 'org-1', name: 'Trackora', slug: 'trackora' },
      employee_id: null,
      department_id: null,
    },
  })
})

describe('HRMS Tasks workspace integration', () => {
  it('renders HRMS inner sidebar with Dashboard, Departments, and Team Access', async () => {
    mockTask.reportAdmin.mockResolvedValue({
      summary: {
        total_tasks: 14,
        completed: 7,
        completion_rate: 50,
        overdue: 2,
        total_hours: 42,
        avg_rating: 4.5,
        monthly_assigned_hours: 80,
        monthly_working_hours: 208,
        monthly_working_days: 26,
        monthly_capacity_percentage: 38.5,
        month_name: 'December',
      },
      by_status: [
        { status: 'NOT_STARTED', count: 3 },
        { status: 'IN_PROGRESS', count: 2 },
        { status: 'SUBMITTED', count: 2 },
      ],
      by_employee: [],
      by_department: [],
    })
    mockTask.activeSession.mockResolvedValue({ active: false, task_id: null, task_code: null, task_name: null, session: null })
    mockTask.assignedHours.mockResolvedValue([{ date: '2026-12-03', assigned_hours: 6, capacity_hours: 8 }])
    mockTask.dailyTimeline.mockResolvedValue([{ date: '2026-12-03', work_seconds: 14400, break_seconds: 1800 }])
    mockEmp.list.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 100, pages: 1 })

    render(
      <MemoryRouter initialEntries={['/tasks']}>
        <Routes>
          <Route path="/tasks" element={<TaskManagementLayout />}>
            <Route index element={<TasksDashboardPage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )

    const nav = within(screen.getByLabelText('HRMS Tasks Navigation'))
    expect(nav.getByRole('link', { name: 'Dashboard' })).toBeInTheDocument()
    expect(nav.getByRole('link', { name: 'Departments' })).toBeInTheDocument()
    expect(nav.getByRole('link', { name: 'Team Access' })).toBeInTheDocument()

    await waitFor(() => expect(screen.getByText('14')).toBeInTheDocument())
    expect(screen.getAllByText('All Tasks').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('Monthly Task Assigned')).toBeInTheDocument()
  })

  it('renders gradient Department cards and drills down into projects', async () => {
    mockTask.overview.mockResolvedValue({
      department_count: 1,
      project_count: 1,
      task_count: 5,
      departments: [
        {
          department_id: 'd1',
          department_name: 'Engineering',
          project_count: 1,
          task_count: 5,
          not_started: 2,
          in_progress: 1,
          in_review: 1,
          completed: 1,
          on_hold: 0,
          cancelled: 0,
          total_hours: 12,
          allotted_hours: 20,
          projects: [
            {
              project_name: 'Core Platform',
              task_count: 5,
              not_started: 2,
              in_progress: 1,
              in_review: 1,
              completed: 1,
              on_hold: 0,
              cancelled: 0,
              total_hours: 12,
              allotted_hours: 20,
            },
          ],
        },
      ],
    })
    mockDept.listAll.mockResolvedValue([
      {
        id: 'd1',
        organization_id: 'org-1',
        name: 'Engineering',
        description: 'Build systems',
        created_at: '2026-12-01T00:00:00Z',
        employee_count: 8,
      },
    ])

    render(
      <MemoryRouter>
        <TasksDepartmentsPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Engineering')).toBeInTheDocument()
    expect(screen.getByText('Total Departments')).toBeInTheDocument()

    await userEvent.click(screen.getByText('Engineering'))
    expect(await screen.findByText('Core Platform')).toBeInTheDocument()
    expect(screen.getByText('Engineering Department')).toBeInTheDocument()
  })

  it('renders Team Access with Reporting To, Admins tab, and 2-step Bulk Upload modal', async () => {
    mockEmp.list.mockResolvedValue({
      items: [
        {
          id: 'e1',
          organization_id: 'org-1',
          user_id: 'u1',
          department_id: 'd1',
          reports_to_user_id: 'u-admin',
          reports_to_name: 'Divya Admin',
          reports_to_role: 'ADMIN',
          employee_code: 'TM-001',
          first_name: 'Arun',
          last_name: 'Kumar',
          designation: 'Developer',
          phone: null,
          date_of_joining: null,
          employment_status: 'ACTIVE',
          created_at: '2026-12-01T00:00:00Z',
          updated_at: '2026-12-01T00:00:00Z',
          user: { id: 'u1', organization_id: 'org-1', email: 'arun@company.com', role: 'EMPLOYEE', is_active: true },
          department: { id: 'd1', organization_id: 'org-1', name: 'Engineering', description: null, created_at: '2026-12-01T00:00:00Z', employee_count: 1 },
        },
      ],
      total: 1,
      page: 1,
      page_size: 100,
      pages: 1,
    })
    mockDept.listAll.mockResolvedValue([
      {
        id: 'd1',
        organization_id: 'org-1',
        name: 'Engineering',
        description: null,
        created_at: '2026-12-01T00:00:00Z',
        employee_count: 1,
      },
    ])
    mockAdmin.list.mockResolvedValue([
      {
        id: 'u-admin',
        organization_id: 'org-1',
        full_name: 'Divya Admin',
        email: 'admin@trackora.test',
        role: 'ADMIN',
        is_active: true,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      },
    ])

    render(
      <MemoryRouter>
        <TasksTeamAccessPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Arun Kumar')).toBeInTheDocument()
    expect(screen.getByText('TM-001')).toBeInTheDocument()
    expect(screen.getByText('Admin: Divya Admin')).toBeInTheDocument()

    // Switch to Admins tab
    await userEvent.click(screen.getByRole('button', { name: 'Admins' }))
    expect(await screen.findByText('Divya Admin')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /add admin/i })).toBeInTheDocument()

    // Switch back and open Bulk Upload 2-step flow
    await userEvent.click(screen.getByRole('button', { name: 'Team Members' }))
    await userEvent.click(screen.getByRole('button', { name: /bulk upload/i }))
    expect(await screen.findByText(/Bulk Upload Team Members/i)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Validate & Preview/i }))
    expect(await screen.findByText(/Step 2/i)).toBeInTheDocument()
  })
})
