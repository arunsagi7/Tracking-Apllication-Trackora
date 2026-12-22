import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TaskManagementLayout } from '@/layouts/TaskManagementLayout'
import TasksDashboardPage from '@/pages/TaskManagement/TasksDashboardPage'
import TasksDepartmentsPage from '@/pages/TaskManagement/TasksDepartmentsPage'
import TasksTeamAccessPage from '@/pages/TaskManagement/TasksTeamAccessPage'
import TaskReportsPage from '@/pages/TaskManagement/TaskReportsPage'
import ProjectBoardPage from '@/pages/TaskManagement/ProjectBoardPage'
import MyReportsPage from '@/pages/Employee/MyReportsPage'
import MyTasksPage from '@/pages/Employee/MyTasksPage'
import { TaskReportPanel } from '@/components/tasks/TaskReportPanel'
import { departmentService, employeeService, adminService } from '@/services/employeeService'
import { taskService } from '@/services/taskService'
import { attendanceService } from '@/services/attendanceService'
import { useAuthStore } from '@/stores/authStore'
import type { Task } from '@/types/task'

vi.mock('@/services/attendanceService', () => ({ attendanceService: { myStatus: vi.fn() } }))
vi.mock('@/services/taskService', () => ({
  taskService: {
    reportAdmin: vi.fn(),
    reportMine: vi.fn(),
    activeSession: vi.fn(),
    assignedHours: vi.fn(),
    dailyTimeline: vi.fn(),
    weeklyAllocation: vi.fn(),
    workTimeline: vi.fn(),
    overview: vi.fn(),
    projectTasks: vi.fn(),
    projectSummary: vi.fn(),
    listProjects: vi.fn(),
    reporterOptions: vi.fn(),
    listDepartmentRequests: vi.fn(),
    listMine: vi.fn(),
    workspace: vi.fn(),
    reviewQueue: vi.fn(),
    listRecurring: vi.fn(),
    start: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    submit: vi.fn(),
    addAttachment: vi.fn(),
    update: vi.fn(),
    approve: vi.fn(),
    rework: vi.fn(),
    remove: vi.fn(),
    downloadAttachment: vi.fn(),
    fetchAttachmentBlob: vi.fn(),
  },
}))

vi.mock('@/services/employeeService', () => ({
  employeeService: {
    list: vi.fn(),
    get: vi.fn(),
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
const mockAttendance = vi.mocked(attendanceService)

// MyTasksPage reads the HRMS workspace endpoint; serve it from each test's listMine data so the tests keep
// describing their tasks in one place. Approved cross-department requests belong to the External bucket.
function bridgeWorkspace() {
  mockTask.workspace.mockImplementation(async (params) => {
    const mode = params?.mode === 'recurring' ? 'recurring' : 'normal'
    const result = await mockTask.listMine({ page: 1, page_size: 100, mode })
    const items = (result?.items ?? []) as Task[]
    return params?.bucket === 'external'
      ? items.filter((t) => t.department_request_status === 'approved')
      : items.filter((t) => t.department_request_status !== 'approved')
  })
  mockTask.reviewQueue.mockResolvedValue([])
  mockTask.reporterOptions.mockResolvedValue([])
  mockAttendance.myStatus.mockResolvedValue({ active_session: { id: 's1' } } as never)
}
const mockEmp = vi.mocked(employeeService)
const mockDept = vi.mocked(departmentService)
const mockAdmin = vi.mocked(adminService)

// An empty department board (TasksDepartmentsPage now opens the board in place).
function mockEmptyBoard() {
  mockTask.projectSummary.mockResolvedValue({
    total: 0, backlog: 0, active: 0, in_review: 0, completed: 0, cancelled: 0, completion_percentage: 0,
    total_hours: 0, allotted_hours: 0, by_status: [], by_priority: [], by_quality: [],
  })
  mockTask.projectTasks.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 100, pages: 0 })
  mockTask.listProjects.mockResolvedValue([])
  mockTask.listRecurring.mockResolvedValue([])
  mockTask.workspace.mockResolvedValue([])
  mockEmp.list.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 100, pages: 1 })
  mockAdmin.list.mockResolvedValue([])
}

beforeEach(() => {
  vi.resetAllMocks()
  bridgeWorkspace()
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
    mockTask.weeklyAllocation.mockResolvedValue({
      actor_name: 'Admin', selected_employee_id: null, is_aggregate: true, active_employee_count: 0,
      employees: [], week_start: '2026-12-07', week_end: '2026-12-13', week_label: 'Dec 7–13, 2026',
      total_week_assigned_hours: 0, average_week_assigned_hours: 0, total_week_capacity_hours: 0,
      week_capacity_percentage: 0, total_working_days: 0, days_meeting_target: 0, month_name: 'December',
      month_assigned_hours: 0, month_capacity_hours: 0, month_capacity_percentage: 0, month_remaining_hours: 0,
      month_working_days: 0, daily_target_hours: 10, working_day_indices: [0, 1, 2, 3, 4, 5], days: [], employee_days: [],
    })
    mockTask.workTimeline.mockResolvedValue({
      view_type: 'all_employees',
      date: '2026-12-11',
      office_schedule: {
        start_time: '09:00', end_time: '20:00', total_office_hours: 11, target_work_hours: 10,
        break_allowance_hours: 0.5, break_allowance_minutes: 30, working_days: [0, 1, 2, 3, 4, 5],
        standard_breaks: [{ name: 'Lunch', start: '13:00', end: '13:30', duration_minutes: 30 }],
      },
      employees_options: [],
      employees: [],
      days: [],
      data: null,
      current_day: null,
    })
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

    const nav = within(screen.getByLabelText('Task management'))
    expect(nav.getByRole('link', { name: 'Dashboard' })).toBeInTheDocument()
    expect(nav.getByRole('link', { name: 'Departments' })).toBeInTheDocument()
    expect(nav.getByRole('link', { name: 'Team Access' })).toBeInTheDocument()

    await waitFor(() => expect(screen.getByText('14')).toBeInTheDocument())
    expect(screen.getAllByText('All Tasks').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Monthly Task Assigned')).toBeInTheDocument()
  })

  it('hides the no task in progress banner on the admin task dashboard', async () => {
    mockTask.reportAdmin.mockResolvedValue({
      summary: {
        total_tasks: 3,
        completed: 1,
        completion_rate: 33.3,
        overdue: 0,
        total_hours: 6,
        avg_rating: 4.5,
        monthly_assigned_hours: 6,
        monthly_working_hours: 207,
        monthly_working_days: 23,
        monthly_capacity_percentage: 2.9,
        month_name: 'December',
      },
      by_status: [
        { status: 'NOT_STARTED', count: 1 },
        { status: 'IN_PROGRESS', count: 0 },
        { status: 'SUBMITTED', count: 1 },
      ],
      by_employee: [],
      by_department: [],
    })
    mockTask.activeSession.mockResolvedValue({ active: false, task_id: null, task_code: null, task_name: null, session: null })
    mockTask.weeklyAllocation.mockResolvedValue({
      actor_name: 'All Employees', selected_employee_id: null, is_aggregate: true, active_employee_count: 1,
      employees: [{ id: 'e-zunith', name: 'Zunith', department: 'Design' }],
      week_start: '2026-12-07', week_end: '2026-12-13', week_label: '07 Dec - 13 Dec 2026',
      total_week_assigned_hours: 0, average_week_assigned_hours: 0, total_week_capacity_hours: 60,
      week_capacity_percentage: 0, total_working_days: 6, days_meeting_target: 0, month_name: 'December 2026',
      month_assigned_hours: 0, month_capacity_hours: 270, month_capacity_percentage: 0, month_remaining_hours: 270,
      month_working_days: 27, daily_target_hours: 10, working_day_indices: [0, 1, 2, 3, 4, 5], days: [], employee_days: [],
    })
    mockTask.workTimeline.mockResolvedValue({
      view_type: 'all_employees',
      date: '2026-12-11',
      office_schedule: {
        start_time: '09:00', end_time: '20:00', total_office_hours: 11, target_work_hours: 10,
        break_allowance_hours: 0.5, break_allowance_minutes: 30, working_days: [0, 1, 2, 3, 4, 5],
        standard_breaks: [{ name: 'Lunch', start: '13:00', end: '13:30', duration_minutes: 30 }],
      },
      employees_options: [{ id: 'e-zunith', name: 'Zunith', department: 'Design' }],
      employees: [
        {
          date: '2026-12-11',
          day_name: 'Fri, 11 Dec',
          actor_id: 'e-zunith',
          actor_name: 'Zunith',
          department: 'Design',
          work_hours: 2.08,
          work_minutes: 125,
          break_hours: 0.25,
          break_minutes: 15,
          another_reason_hours: 0,
          another_reason_minutes: 0,
          untracked_hours: 6.67,
          untracked_minutes: 400,
          total_logged_hours: 2.33,
          work_target_met: false,
          break_exceeded: false,
          break_allowance_remaining_minutes: 45,
          events: [
            {
              id: 'work-1',
              type: 'work',
              task_id: 't-1',
              task_code: 'NTASK-1',
              sub_task_code: 'ND-1',
              task_name: 'Update documentation',
              start_time: '2026-12-11T08:30:00Z',
              end_time: '2026-12-11T10:35:00Z',
              duration_seconds: 7500,
              duration_minutes: 125,
              label: 'Update documentation',
              break_option: '',
              break_duration_minutes: null,
              reason: '',
              is_active: false,
            },
            {
              id: 'pause-1',
              type: 'break',
              task_id: 't-1',
              task_code: 'NTASK-1',
              sub_task_code: 'ND-1',
              task_name: 'Update documentation',
              start_time: '2026-12-11T10:35:00Z',
              end_time: '2026-12-11T10:50:00Z',
              duration_seconds: 900,
              duration_minutes: 15,
              label: '15 Mins Refreshment Break',
              break_option: '15_mins',
              break_duration_minutes: 15,
              reason: '15 Mins Refreshment Break',
              is_active: false,
            },
          ],
        },
      ],
      days: [],
      data: null,
      current_day: null,
    })

    render(
      <MemoryRouter initialEntries={['/tasks']}>
        <TasksDashboardPage />
      </MemoryRouter>,
    )

    await waitFor(() => expect(screen.getByText('33.3% of all tracked tasks')).toBeInTheDocument())
    expect(screen.queryByText('No task in progress right now.')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /View your tasks/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Average per Employee/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Team Total Hours/i })).not.toBeInTheDocument()
    expect(screen.getByText('Daily Task Allocation Chart')).toBeInTheDocument()

    // Select an employee, then reopen dropdown and verify "All Employees" stays present
    const scopeBtn = screen.getByRole('button', { name: /Allocation scope/i })
    await userEvent.click(scopeBtn)
    await userEvent.click(screen.getByRole('option', { name: /Zunith \(Design\)/i }))
    await userEvent.click(scopeBtn)
    expect(screen.getByRole('option', { name: /All Employees/i })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')

    // Switch to Weekly Task Allocation Chart and verify 60h & 6 workdays
    await userEvent.click(screen.getByRole('tab', { name: 'Weekly' }))
    expect(screen.getByText('Weekly Task Allocation Chart')).toBeInTheDocument()
    expect(screen.getByText('0h / 60h')).toBeInTheDocument()
    expect(screen.getByText('0 / 6')).toBeInTheDocument()

    const dateButton = screen.getByRole('button', { name: /Choose a date in the week/i })
    await userEvent.click(dateButton)
    const dialog = screen.getByRole('dialog', { name: /Select week date/i })
    expect(within(dialog).getByText('Su')).toBeInTheDocument()
    expect(within(dialog).getByText('Sa')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: '15' }))
    expect(screen.queryByRole('dialog', { name: /Select week date/i })).not.toBeInTheDocument()

    // Daily Work & Break Time Overview section renders below the allocation chart
    expect(screen.getByText('Daily Work & Break Time Overview')).toBeInTheDocument()
    expect(screen.getByText(/Timeline & Punch Sequence:/i)).toBeInTheDocument()
    expect(screen.getByText('Step-by-Step Punch History:')).toBeInTheDocument()
    // Both charts follow the organization's work schedule.
    expect(screen.getByText('9:00 AM – 8:00 PM')).toBeInTheDocument()
    expect(screen.getByTitle('Scheduled Lunch (1:00 PM–1:30 PM)')).toBeInTheDocument()
    expect(screen.getAllByText(/Update documentation/i).length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText(/15 Mins Refreshment Break/i)).toBeInTheDocument()
  })

  it('shows the no task in progress banner on the employee task dashboard', async () => {
    useAuthStore.setState({
      user: {
        id: 'u-emp',
        organization_id: 'org-1',
        email: 'emp@trackora.test',
        role: 'EMPLOYEE',
        is_active: true,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
        organization: { id: 'org-1', name: 'Trackora', slug: 'trackora' },
        employee_id: 'e1',
        department_id: 'd1',
      },
    })
    mockTask.reportMine.mockResolvedValue({
      summary: {
        total_tasks: 2,
        completed: 1,
        completion_rate: 50,
        overdue: 0,
        total_hours: 4,
        avg_rating: 4.5,
        monthly_assigned_hours: 8,
        monthly_working_hours: 208,
        monthly_working_days: 26,
        monthly_capacity_percentage: 3.8,
        month_name: 'December',
      },
      by_status: [{ status: 'NOT_STARTED', count: 1 }],
      by_quality: [],
      tasks: [],
    })
    mockTask.activeSession.mockResolvedValue({ active: false, task_id: null, task_code: null, task_name: null, session: null })
    mockTask.weeklyAllocation.mockResolvedValue({
      actor_name: 'Emp', selected_employee_id: 'e1', is_aggregate: false, active_employee_count: 1,
      employees: [], week_start: '2026-12-07', week_end: '2026-12-13', week_label: 'Dec 7–13, 2026',
      total_week_assigned_hours: 0, average_week_assigned_hours: 0, total_week_capacity_hours: 0,
      week_capacity_percentage: 0, total_working_days: 0, days_meeting_target: 0, month_name: 'December',
      month_assigned_hours: 0, month_capacity_hours: 0, month_capacity_percentage: 0, month_remaining_hours: 0,
      month_working_days: 0, daily_target_hours: 10, working_day_indices: [0, 1, 2, 3, 4, 5], days: [], employee_days: [],
    })
    mockTask.workTimeline.mockResolvedValue({
      view_type: 'day',
      date: '2026-12-11',
      office_schedule: {
        start_time: '09:00', end_time: '20:00', total_office_hours: 11, target_work_hours: 10,
        break_allowance_hours: 0.5, break_allowance_minutes: 30, working_days: [0, 1, 2, 3, 4, 5],
        standard_breaks: [{ name: 'Lunch', start: '13:00', end: '13:30', duration_minutes: 30 }],
      },
      employees_options: [],
      employees: [],
      days: [],
      data: null,
      current_day: null,
    })

    render(
      <MemoryRouter initialEntries={['/me/task-dashboard']}>
        <TasksDashboardPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('No task in progress right now.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /View your tasks/i })).toHaveAttribute('href', '/me/tasks')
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
    mockEmptyBoard()

    render(
      <MemoryRouter>
        <TasksDepartmentsPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Engineering')).toBeInTheDocument()
    expect(screen.getByText('Total Departments')).toBeInTheDocument()

    await userEvent.click(screen.getByText('Engineering'))
    // The department opens straight into its HRMS board, with the three task modes.
    expect(await screen.findByRole('heading', { name: 'Engineering Tasks' })).toBeInTheDocument()
    for (const label of ['Normal Tasks', 'Recurring Tasks', 'Inter-Team Tasks']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument()
    }
    await userEvent.click(screen.getByRole('button', { name: 'Recurring Tasks' }))
    expect(await screen.findByRole('button', { name: /Schedule/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Inter-Team Tasks' }))
    expect(await screen.findByText(/Inter-team workflows run their series one after another/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Schedule/ })).not.toBeInTheDocument()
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

  it('renders Admin Reports & Analytics with Export CSV, filters, and all users tasks', async () => {
    mockTask.reportAdmin.mockResolvedValue({
      summary: {
        total_tasks: 2,
        completed: 1,
        completion_rate: 50,
        overdue: 0,
        total_hours: 3,
        avg_rating: 4,
      },
      by_status: [],
      by_employee: [],
      by_department: [],
      employees: [
        { id: 'e1', name: 'Ranjith', department: 'Tech' },
        { id: 'e2', name: 'Sudhagar', department: 'Tech' },
      ],
      tasks: [
        {
          id: 't1',
          task_code: 'RTASK-20',
          sub_task_code: null,
          task_name: 'Daily quality check',
          assigned_to_name: 'Ranjith',
          assigned_by_name: 'Yogesh',
          priority: 'MEDIUM',
          status: 'NOT_STARTED',
          total_time_taken: 0,
          allotted_time: 1,
          assigned_date: '2026-12-11',
          quality_of_task: null,
          rating: null,
        },
        {
          id: 't2',
          task_code: 'NTASK-3',
          sub_task_code: null,
          task_name: 'API docs update',
          assigned_to_name: 'Sudhagar',
          assigned_by_name: 'Divya',
          priority: 'HIGH',
          status: 'COMPLETED',
          total_time_taken: 1.5,
          allotted_time: 2,
          assigned_date: '2026-12-10',
          quality_of_task: 'GOOD',
          rating: 4,
        },
      ],
    })

    render(
      <MemoryRouter>
        <TaskReportsPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Reports & Analytics')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Export CSV/i })).toBeInTheDocument()
    expect(screen.getByText('2 tasks in this report')).toBeInTheDocument()
    expect(screen.getByText('RTASK-20')).toBeInTheDocument()
    expect(screen.getByText('Ranjith')).toBeInTheDocument()
    expect(screen.getByText('Sudhagar')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Filter by employee' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Filter by status' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Filter by priority' })).toBeInTheDocument()
  })

  it('renders Employee & TL personal My Reports with Quality Breakdown and pagination', async () => {
    useAuthStore.setState({
      user: {
        id: 'u-tl',
        organization_id: 'org-1',
        email: 'tl@trackora.test',
        role: 'TEAM_LEAD',
        is_active: true,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
        organization: { id: 'org-1', name: 'Trackora', slug: 'trackora' },
        employee_id: 'e-tl',
        department_id: 'd1',
      },
    })
    mockTask.reportMine.mockResolvedValue({
      summary: {
        total_tasks: 1,
        completed: 1,
        completion_rate: 100,
        overdue: 0,
        total_hours: 1.42,
        avg_rating: 4,
      },
      by_status: [{ status: 'COMPLETED', count: 1 }],
      by_quality: [{ quality: 'GOOD', count: 1 }],
      tasks: [
        {
          id: 't1',
          task_code: 'NTASK-3',
          sub_task_code: null,
          task_name: 'Document API changes',
          priority: 'MEDIUM',
          status: 'COMPLETED',
          total_time_taken: 1.42,
          allotted_time: 2,
          assigned_date: '2026-12-10',
          quality_of_task: 'GOOD',
          rating: 4,
        },
      ],
    })

    render(
      <MemoryRouter>
        <MyReportsPage />
        <TaskReportPanel />
      </MemoryRouter>,
    )

    expect(await screen.findByText('My Reports')).toBeInTheDocument()
    expect(screen.getAllByText('Quality Breakdown').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('NTASK-3').length).toBe(2)
    expect(screen.queryByRole('button', { name: /Export CSV/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Filter by employee' })).not.toBeInTheDocument()
  })

  it('renders HRMS List, Review, and Completed views with inline editing and review modals', async () => {
    const user = userEvent.setup()
    mockEmp.list.mockResolvedValue({
      items: [
        {
          id: 'e1',
          organization_id: 'org-1',
          user_id: 'u1',
          department_id: 'd1',
          employee_code: 'E-1',
          first_name: 'Sudhagar',
          last_name: null,
          designation: 'TL',
          phone: null,
          date_of_joining: null,
          employment_status: 'ACTIVE',
          team_lead_order: 2,
          created_at: '2026-12-01T00:00:00Z',
          updated_at: '2026-12-01T00:00:00Z',
          user: { id: 'u1', organization_id: 'org-1', email: 'sudhagar@trackora.test', role: 'TEAM_LEAD', is_active: true },
          department: { id: 'd1', organization_id: 'org-1', name: 'Tech', description: null, created_at: '2026-12-01T00:00:00Z', employee_count: 1 },
        },
      ],
      total: 1,
      page: 1,
      page_size: 100,
      pages: 1,
    })
    mockAdmin.list.mockResolvedValue([
      {
        id: 'u-admin',
        organization_id: 'org-1',
        email: 'divya@trackora.test',
        full_name: 'Divya',
        role: 'ADMIN',
        is_active: true,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      },
    ])
    mockTask.listProjects.mockResolvedValue([])
    mockTask.projectSummary.mockResolvedValue({
      total: 3,
      backlog: 1,
      active: 1,
      in_review: 0,
      completed: 1,
      cancelled: 0,
      completion_percentage: 33.3,
      total_hours: 2,
      allotted_hours: 6,
      by_status: [],
      by_priority: [],
      by_quality: [],
    })
    const baseTask = {
      department_id: 'd1',
      department: 'Tech',
      department_name: 'Tech',
      project_name: '',
      task_details: '',
      assigned_to_employee_id: 'e1',
      assignee_name: 'Sudhagar',
      assignee_code: 'E-1',
      assigned_by_user_id: 'u-admin',
      assigned_by_name: 'divya@trackora.test',
      created_by_user_id: 'u-admin',
      created_by_name: 'Divya',
      reporter_user_id: 'u-admin',
      reporter_name: 'Divya',
      priority: 'MEDIUM' as const,
      start_date: '2026-12-09',
      assigned_date: '2026-12-09',
      due_date: '2026-12-10',
      due_time: null,
      allotted_time: 2,
      status_before_hold: null,
      remaining_or_over_time: 0,
      task_sheet_link: '',
      employee_remarks: '',
      submitted_date: null,
      quality_of_task: null,
      rating: null,
      admin_remarks: '',
      reviewed_date: null,
      reviewed_by_user_id: null,
      approved_by_name: null,
      rework_count: 0,
      cancel_reason: '',
      created_at: '2026-12-09T09:00:00Z',
      updated_at: '2026-12-09T09:00:00Z',
      attachments: [],
    }
    mockTask.projectTasks.mockImplementation(async ({ bucket }) => {
      if (bucket === 'review') {
        return {
          items: [
            {
              ...baseTask,
              id: 't-rev',
              task_code: 'NTASK-108',
              sub_task_code: 'NT-68',
              task_name: 'Review API contract',
              status: 'SUBMITTED',
              total_time_taken: 0.5,
              submitted_date: '2026-12-10T15:30:00Z',
              task_sheet_link: 'https://example.com/sheet',
              employee_remarks: 'Completed endpoints',
              attachments: [
                {
                  id: 'att-1',
                  task_id: 't-rev',
                  filename: 'proof.png',
                  content_type: 'image/png',
                  size_bytes: 1200,
                  uploaded_by_user_id: 'u1',
                  uploaded_by_name: 'Sudhagar',
                  is_creation_attachment: false,
                  created_at: '2026-12-10T15:25:00Z',
                },
              ],
            },
          ],
          total: 1,
          page: 1,
          page_size: 100,
          pages: 1,
        }
      }
      if (bucket === 'completed') {
        return {
          items: [
            {
              ...baseTask,
              id: 't-done',
              task_code: 'NTASK-100',
              sub_task_code: 'NT-60',
              task_name: 'Ship dashboard',
              status: 'COMPLETED',
              total_time_taken: 1.5,
              quality_of_task: 'GOOD',
              rating: 4,
              admin_remarks: 'Solid work',
              reviewed_date: '2026-12-10T15:00:00Z',
              reviewed_by_user_id: 'u-admin',
              approved_by_name: 'Divya',
              rework_count: 1,
            },
          ],
          total: 1,
          page: 1,
          page_size: 100,
          pages: 1,
        }
      }
      return {
        items: [
          {
            ...baseTask,
            id: 't-list',
            task_code: 'NTASK-106',
            sub_task_code: 'NT-66',
            task_name: 'Verify reporting flow',
            priority: 'LOW',
            status: 'NOT_STARTED',
            total_time_taken: 0,
          },
        ],
        total: 1,
        page: 1,
        page_size: 100,
        pages: 1,
      }
    })
    mockTask.update.mockResolvedValue({ ...baseTask, id: 't-list', task_code: 'NTASK-106', sub_task_code: 'NT-66', task_name: 'Verify reporting flow', priority: 'HIGH', status: 'NOT_STARTED', total_time_taken: 0 })
    mockTask.approve.mockResolvedValue({ ...baseTask, id: 't-rev', task_code: 'NTASK-108', sub_task_code: 'NT-68', task_name: 'Review API contract', priority: 'MEDIUM', status: 'COMPLETED', total_time_taken: 0.5 })

    render(
      <MemoryRouter initialEntries={['/tasks/projects/board?dept=d1&deptName=Tech&scope=department&mode=normal&view=list']}>
        <Routes>
          <Route path="/tasks/projects/board" element={<ProjectBoardPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('NTASK-106')).toBeInTheDocument()
    expect(screen.getByText('NT-66')).toBeInTheDocument()
    expect(screen.getByText('Verify reporting flow')).toBeInTheDocument()
    expect(screen.getByText('1 of 1')).toBeInTheDocument()

    // Inline priority update
    await user.click(screen.getByRole('button', { name: /Change priority for NT-66/i }))
    await user.click(screen.getByRole('button', { name: 'High' }))
    await waitFor(() => expect(mockTask.update).toHaveBeenCalledWith('t-list', { priority: 'HIGH' }))

    // Switch to Review tab -> verify Submitted Proofs + Approve modal
    await user.click(screen.getByRole('button', { name: /^Review$/i }))
    expect(await screen.findByText('NTASK-108')).toBeInTheDocument()
    expect(screen.getByText('proof.png')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open submission link' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Approve' }))
    expect(await screen.findByRole('dialog', { name: 'Approve Task' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Approve & Complete' }))
    await waitFor(() =>
      expect(mockTask.approve).toHaveBeenCalledWith('t-rev', {
        quality_of_task: 'GOOD',
        rating: 4,
        admin_remarks: '',
      }),
    )

    // Switch to Completed tab -> verify Quality, Stars, Approved By, Done badge
    await user.click(screen.getByRole('button', { name: /^Completed$/i }))
    expect(await screen.findByText('NTASK-100')).toBeInTheDocument()
    expect(screen.getByText('Good')).toBeInTheDocument()
    expect(screen.getByLabelText('4 out of 5 stars')).toBeInTheDocument()
    expect(screen.getByText('✓ Done')).toBeInTheDocument()
    expect(screen.getAllByText('Divya').length).toBeGreaterThanOrEqual(2)
  })

  it('renders Team Lead Tasks page with Normal/Recurring mode switcher, External Task, Submitted, and Start controls', async () => {
    const user = userEvent.setup()
    useAuthStore.setState({
      user: {
        id: 'u-tl-yogesh',
        organization_id: 'org-1',
        email: 'yogesh@trackora.test',
        role: 'TEAM_LEAD',
        is_active: true,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
        organization: { id: 'org-1', name: 'Trackora', slug: 'trackora' },
        employee_id: 'e-yogesh',
        department_id: 'd1',
      },
    })
    mockEmp.get.mockResolvedValue({
      id: 'e-yogesh',
      organization_id: 'org-1',
      user_id: 'u-tl-yogesh',
      department_id: 'd1',
      employee_code: 'TL-1',
      first_name: 'Yogesh',
      last_name: null,
      designation: 'Team Lead',
      phone: null,
      date_of_joining: null,
      employment_status: 'ACTIVE',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      user: { id: 'u-tl-yogesh', organization_id: 'org-1', email: 'yogesh@trackora.test', role: 'TEAM_LEAD', is_active: true },
      department: { id: 'd1', organization_id: 'org-1', name: 'Tech', description: null, created_at: '2026-12-01T00:00:00Z', employee_count: 1 },
    })
    mockEmp.list.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 100, pages: 1 })
    mockTask.listProjects.mockResolvedValue([])
    mockTask.reporterOptions.mockResolvedValue([{ user_id: 'u-admin', name: 'Divya', role: 'ADMIN' } as never])

    const baseTlTask = {
      department_id: 'd1',
      department: 'Tech',
      department_name: 'Tech',
      project_name: '',
      task_details: '',
      assigned_to_employee_id: 'e-yogesh',
      assignee_name: 'Yogesh',
      assignee_code: 'TL-1',
      assigned_by_user_id: 'u-admin',
      assigned_by_name: 'divya@trackora.test',
      created_by_user_id: 'u-admin',
      created_by_name: 'Divya',
      reporter_user_id: 'u-admin',
      reporter_name: 'Divya',
      priority: 'MEDIUM' as const,
      start_date: '2026-12-10',
      assigned_date: '2026-12-10',
      due_date: '2026-12-16',
      due_time: null,
      allotted_time: 2,
      status_before_hold: null,
      total_time_taken: 0,
      remaining_or_over_time: 0,
      task_sheet_link: '',
      employee_remarks: '',
      submitted_date: null,
      quality_of_task: null,
      rating: null,
      admin_remarks: '',
      reviewed_date: null,
      reviewed_by_user_id: null,
      approved_by_name: null,
      rework_count: 0,
      cancel_reason: '',
      created_at: '2026-12-10T09:00:00Z',
      updated_at: '2026-12-10T09:00:00Z',
      attachments: [],
    }

    mockTask.listMine.mockImplementation(async ({ mode }) => {
      if (mode === 'recurring') {
        return {
          items: [
            {
              ...baseTlTask,
              id: 'tl-rec-1',
              task_code: 'RTASK-1',
              sub_task_code: 'RT-1',
              task_name: 'Daily quality check rule',
              status: 'NOT_STARTED',
              created_by_user_id: 'u-tl-yogesh',
              created_by_name: 'Yogesh',
              reporter_user_id: null,
              reporter_name: null,
              recurring_source_id: 'rule-1',
            },
          ],
          total: 1,
          page: 1,
          page_size: 100,
          pages: 1,
        }
      }
      return {
        items: [
          {
            ...baseTlTask,
            id: 'tl-list-1',
            task_code: 'NTASK-10',
            sub_task_code: 'NT-10',
            task_name: 'Build TL dashboard card',
            status: 'NOT_STARTED',
          },
          {
            ...baseTlTask,
            id: 'tl-ext-1',
            task_code: 'NTASK-25',
            sub_task_code: 'NT-23',
            task_name: 'Validate notification delivery',
            status: 'NOT_STARTED',
            reporter_name: 'Zunith',
            created_by_name: 'Zunith',
            department_request_status: 'approved',
          },
          {
            ...baseTlTask,
            id: 'tl-sub-1',
            task_code: 'NTASK-22',
            sub_task_code: 'NT-20',
            task_name: 'Audit access permissions',
            status: 'SUBMITTED',
            submitted_date: '2026-12-10T15:30:00Z',
            employee_remarks: 'Showcase submission is ready for review.',
            attachments: [
              {
                id: 'att-tl-1',
                task_id: 'tl-sub-1',
                filename: 'yogesh-submitted-work-notes.txt',
                content_type: 'text/plain',
                size_bytes: 512,
                uploaded_by_user_id: 'u-tl-yogesh',
                uploaded_by_name: 'Yogesh',
                is_creation_attachment: false,
                created_at: '2026-12-10T15:28:00Z',
              },
            ],
          },
          {
            ...baseTlTask,
            id: 'tl-done-1',
            task_code: 'NTASK-5',
            sub_task_code: 'NT-5',
            task_name: 'Ship initial setup',
            status: 'COMPLETED',
            quality_of_task: 'GOOD',
            rating: 5,
            reviewed_date: '2026-12-10T12:00:00Z',
            approved_by_name: 'Divya',
          },
        ],
        total: 4,
        page: 1,
        page_size: 100,
        pages: 1,
      }
    })
    mockTask.start.mockResolvedValue({ ...baseTlTask, id: 'tl-list-1', task_code: 'NTASK-10', sub_task_code: 'NT-10', task_name: 'Build TL dashboard card', status: 'IN_PROGRESS' })

    render(
      <MemoryRouter initialEntries={['/me/tasks?mode=normal&tab=summary']}>
        <Routes>
          <Route path="/me/tasks" element={<MyTasksPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Normal Mode')).toBeInTheDocument()
    for (const label of ['Summary', 'Backlog', 'Board', 'Calendar', 'List', 'External Task', 'Submitted', 'Completed', 'Trello']) {
      expect(screen.getByRole('tab', { name: new RegExp(label) })).toBeInTheDocument()
    }
    expect(screen.getByText('Task overview')).toBeInTheDocument()

    // External Task tab shows approved request task with Start button
    await user.click(screen.getByRole('tab', { name: /External Task/i }))
    expect(await screen.findByText('NTASK-25')).toBeInTheDocument()
    expect(screen.getAllByText('Zunith').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByRole('button', { name: /Start/i })).toBeInTheDocument()

    // Submitted tab shows Attachments + In Review badge
    await user.click(screen.getByRole('tab', { name: /^Submitted$/i }))
    expect(await screen.findByText('NTASK-22')).toBeInTheDocument()
    expect(screen.getByText('yogesh-submitted-work-notes.txt')).toBeInTheDocument()
    expect(screen.getByText('In Review')).toBeInTheDocument()

    // Switch to List -> Start button on normal task
    await user.click(screen.getByRole('tab', { name: /^List$/i }))
    expect(await screen.findByText('NTASK-10')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Start/i }))
    await waitFor(() => expect(mockTask.start).toHaveBeenCalledWith('tl-list-1'))

    // Switch to Recurring Tasks mode -> Trello hides & Create Task + Recurring badge appear on List
    await user.click(screen.getByRole('button', { name: 'Recurring Tasks' }))
    expect(await screen.findByText('Recurring Mode')).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /Trello/i })).not.toBeInTheDocument()
    // HRMS: recurring mode adds the Schedule tab, and switching mode returns to Summary.
    expect(screen.getByRole('tab', { name: /Schedule/i })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Summary/i })).toHaveAttribute('aria-selected', 'true')
    await user.click(screen.getByRole('tab', { name: /^List$/i }))
    expect(await screen.findByText('RTASK-1')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /Create Task/i }).length).toBeGreaterThanOrEqual(1) // toolbar and table footer
  })

  it('opens a team lead\'s department board inside their own area, not the staff area', async () => {
    useAuthStore.setState((s) => ({ user: { ...s.user!, id: 'u-tl', role: 'TEAM_LEAD', employee_id: 'e-tl', department_id: 'd1' } }))
    mockEmp.get.mockResolvedValue({ id: 'e-tl', department_id: 'd1', department: { id: 'd1', name: 'Tech' } } as never)
    mockDept.listAll.mockResolvedValue([{ id: 'd1', organization_id: 'org-1', name: 'Tech', description: null, created_at: '', employee_count: 1 }])
    mockTask.overview.mockResolvedValue({ department_count: 0, project_count: 0, task_count: 0, departments: [] })
    mockEmptyBoard()
    mockTask.listDepartmentRequests.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 1, pages: 0 })
    render(
      <MemoryRouter initialEntries={['/me/departments']}>
        <Routes>
          <Route path="/me/departments" element={<TasksDepartmentsPage />} />
          <Route path="/tasks/*" element={<p>staff area</p>} />
        </Routes>
      </MemoryRouter>,
    )
    // A team lead lands directly on their own department's board, still inside /me.
    expect(await screen.findByRole('heading', { name: 'Tech Tasks' })).toBeInTheDocument()
    expect(screen.queryByText('staff area')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Back/ })).toHaveAttribute('href', '/me/departments')
  })
})
