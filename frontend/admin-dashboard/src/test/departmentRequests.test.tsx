import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DepartmentRequestsBoard } from '@/components/tasks/DepartmentRequestsBoard'
import { employeeService } from '@/services/employeeService'
import { taskService } from '@/services/taskService'
import { useAuthStore } from '@/stores/authStore'
import type { AuthUser } from '@/types/auth'
import type { Task } from '@/types/task'

vi.mock('@/services/taskService', () => ({
  taskService: {
    workspace: vi.fn(),
    decideDepartmentRequest: vi.fn(),
    update: vi.fn(),
  },
}))
vi.mock('@/services/employeeService', () => ({
  employeeService: { list: vi.fn() },
  departmentService: { listAll: vi.fn() },
}))

const mockTask = vi.mocked(taskService)

function user(role: AuthUser['role'], employee_id: string | null = null): AuthUser {
  return {
    id: 'u-me', organization_id: 'o', email: 'me@x.test', role, is_active: true, created_at: '', updated_at: '',
    organization: { id: 'o', name: 'Org', slug: 'org' }, employee_id, department_id: null,
  }
}

const request = {
  id: 'task-1', task_code: 'DES-7', sub_task_code: null, department_id: 'dept-design', department_name: 'Design',
  project_name: 'Website', task_name: 'Banner for launch', task_details: '', assigned_to_employee_id: 'e-asha',
  assignee_name: 'Asha K', assignee_code: 'E1', assigned_by_user_id: 'u-sales', assigned_by_name: 'Sales Lead',
  priority: 'HIGH', start_date: '2026-12-22', assigned_date: '2026-12-22', due_date: '2026-12-24', due_time: null,
  allotted_time: 3, status: 'NOT_STARTED', status_before_hold: null, total_time_taken: 0, remaining_or_over_time: 0,
  task_sheet_link: '', employee_remarks: '', submitted_date: null, quality_of_task: null, rating: null,
  admin_remarks: '', reviewed_date: null, reviewed_by_user_id: null, rework_count: 0, cancel_reason: '',
  department_request_status: 'pending', created_at: '2026-12-22T08:00:00Z', updated_at: '2026-12-22T08:00:00Z',
} as unknown as Task

const employee = (id: string, first: string, department_id: string) =>
  ({ id, first_name: first, last_name: null, employee_code: id, employment_status: 'ACTIVE', department_id,
     user: { email: `${id}@x.test` } }) as never

beforeEach(() => {
  vi.resetAllMocks()
  mockTask.workspace.mockResolvedValue([request])
  mockTask.decideDepartmentRequest.mockResolvedValue(request)
  mockTask.update.mockResolvedValue(request)
  vi.mocked(employeeService.list).mockResolvedValue({
    items: [employee('e-asha', 'Asha', 'dept-design'), employee('e-ravi', 'Ravi', 'dept-design'), employee('e-sam', 'Sam', 'dept-sales')],
    total: 3, page: 1, page_size: 100, pages: 1,
  } as never)
})

const renderBoard = (departmentId?: string) =>
  render(<MemoryRouter><DepartmentRequestsBoard departmentId={departmentId} /></MemoryRouter>)

describe('Requests From Other Department (HRMS)', () => {
  it('admin sees every pending request as a read-only list and approves it', async () => {
    useAuthStore.setState({ user: user('ADMIN') })
    renderBoard()
    expect(await screen.findByText('Banner for launch')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Requests From Other Department' })).toBeInTheDocument()
    expect(mockTask.workspace).toHaveBeenCalledWith({ scope: 'department_requests', mode: 'normal', request_status: 'pending' })
    // The task can't be opened or edited from here; only reassign / approve / reject.
    expect(screen.queryByRole('button', { name: /Banner for launch/ })).not.toBeInTheDocument()
    expect(screen.getByTitle('Use the request actions to approve, reject, or reassign this task')).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Request Decision' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /Approve/ }))
    await waitFor(() => expect(mockTask.decideDepartmentRequest).toHaveBeenCalledWith('task-1', 'APPROVE'))
  })

  it('reassigns only to employees of the task department, never to unassigned', async () => {
    useAuthStore.setState({ user: user('ADMIN') })
    renderBoard()
    await screen.findByText('Banner for launch')
    await userEvent.click(screen.getByRole('button', { name: /Change assignee for DES-7/ }))
    const menu = await screen.findByRole('listbox', { name: 'Assignee options' })
    expect(menu).toHaveTextContent('Ravi')
    expect(menu).not.toHaveTextContent('Sam')
    expect(menu).not.toHaveTextContent('Unassigned')
    await userEvent.click(screen.getByRole('button', { name: /Ravi/ }))
    await waitFor(() => expect(mockTask.update).toHaveBeenCalledWith('task-1', { assigned_to_employee_id: 'e-ravi' }))
  })

  it('team lead sees requests routed to their department and must confirm a rejection', async () => {
    useAuthStore.setState({ user: user('TEAM_LEAD', 'e-lead') })
    renderBoard('dept-design')
    await screen.findByText('Banner for launch')
    expect(screen.getByRole('heading', { name: 'Pending Requests From Other Department' })).toBeInTheDocument()
    expect(mockTask.workspace).toHaveBeenCalledWith({
      scope: 'department_requests', mode: 'normal', request_status: 'pending', department_id: 'dept-design',
    })
    await userEvent.click(screen.getByRole('button', { name: /Reject/ }))
    expect(screen.getByText('The requester will be notified.')).toBeInTheDocument()
    expect(mockTask.decideDepartmentRequest).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Yes, reject' }))
    await waitFor(() => expect(mockTask.decideDepartmentRequest).toHaveBeenCalledWith('task-1', 'REJECT'))
  })

  it('switches between normal, recurring and inter-team requests', async () => {
    useAuthStore.setState({ user: user('ADMIN') })
    renderBoard()
    await screen.findByText('Banner for launch')
    await userEvent.click(screen.getByRole('button', { name: 'Inter-Team Tasks' }))
    await waitFor(() =>
      expect(mockTask.workspace).toHaveBeenLastCalledWith({ scope: 'department_requests', mode: 'interteam', request_status: 'pending' }),
    )
    expect(await screen.findByText('Inter-Team Mode')).toBeInTheDocument()
  })
})
