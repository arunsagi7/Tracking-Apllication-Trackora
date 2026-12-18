import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import TasksPage from '@/pages/Tasks/TasksPage'
import MyTasksPage from '@/pages/Employee/MyTasksPage'
import { employeeService } from '@/services/employeeService'
import { taskService } from '@/services/taskService'
import { attendanceService } from '@/services/attendanceService'
import { parseTaskRows } from '@/utils/taskBulkUpload'
import { addDays, parseCsv, todayIso } from '@/utils/taskWorkspace'
import { useAuthStore } from '@/stores/authStore'
import type { EmployeeRecord } from '@/types/employee'
import type { Task } from '@/types/task'

vi.mock('@/services/attendanceService', () => ({ attendanceService: { myStatus: vi.fn() } }))
vi.mock('@/services/taskService', () => ({
  taskService: {
    listForReview: vi.fn(),
    listMine: vi.fn(),
    workspace: vi.fn(),
    reviewQueue: vi.fn(),
    listRecurring: vi.fn(),
    activeSession: vi.fn(),
    reportMine: vi.fn(),
    reportAdmin: vi.fn(),
    reporterOptions: vi.fn(),
    listProjects: vi.fn(),
    create: vi.fn(),
    remove: vi.fn(),
    start: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    get: vi.fn(),
  },
}))
vi.mock('@/services/employeeService', () => ({ employeeService: { list: vi.fn(), get: vi.fn() } }))

const mockTask = vi.mocked(taskService)
const mockEmp = vi.mocked(employeeService)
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
  mockAttendance.myStatus.mockResolvedValue({ active_session: { id: 's1' } } as never)
}

const today = todayIso()

function task(over: Partial<Task>): Task {
  return {
    id: 't1', task_code: 'ENG-001', sub_task_code: null, department_id: null, department_name: 'Engineering',
    project_name: 'Website', task_name: 'Build hero', task_details: '', assigned_to_employee_id: 'e1',
    assignee_name: 'Asha K', assignee_code: 'E1', assigned_by_user_id: null, assigned_by_name: null,
    priority: 'MEDIUM', start_date: today, assigned_date: today, due_date: addDays(today, 3), due_time: null,
    allotted_time: 4, status: 'NOT_STARTED', status_before_hold: null, total_time_taken: 0, remaining_or_over_time: 0,
    task_sheet_link: '', employee_remarks: '', submitted_date: null, quality_of_task: null, rating: null,
    admin_remarks: '', reviewed_date: null, reviewed_by_user_id: null, rework_count: 0, cancel_reason: '',
    created_at: `${today}T08:00:00Z`, updated_at: `${today}T08:00:00Z`, ...over,
  }
}

const TASKS: Task[] = [
  task({ id: 't1' }),
  task({ id: 't2', task_code: 'ENG-002', task_name: 'Fix login bug', project_name: 'HRMS', assigned_to_employee_id: 'e2', assignee_name: 'Ravi M', priority: 'HIGH', status: 'SUBMITTED', submitted_date: `${today}T10:00:00Z`, task_sheet_link: 'https://example.com/pr/1', total_time_taken: 2 }),
  task({ id: 't3', task_code: 'ENG-003', task_name: 'Write docs', status: 'COMPLETED', quality_of_task: 'GOOD', rating: 4, total_time_taken: 1 }),
  task({ id: 't4', task_code: 'ENG-004', task_name: 'Plan sprint', start_date: addDays(today, 5), due_date: addDays(today, 8) }),
  task({ id: 't5', task_code: 'ENG-005', task_name: 'Overdue thing', due_date: addDays(today, -2), status: 'IN_PROGRESS', total_time_taken: 1 }),
]

const page = (items: Task[]) => ({ items, total: items.length, page: 1, page_size: 100, pages: 1 })

const employee = (id: string, first: string, code: string, email: string) =>
  ({ id, first_name: first, last_name: null, employee_code: code, employment_status: 'ACTIVE', user: { email } }) as unknown as EmployeeRecord

const EMPLOYEES = [employee('e1', 'Asha', 'E1', 'asha@x.test'), employee('e2', 'Ravi', 'E2', 'ravi@x.test')]

beforeEach(() => {
  vi.resetAllMocks()
  bridgeWorkspace()
  useAuthStore.setState({ user: null })
  mockTask.listForReview.mockResolvedValue(page(TASKS))
  mockTask.listMine.mockResolvedValue(page(TASKS))
  mockTask.activeSession.mockResolvedValue({ active: false, task_id: null, task_code: null, task_name: null, session: null })
  mockTask.reportMine.mockResolvedValue({ summary: { total_tasks: 5, completed: 1, completion_rate: 20, overdue: 1, total_hours: 4, avg_rating: 4 }, by_status: [], by_quality: [], tasks: [] })
  mockTask.reporterOptions.mockResolvedValue([])
  mockTask.listProjects.mockResolvedValue([])
  mockTask.get.mockReturnValue(new Promise(() => {}))
  mockEmp.list.mockResolvedValue({ items: EMPLOYEES, total: 2, page: 1, page_size: 100, pages: 1 } as never)
})

const renderAt = (ui: React.ReactNode, path = '/') => render(<MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>)

describe('Admin task workspace', () => {
  it('shows the task workspace views, keeps Calendar, removes Timeline, and hides closed tasks from the List', async () => {
    renderAt(<TasksPage />)
    expect(await screen.findByText('Build hero')).toBeInTheDocument()
    for (const name of ['List', 'Board', 'Trello', 'Calendar', 'Review', 'Completed', 'Summary']) {
      expect(screen.getByRole('tab', { name: new RegExp(name) })).toBeInTheDocument()
    }
    expect(screen.queryByRole('tab', { name: /Timeline/ })).not.toBeInTheDocument()
    expect(screen.queryByText('Write docs')).not.toBeInTheDocument()
    expect(screen.getByText('2 overdue')).toBeInTheDocument()
  })

  it('filters by search, assignee and priority', async () => {
    const user = userEvent.setup()
    renderAt(<TasksPage />)
    await screen.findByText('Build hero')
    await user.type(screen.getByRole('searchbox'), 'login')
    expect(screen.getByText('Fix login bug')).toBeInTheDocument()
    expect(screen.queryByText('Build hero')).not.toBeInTheDocument()
    await user.clear(screen.getByRole('searchbox'))
    await user.selectOptions(screen.getByLabelText('Filter by assignee'), 'e2')
    expect(screen.queryByText('Build hero')).not.toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Filter by assignee'), '')
    await user.selectOptions(screen.getByLabelText('Filter by priority'), 'HIGH')
    expect(screen.getByText('Fix login bug')).toBeInTheDocument()
    expect(screen.queryByText('Plan sprint')).not.toBeInTheDocument()
  })

  it('Review and Completed tabs show the right tasks', async () => {
    const user = userEvent.setup()
    renderAt(<TasksPage />)
    await screen.findByText('Build hero')
    await user.click(screen.getByRole('tab', { name: /Review/ }))
    expect(screen.getByText('Fix login bug')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'https://example.com/pr/1' })).toBeInTheDocument()
    expect(screen.queryByText('Build hero')).not.toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: /Completed/ }))
    expect(screen.getByText('Write docs')).toBeInTheDocument()
    expect(screen.getByText('4/5')).toBeInTheDocument()
  })

  it('Board groups by status and Trello groups by project', async () => {
    const user = userEvent.setup()
    renderAt(<TasksPage />)
    await screen.findByText('Build hero')
    await user.click(screen.getByRole('tab', { name: /Board/ }))
    expect(within(screen.getByRole('region', { name: 'SUBMITTED' })).getByText('Fix login bug')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'DONE' })).getByText('Write docs')).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: /Trello/ }))
    expect(within(screen.getByRole('region', { name: 'HRMS' })).getByText('Fix login bug')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Website' })).getAllByRole('button', { name: /Add a card/ })).toHaveLength(1)
  })

  it('quick-adds a task from the list', async () => {
    const user = userEvent.setup()
    mockTask.create.mockResolvedValue(task({ id: 'new' }))
    renderAt(<TasksPage />)
    await screen.findByText('Build hero')
    await user.click(screen.getByRole('button', { name: /Quick Inline/ }))
    await waitFor(() => expect(screen.getByLabelText('New task assignee')).toHaveTextContent('Ravi'))
    await user.type(screen.getByLabelText('New task name'), 'Ship release')
    await user.selectOptions(screen.getByLabelText('New task assignee'), 'e2')
    await user.click(screen.getByRole('button', { name: /^Add$/ }))
    await waitFor(() => expect(mockTask.create).toHaveBeenCalledWith(expect.objectContaining({ task_name: 'Ship release', assigned_to_employee_id: 'e2', priority: 'MEDIUM' })))
  })

  it('deletes a task only after confirming, and not when time is logged', async () => {
    const user = userEvent.setup()
    mockTask.remove.mockResolvedValue(undefined)
    renderAt(<TasksPage />)
    await screen.findByText('Build hero')
    expect(screen.getByRole('button', { name: 'Delete Overdue thing' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Delete Build hero' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Delete task' })
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(mockTask.remove).toHaveBeenCalledWith('t1'))
  })

  it('opens the tab from the URL', async () => {
    renderAt(<TasksPage />, '/?tab=summary')
    expect(await screen.findByText('Total Work Items')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Summary/ })).toHaveAttribute('aria-selected', 'true')
  })
})

describe('Employee task workspace', () => {
  it('shows the same views with Submitted instead of Review, and row timer actions', async () => {
    const user = userEvent.setup()
    useAuthStore.setState({ user: { id: 'u1', organization_id: 'o1', email: 'asha@x.test', role: 'EMPLOYEE', is_active: true, created_at: '', updated_at: '', organization: { id: 'o1', name: 'Org', slug: 'org' }, employee_id: 'e1', department_id: null } as never })
    mockEmp.get.mockResolvedValue(EMPLOYEES[0])
    mockTask.start.mockResolvedValue(task({ status: 'IN_PROGRESS' }))
    mockTask.listMine.mockResolvedValue(page(TASKS.filter((t) => t.status !== 'IN_PROGRESS'))) // a running task blocks Start
    renderAt(<MyTasksPage />, '/?tab=list')
    expect(await screen.findByText('Build hero')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Submitted/ })).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /Review/ })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Filter by assignee')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Bulk upload/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Delete/ })).not.toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: /Start/ })[0])
    await waitFor(() => expect(mockTask.start).toHaveBeenCalledWith('t1'))
    await user.click(screen.getByRole('tab', { name: /Submitted/ }))
    expect(screen.getByText('Fix login bug')).toBeInTheDocument()
  })
})

describe('bulk upload parsing', () => {
  it('parses quoted CSV', () => {
    expect(parseCsv('a,"b, c","d ""e"""\r\n1,2,3\n')).toEqual([['a', 'b, c', 'd "e"'], ['1', '2', '3']])
  })

  it('matches assignees by code, email or name and reports row problems', () => {
    const csv = [
      'Project Name,Task Name,Task Details,Assign To,Priority,Allotted Hours,Start Date,Due Date,Due Time',
      'Web,Hero,,E1,High,4,2026-12-09,10/12/2026,05:00 PM',
      'Web,Docs,,ravi@x.test,,,,,',
      'Web,Nobody,,ghost,Low,,,,',
      'Web,,,,Low,,,,',
      'Web,Bad dates,,Asha,Low,,2026-12-10,2026-12-01,',
    ].join('\n')
    const rows = parseTaskRows(csv, EMPLOYEES)
    expect(rows[0].input).toMatchObject({ assigned_to_employee_id: 'e1', priority: 'HIGH', allotted_time: 4, due_date: '2026-12-10', due_time: '17:00' })
    expect(rows[1].input).toMatchObject({ assigned_to_employee_id: 'e2', priority: 'MEDIUM', due_date: null })
    expect(rows[2].error).toMatch(/No active employee/)
    expect(rows[3].error).toMatch(/Task name is missing/)
    expect(rows[4].error).toMatch(/before the start date/)
  })
})
