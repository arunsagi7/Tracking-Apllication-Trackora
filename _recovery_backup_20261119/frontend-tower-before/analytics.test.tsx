import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DataState } from '@/components/analytics/DataState'
import { ExportButton } from '@/components/analytics/ExportButton'
import { EmployeesTab } from '@/components/analytics/EmployeesTab'
import { OverviewTab } from '@/components/analytics/OverviewTab'
import { ApplicationsTab } from '@/components/analytics/ApplicationsTab'
import type { AnalyticsFilters } from '@/hooks/useAnalyticsFilters'
import AnalyticsPage from '@/pages/Analytics/AnalyticsPage'
import { analyticsService } from '@/services/analyticsService'
import { useAuthStore } from '@/stores/authStore'
import type { AuthUser } from '@/types/auth'
import { presetRange } from '@/utils/analytics'
import * as fx from '@/test/fixtures'

vi.mock('@/services/analyticsService', () => ({
  analyticsService: {
    overview: vi.fn(), employees: vi.fn(), employee: vi.fn(), apps: vi.fn(), idle: vi.fn(), trends: vi.fn(),
    departments: vi.fn(), categories: vi.fn(), setCategory: vi.fn(), setPolicy: vi.fn(), exportCsv: vi.fn(),
  },
}))
vi.mock('@/hooks/useDepartments', () => ({ useDepartments: () => ({ departments: [], loading: false, error: null, reload: () => {} }) }))

const svc = vi.mocked(analyticsService)
const filters = { params: { date_from: '2026-11-03', date_to: '2026-11-04' }, key: 'k', customIncomplete: false } as unknown as AnalyticsFilters
const apiError = (status: number, message: string) => Object.assign(new Error(message), {
  isAxiosError: true, response: { status, data: { error: { message } } },
})

function user(role: AuthUser['role']): AuthUser {
  return { id: 'u', organization_id: 'o', email: 'a@b.c', role, is_active: true, created_at: '', updated_at: '',
    organization: { id: 'o', name: 'Org', slug: 'org' }, employee_id: null, department_id: null }
}

beforeEach(() => {
  vi.resetAllMocks()
  svc.categories.mockResolvedValue({ classification_policy: '', categories: [], note: 'No application is labelled by Trackora.' })
  svc.trends.mockResolvedValue(fx.trends)
  svc.employee.mockResolvedValue(fx.employeeDetail)
  svc.employees.mockResolvedValue(fx.employeePage)
})

describe('DataState', () => {
  it('shows loading, error with retry, empty and content', async () => {
    const retry = vi.fn()
    const { rerender } = render(<DataState loading error={null} hasData={false}>content</DataState>)
    expect(screen.getByRole('status')).toHaveTextContent('Loading report')
    rerender(<DataState loading={false} error="Cannot reach the server" hasData={false} onRetry={retry}>content</DataState>)
    expect(screen.getByRole('alert')).toHaveTextContent('Cannot reach the server')
    await userEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(retry).toHaveBeenCalledOnce()
    rerender(<DataState loading={false} error={null} hasData empty emptyTitle="Nothing here">content</DataState>)
    expect(screen.getByText('Nothing here')).toBeInTheDocument()
    rerender(<DataState loading={false} error={null} hasData>content</DataState>)
    expect(screen.getByText('content')).toBeInTheDocument()
  })
})

describe('OverviewTab', () => {
  it('shows a loading state, then the real numbers, kept apart by measurement', async () => {
    svc.overview.mockResolvedValue(fx.overview)
    render(<OverviewTab filters={filters} />)
    expect(screen.getByRole('status')).toBeInTheDocument()
    expect(await screen.findByText('Total employees')).toBeInTheDocument()
    expect(screen.getByText('12')).toBeInTheDocument()
    expect(screen.getByText('10h 0m')).toBeInTheDocument()   // attendance
    expect(screen.getByText('5h 0m')).toBeInTheDocument()    // active
    expect(screen.getByText('Total working hours (attendance)')).toBeInTheDocument()
    expect(screen.getByText('Total active time')).toBeInTheDocument()
    expect(screen.getByText('Gap meaning')).toBeInTheDocument()
    expect(screen.queryByText(/demo/i)).not.toBeInTheDocument()
  })

  it('shows an error with a working retry', async () => {
    svc.overview.mockRejectedValueOnce(apiError(500, 'boom')).mockResolvedValueOnce(fx.overview)
    render(<OverviewTab filters={filters} />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/server ran into a problem/i)
    await userEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(await screen.findByText('Total employees')).toBeInTheDocument()
  })

  it('says so when there is no data instead of inventing numbers', async () => {
    svc.overview.mockResolvedValue(fx.emptyOverview)
    render(<OverviewTab filters={filters} />)
    expect(await screen.findByText(/nothing to chart yet|No attendance or activity was recorded/i)).toBeInTheDocument()
  })
})

describe('EmployeesTab', () => {
  it('lists employees, uses a dash for missing activity, and pages and sorts through the API', async () => {
    render(<EmployeesTab filters={filters} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Table' }))
    expect(await screen.findByText('Ann Lee')).toBeInTheDocument()
    expect(screen.getByText('code')).toBeInTheDocument()
    const newRow = screen.getByText('New Hire').closest('tr') as HTMLElement
    expect(newRow.textContent).toContain('—')
    await userEvent.click(screen.getByRole('button', { name: /next page/i }))
    await waitFor(() => expect(svc.employees).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, page_size: 10 })))
    await userEvent.click(screen.getByRole('button', { name: /idle/i }))
    await waitFor(() => expect(svc.employees).toHaveBeenLastCalledWith(expect.objectContaining({ sort_by: 'idle', sort_dir: 'desc', page: 1 })))
  })

  it('searches after typing and shows an empty state', async () => {
    svc.employees.mockResolvedValueOnce(fx.employeePage).mockResolvedValue({ ...fx.employeePage, items: [], total: 0 })
    render(<EmployeesTab filters={filters} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Table' }))
    await screen.findByText('Ann Lee')
    await userEvent.type(screen.getByLabelText('Search employees'), 'zzz')
    expect(await screen.findByText('No employees match')).toBeInTheDocument()
    expect(svc.employees).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'zzz' }))
  })

  it('shows the orbit view by default with the selected employee, their department and top applications', async () => {
    render(<EmployeesTab filters={filters} />)
    const group = await screen.findByRole('group', { name: 'Employee orbit view' })
    expect(within(group).getByRole('button', { name: /Ann Lee, Dev/ })).toHaveAttribute('aria-pressed', 'true')
    expect(within(group).getByText('Dev')).toBeInTheDocument()
    expect(await within(group).findByText('chrome')).toBeInTheDocument()
    expect(svc.employee).toHaveBeenCalledWith('e1', filters.params)
    await userEvent.click(screen.getByRole('button', { name: 'Next employee' }))
    expect(within(group).getByRole('button', { name: /New Hire/ })).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(svc.employee).toHaveBeenCalledWith('e2', filters.params))
  })

  it('opens the details pop-up from the orbit view and keeps paging through the API', async () => {
    render(<EmployeesTab filters={filters} />)
    await userEvent.click(await screen.findByRole('button', { name: 'View details' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /next page/i }))
    await waitFor(() => expect(svc.employees).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })))
  })

  it('shows a permission error from the server', async () => {
    svc.employees.mockRejectedValue(apiError(403, 'Managers can only view their own department'))
    render(<EmployeesTab filters={filters} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Managers can only view their own department')
  })
})

describe('ApplicationsTab', () => {
  it('shows usage, percentages and "Uncategorized" and gives managers a read-only policy', async () => {
    svc.apps.mockResolvedValue(fx.apps)
    svc.categories.mockResolvedValue({ classification_policy: 'Categories describe tools, not people.', categories: [], note: 'n' })
    render(<ApplicationsTab filters={filters} canEditCategories={false} />)
    const table = within(await screen.findByRole('table'))
    expect(table.getByText('chrome')).toBeInTheDocument()
    expect(table.getByText('60%')).toBeInTheDocument()
    expect(table.getByText('Uncategorized')).toBeInTheDocument()
    expect(await screen.findByText('Categories describe tools, not people.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /save policy/i })).not.toBeInTheDocument()
  })

  it('lets an administrator save a category', async () => {
    svc.apps.mockResolvedValue(fx.apps)
    svc.setCategory.mockResolvedValue({ classification_policy: '', categories: [{ app_name: 'chrome', category: 'Browsing' }], note: 'n' })
    render(<ApplicationsTab filters={filters} canEditCategories />)
    await screen.findByRole('table')
    await userEvent.type(await screen.findByLabelText('Application'), 'chrome')
    await userEvent.type(screen.getByLabelText('Category'), 'Browsing')
    await userEvent.click(screen.getByRole('button', { name: /save category/i }))
    await waitFor(() => expect(svc.setCategory).toHaveBeenCalledWith('chrome', 'Browsing'))
  })

  it('shows the empty state when nothing was recorded', async () => {
    svc.apps.mockResolvedValue({ ...fx.apps, apps: [], total_seconds: 0 })
    render(<ApplicationsTab filters={filters} canEditCategories={false} />)
    expect(await screen.findByText('No application usage recorded')).toBeInTheDocument()
  })
})

describe('ExportButton', () => {
  it('exports with the filters on screen and reports success or failure', async () => {
    svc.exportCsv.mockResolvedValueOnce('report.csv').mockRejectedValueOnce(apiError(403, 'No access'))
    render(<ExportButton kind="employees" query={{ date_from: '2026-11-03', department_id: 'd1' }} />)
    await userEvent.click(screen.getByRole('button', { name: /export csv/i }))
    expect(await screen.findByText('Saved report.csv')).toBeInTheDocument()
    expect(svc.exportCsv).toHaveBeenCalledWith('employees', expect.objectContaining({ date_from: '2026-11-03', department_id: 'd1' }))
    await userEvent.click(screen.getByRole('button', { name: /export csv/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('No access')
  })
})

describe('AnalyticsPage access', () => {
  const page = () => render(<MemoryRouter><AnalyticsPage /></MemoryRouter>)

  it('refuses employees without calling the API', () => {
    useAuthStore.setState({ user: user('EMPLOYEE') })
    page()
    expect(screen.getByText('Access restricted')).toBeInTheDocument()
    expect(svc.overview).not.toHaveBeenCalled()
  })

  it('hides the department filter from managers but not from administrators', async () => {
    svc.overview.mockResolvedValue(fx.overview)
    useAuthStore.setState({ user: user('MANAGER') })
    const { unmount } = page()
    await screen.findByText('Total employees')
    expect(screen.queryByLabelText('Department')).not.toBeInTheDocument()
    unmount()
    useAuthStore.setState({ user: user('ADMIN') })
    page()
    await screen.findByText('Total employees')
    expect(screen.getByLabelText('Department')).toBeInTheDocument()
  })
})

describe('presetRange', () => {
  const now = new Date(2026, 10, 15)
  it('sends no dates for today so the server uses the organization time zone', () => expect(presetRange('today', '', '', now)).toEqual({}))
  it('counts back from today for ranges', () => {
    expect(presetRange('7d', '', '', now)).toEqual({ date_from: '2026-11-09', date_to: '2026-11-15' })
    expect(presetRange('30d', '', '', now)).toEqual({ date_from: '2026-10-17', date_to: '2026-11-15' })
    expect(presetRange('month', '', '', now)).toEqual({ date_from: '2026-11-01', date_to: '2026-11-15' })
  })
  it('passes custom dates through', () => expect(presetRange('custom', '2026-01-01', '2026-01-31', now)).toEqual({ date_from: '2026-01-01', date_to: '2026-01-31' }))
})
