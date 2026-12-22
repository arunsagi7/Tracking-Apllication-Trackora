import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { InterTeamCreateModal } from '@/components/tasks/InterTeamCreateModal'
import { ActiveTaskBanner } from '@/components/taskManagement/ActiveTaskBanner'
import KpiPage from '@/pages/TaskManagement/KpiPage'
import WorkSchedulePage from '@/pages/TaskManagement/WorkSchedulePage'
import { employeeService } from '@/services/employeeService'
import { taskService } from '@/services/taskService'
import { describeWorkingDays, formatClock, formatDays } from '@/utils/workSchedule'
import type { PerformanceReport, WorkSchedule } from '@/types/task'

vi.mock('@/services/taskService', () => ({
  taskService: {
    reporterOptions: vi.fn(), createInterTeam: vi.fn(), createAdopsFlow: vi.fn(), resume: vi.fn(),
    workSchedule: vi.fn(), saveWorkSchedule: vi.fn(), performanceReport: vi.fn(),
  },
}))
vi.mock('@/services/employeeService', () => ({
  employeeService: { list: vi.fn() },
  departmentService: { listAll: vi.fn() },
}))

const mockTask = vi.mocked(taskService)

beforeEach(() => {
  vi.resetAllMocks()
  mockTask.reporterOptions.mockResolvedValue([{ user_id: 'u-lead', name: 'Lead', role: 'TEAM_LEAD', department_name: 'Ops', team_lead_order: 1 }])
  vi.mocked(employeeService.list).mockResolvedValue({
    items: [
      { id: 'e1', first_name: 'Asha', last_name: null, employment_status: 'ACTIVE', department_id: 'd1' },
      { id: 'e2', first_name: 'Other', last_name: null, employment_status: 'ACTIVE', department_id: 'd2' },
    ],
    total: 2, page: 1, page_size: 100, pages: 1,
  } as never)
})

describe('Adops Team Flow form', () => {
  async function fillStep(area: HTMLElement, name: string, label = 'Task name', assignee = 'Assignee', hours = 'Hours') {
    const form = within(area)
    await userEvent.type(form.getByLabelText(label, { exact: false }), name)
    await userEvent.selectOptions(form.getByLabelText(assignee, { exact: false }), 'e1')
    await userEvent.clear(form.getByLabelText(hours))
    await userEvent.type(form.getByLabelText(hours), '2')
  }

  it('creates every project and the gated final task in one request', async () => {
    mockTask.createAdopsFlow.mockResolvedValue({ adops_code: 'ADOPS-1' } as never)
    const onCreated = vi.fn()
    render(<InterTeamCreateModal departmentId="d1" scope="team" peopleDepartmentId="d1" onClose={vi.fn()} onCreated={onCreated} />)

    await userEvent.click(screen.getByRole('checkbox', { name: 'Adops Team Flow' }))
    await screen.findAllByRole('option', { name: 'Asha' })
    // A team lead only sees their own department.
    expect(screen.queryByRole('option', { name: 'Other' })).not.toBeInTheDocument()

    const count = screen.getByLabelText('Number of projects')
    await userEvent.click(count)
    await userEvent.keyboard('2')
    await waitFor(() => expect(screen.getByText('TOTAL SUBTASKS INCLUDING FINAL: 3')).toBeInTheDocument())

    await userEvent.click(screen.getByRole('button', { name: 'Create workflow' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Complete every project and series, including assignee and allotted time.')

    for (const letter of ['A', 'B']) {
      const project = screen.getByRole('region', { name: `Project ${letter}` })
      await userEvent.type(within(project).getByLabelText('Project name', { exact: false }), `Client ${letter}`)
      await fillStep(within(project).getByRole('group', { name: 'Series 1' }), `Step ${letter}`)
    }
    await userEvent.click(screen.getByRole('button', { name: 'Create workflow' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Complete the final task, choose one assignee, and enter allotted time.')
    expect(mockTask.createAdopsFlow).not.toHaveBeenCalled()

    await fillStep(screen.getByRole('region', { name: 'Final task' }), 'Wrap up', 'Final task name', 'Final assignee', 'Allotted hours')
    await userEvent.click(screen.getByRole('button', { name: 'Create workflow' }))
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('ADOPS-1 created with 2 projects and a gated final task.'))
    const input = mockTask.createAdopsFlow.mock.calls[0][0]
    expect(input.projects.map((project) => project.project_name)).toEqual(['Client A', 'Client B'])
    expect(input.projects[1].series[0]).toMatchObject({ task_name: 'Step B', assigned_to_employee_id: 'e1', allotted_hours: 2 })
    expect(input.final_task.task_name).toBe('Wrap up')
  }, 20_000)
})

describe('Active task banner', () => {
  it('counts down a break, flags an overrun and resumes the task', async () => {
    mockTask.resume.mockResolvedValue({} as never)
    const onChanged = vi.fn()
    const started = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString()
    const session = (minutesAgo: number) => ({
      active: false, task_id: null, task_code: null, task_name: null, session: null,
      active_pause: {
        task_id: 't1', task_code: 'NTASK-1', task_name: 'Edit reel', pause_type: 'BREAK' as const,
        break_option: '15_mins', break_duration_minutes: 15, reason: 'Tea', start_time: started(minutesAgo),
      },
    })
    const props = { taskLink: '/me/tasks', showIdle: true, onChanged }
    const { unmount } = render(<MemoryRouter><ActiveTaskBanner session={session(5)} {...props} /></MemoryRouter>)
    expect(screen.getByText('Currently on break (15 mins)')).toBeInTheDocument()
    expect(screen.getByText(/^(10:00|09:5\d) remaining$/)).toBeInTheDocument()
    unmount()

    render(<MemoryRouter><ActiveTaskBanner session={session(20)} {...props} /></MemoryRouter>)
    expect(screen.getByText(/^05:0\d \(Exceeded\)$/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Resume Task' }))
    expect(mockTask.resume).toHaveBeenCalledWith('t1')
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
  })
})

describe('Work Schedule page', () => {
  const schedule: WorkSchedule = {
    daily_target_hours: 10, shift_start: '09:00', shift_end: '20:00', shift_hours: 11, working_days: [0, 1, 2, 3, 4, 5],
    breaks: [{ name: 'Lunch', start: '13:00', end: '13:30', duration_minutes: 30 }],
    break_allowance_minutes: 30, break_allowance_hours: 0.5, net_scheduled_minutes: 630,
  }

  it('is read-only until Edit, and saves the changed schedule', async () => {
    mockTask.workSchedule.mockResolvedValue(schedule)
    mockTask.saveWorkSchedule.mockResolvedValue({ ...schedule, daily_target_hours: 8, working_days: [0, 1, 2, 3, 4] })
    render(<WorkSchedulePage />)
    const target = await screen.findByLabelText('Daily target work hours')
    expect(target).toBeDisabled()
    expect(screen.getByText(/Shift: 9:00 AM – 8:00 PM \(11\.00 hours\).*Net shift time after breaks: 630 minutes/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Edit schedule' }))
    await userEvent.clear(target)
    await userEvent.type(target, '8')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Saturday' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Work schedule saved.')
    expect(mockTask.saveWorkSchedule).toHaveBeenCalledWith({
      daily_target_hours: 8, shift_start: '09:00', shift_end: '20:00', working_days: [0, 1, 2, 3, 4],
      breaks: [{ name: 'Lunch', start: '13:00', end: '13:30' }],
    })
    expect(screen.getByLabelText('Daily target work hours')).toBeDisabled()
  })

  it('describes working days and times', () => {
    expect(formatDays([0, 1, 2, 3, 4, 5])).toBe('Mon–Sat')
    expect(formatDays([0, 2, 4])).toBe('Mon, Wed, Fri')
    expect(describeWorkingDays([0, 1, 2, 3, 4])).toBe('Mon–Fri (Sat, Sun off)')
    expect(formatClock('13:05')).toBe('1:05 PM')
    expect(formatClock('00:30')).toBe('12:30 AM')
  })
})

describe('KPI page', () => {
  const report = (isAdmin: boolean): PerformanceReport => ({
    year: 2026, available_years: [2026, 2025], is_admin: isAdmin,
    target_employee: { id: 'e1', name: 'Asha', role: 'EMPLOYEE', department: 'Ops', employee_code: 'E-1' },
    employees: isAdmin ? [
      { id: 'e1', name: 'Asha', role: 'EMPLOYEE', department: 'Ops', employee_code: 'E-1' },
      { id: 'e2', name: 'Ravi', role: 'EMPLOYEE', department: 'Ops', employee_code: 'E-2' },
    ] : [],
    closed_months: [{
      month_num: 1, month_name: 'Jan 2026', full_month_name: 'January 2026', target_hours: 270, working_days: 27,
      assigned_hours: 280, completed_hours: 275, working_hours: 260, effective_hours: 275, avg_rating: 4.5, rework_count: 1,
      on_time_pct: 90, target_met_status: 'Fully Met', target_met_code: 'fully_met', completed_tasks_count: 9, assigned_tasks_count: 10,
    }],
    current_month: {
      month_label: 'December 2026', as_of_date: '2026-12-22', working_days_elapsed: 19, target_hours_to_date: 190,
      assigned_tasks_count: 4, completed_tasks_count: 3, incomplete_tasks_count: 1, assigned_hours: 20, completed_hours: 15,
      working_hours: 14, avg_rating: null, rework_count: 0,
    },
    summary: {
      daily_target_hours: 10, working_day_indices: [0, 1, 2, 3, 4, 5], shift_start: '09:00', shift_end: '20:00',
      target_hours_per_month: 270, total_closed_months: 1, total_target_hours: 270, total_assigned_hours: 280,
      total_completed_hours: 275, fully_met_count: 1, partially_met_count: 0, below_avg_count: 0, not_met_count: 0,
      met_target_months: 1, consistency_text: '1 out of 1 months target met (100% Consistency)', consistency_percentage: 100,
      overall_avg_rating: 4.5, overall_on_time_pct: 90, total_reworks: 1,
    },
    annual_performance: {
      evaluated_year: 2026, evaluated_months_count: 1, evaluated_period_label: 'Jan 2026 - Jan 2026', presented_target_hours: 270,
      total_completed_hours: 275, capacity_percentage: 100, capacity_score: 50, overall_avg_rating: 4.5, quality_percentage: 90,
      quality_score: 45, final_score: 95, score_gap: 5, band_name: 'Band A+ (Outstanding)', band_code: 'band_a_plus',
      band_color: '#16a34a', assessment_summary: 'Exceeded.', total_reworks: 1, overall_on_time_pct: 90,
      score_pie_data: [{ name: 'Capacity Score (50%)', value: 50, color: '#3b82f6' }],
      target_met_pie_data: [{ name: 'Fully Met', value: 1, color: '#10b981' }],
    },
  })

  it('lets an admin pick an employee and open the annual assessment', async () => {
    mockTask.performanceReport.mockResolvedValue(report(true))
    render(<KpiPage />)
    expect(await screen.findByText('95%')).toBeInTheDocument()
    expect(screen.getByText('YES (Fully Met)')).toBeInTheDocument()
    await userEvent.selectOptions(screen.getByLabelText('Employee:'), 'e2')
    await waitFor(() => expect(mockTask.performanceReport).toHaveBeenLastCalledWith(expect.objectContaining({ employee_id: 'e2' })))
    await userEvent.click(await screen.findByRole('button', { name: 'Calculate Annual Performance' }))
    expect(await screen.findByRole('heading', { name: /Annual Performance Assessment — Asha/ })).toBeInTheDocument()
  })

  it('shows an employee only their own report', async () => {
    mockTask.performanceReport.mockResolvedValue(report(false))
    render(<KpiPage />)
    expect(await screen.findByText('95%')).toBeInTheDocument()
    expect(screen.queryByLabelText('Employee:')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Calculate Annual Performance' })).not.toBeInTheDocument()
  })
})
