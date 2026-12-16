import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EmployeeFormModal } from '@/components/employees/EmployeeFormModal'
import { adminService, employeeService } from '@/services/employeeService'
import type { Department, EmployeeRecord } from '@/types/employee'

vi.mock('@/services/employeeService', () => ({
  employeeService: { create: vi.fn(), update: vi.fn(), list: vi.fn() },
  adminService: { list: vi.fn() },
}))

const design: Department = { id: 'd1', organization_id: 'o1', name: 'Design', description: null, created_at: '2026-01-01T00:00:00Z', employee_count: 1 }

const cara: EmployeeRecord = {
  id: 'e1', organization_id: 'o1', user_id: 'u1', department_id: 'd1', employee_code: 'DSN-001',
  first_name: 'Cara', last_name: 'Singh', designation: 'Tester', reports_to_user_id: 'a1', phone: null, date_of_joining: null,
  employment_status: 'ACTIVE', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
  user: { id: 'u1', email: 'cara@example.com' } as EmployeeRecord['user'], department: design,
}

/** Renders the form the way EmployeesPage does: a NEW inline onClose on every parent render. */
function renderForm(props: { employee?: EmployeeRecord; onSaved?: (e: EmployeeRecord) => void } = {}) {
  const onSaved = props.onSaved ?? vi.fn()
  const ui = (loading: boolean) => (
    <EmployeeFormModal employee={props.employee} departments={loading ? [] : [design]} departmentsLoading={loading}
      onClose={() => {}} onSaved={onSaved} />
  )
  const view = render(ui(true))
  return { ...view, parentRerender: (loading = false) => view.rerender(ui(loading)), onSaved }
}

beforeEach(() => {
  vi.mocked(adminService.list).mockResolvedValue([{ id: 'a1', full_name: 'Divya', email: 'divya@example.com', is_active: true }] as never)
  vi.mocked(employeeService.list).mockResolvedValue({ items: [cara], total: 1, page: 1, page_size: 100, pages: 1 })
})
afterEach(() => vi.clearAllMocks())

describe('Employee form focus', () => {
  it('first field is focused once when the form opens', () => {
    renderForm()
    expect(document.activeElement?.id).toBe('first_name')
  })

  it('keeps focus in the field being typed when the page re-renders (the reported bug)', async () => {
    const user = userEvent.setup()
    const { parentRerender } = renderForm()
    for (const id of ['last_name', 'email', 'employee_code', 'designation', 'phone']) {
      await user.click(document.getElementById(id)!)
      parentRerender(false) // e.g. departments finished loading / list refreshed
      parentRerender(false)
      expect(document.activeElement?.id).toBe(id)
      await user.type(document.activeElement as HTMLElement, 'x1')
      expect(document.activeElement?.id).toBe(id)
    }
    expect((document.getElementById('first_name') as HTMLInputElement).value).toBe('')
  })

  it('Tab moves forward through the fields and re-renders do not pull focus back', async () => {
    const user = userEvent.setup()
    const { parentRerender } = renderForm()
    await user.tab()
    expect(document.activeElement?.id).toBe('last_name')
    parentRerender(false)
    expect(document.activeElement?.id).toBe('last_name')
  })

  it('Add Employee sends every value to the right field', async () => {
    const user = userEvent.setup()
    vi.mocked(employeeService.create).mockResolvedValue(cara)
    const { parentRerender, onSaved } = renderForm()
    parentRerender(false)
    await user.type(screen.getByLabelText('First name *'), 'Zed')
    await user.type(screen.getByLabelText('Last name'), 'Playwright')
    parentRerender(false)
    await user.type(screen.getByLabelText('Email *'), 'zed@example.com')
    await user.type(screen.getByLabelText('Employee code *'), 'PW-001')
    parentRerender(false)
    await user.selectOptions(screen.getByLabelText('Department'), 'd1')
    await user.type(screen.getByLabelText('Designation'), 'QA Bot')
    parentRerender(false)
    await user.type(screen.getByLabelText('Phone number'), '+91 98765 43210')
    await screen.findByRole('option', { name: 'Admin: Divya' })
    await user.selectOptions(screen.getByLabelText('Reporting to *'), 'a1')
    await user.click(screen.getByRole('button', { name: /^(save|create|add)/i }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(employeeService.create).toHaveBeenCalledWith(expect.objectContaining({
      first_name: 'Zed', last_name: 'Playwright', email: 'zed@example.com', employee_code: 'PW-001',
      department_id: 'd1', designation: 'QA Bot', phone: '+91 98765 43210',
    }))
  })

  it('Edit Employee updates only the edited field', async () => {
    const user = userEvent.setup()
    vi.mocked(employeeService.update).mockResolvedValue({ ...cara, designation: 'Lead Designer' })
    const { parentRerender, onSaved } = renderForm({ employee: cara })
    parentRerender(false)
    const designation = screen.getByLabelText('Designation')
    await user.clear(designation)
    parentRerender(false)
    await user.type(designation, 'Lead Designer')
    await user.click(screen.getByRole('button', { name: /^(save|update)/i }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(employeeService.update).toHaveBeenCalledWith('e1', { designation: 'Lead Designer' })
  })

  it('validation messages still show', async () => {
    const user = userEvent.setup()
    renderForm()
    await user.type(screen.getByLabelText('Phone number'), 'abc')
    await user.click(screen.getByRole('button', { name: /^(save|create|add)/i }))
    expect(await screen.findByText('First name is required.')).toBeInTheDocument()
    expect(screen.getByText('Email is required.')).toBeInTheDocument()
    expect(screen.getByText('Employee code is required.')).toBeInTheDocument()
    expect(screen.getByText(/Use 6–32 digits/)).toBeInTheDocument()
    expect(employeeService.create).not.toHaveBeenCalled()
  })

  it('Escape still closes the form with the latest onClose', async () => {
    const user = userEvent.setup()
    const first = vi.fn()
    const latest = vi.fn()
    const { rerender } = render(<EmployeeFormModal departments={[design]} departmentsLoading={false} onClose={first} onSaved={vi.fn()} />)
    rerender(<EmployeeFormModal departments={[design]} departmentsLoading={false} onClose={latest} onSaved={vi.fn()} />)
    await user.keyboard('{Escape}')
    expect(latest).toHaveBeenCalledTimes(1)
    expect(first).not.toHaveBeenCalled()
  })
})
