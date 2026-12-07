import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ActivityLogsPage from '@/pages/ActivityLogs/ActivityLogsPage'
import DashboardPage from '@/pages/Dashboard/DashboardPage'
import RecordingsPage from '@/pages/Recordings/RecordingsPage'
import ScreenshotsPage from '@/pages/Screenshots/ScreenshotsPage'
import { activityService } from '@/services/activityService'
import { analyticsService } from '@/services/analyticsService'
import * as fx from '@/test/fixtures'

vi.mock('@/services/analyticsService', () => ({ analyticsService: { overview: vi.fn(), trends: vi.fn(), apps: vi.fn(), departments: vi.fn() } }))
vi.mock('@/services/activityService', () => ({ activityService: { report: vi.fn(), websites: vi.fn() } }))

const analytics = vi.mocked(analyticsService)
const activity = vi.mocked(activityService)

const noWebsites = { date_from: '2026-11-03', date_to: '2026-11-04', total_seconds: 0, websites: [] }

beforeEach(() => {
  vi.resetAllMocks()
  activity.websites.mockResolvedValue(noWebsites)
})

describe('Dashboard', () => {
  it('shows the real overview numbers and no demo banner or sample data', async () => {
    analytics.overview.mockResolvedValue(fx.overview)
    analytics.trends.mockResolvedValue(fx.trends)
    analytics.apps.mockResolvedValue(fx.apps)
    analytics.departments.mockResolvedValue(fx.departments)
    render(<MemoryRouter><DashboardPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('Total employees')).toBeInTheDocument())
    expect(screen.getByText('12')).toBeInTheDocument()
    expect(screen.queryByText(/demo|sample/i)).not.toBeInTheDocument()
    expect(analytics.overview).toHaveBeenCalled()
  })

  it('shows an error with retry when the server cannot be reached', async () => {
    analytics.overview.mockRejectedValue(new Error('boom'))
    analytics.trends.mockRejectedValue(new Error('boom'))
    analytics.apps.mockRejectedValue(new Error('boom'))
    analytics.departments.mockRejectedValue(new Error('boom'))
    render(<MemoryRouter><DashboardPage /></MemoryRouter>)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument()
  })
})

describe('Activity logs', () => {
  const report = {
    date_from: '2026-11-03', date_to: '2026-11-04', timezone: 'UTC',
    rows: [{
      employee_id: 'e1', employee_code: 'ANN-1', employee_name: 'Ann Lee', department_name: 'Dev', date: '2026-11-03',
      total_usage_seconds: 7200, idle_seconds: 600, active_seconds: 6600, apps: [{ app_name: 'chrome', seconds: 3600 }],
    }],
  }

  it('shows time per website domain, from the server', async () => {
    activity.report.mockResolvedValue(report)
    activity.websites.mockResolvedValue({
      ...noWebsites, total_seconds: 5400,
      websites: [{ domain: 'github.com', total_seconds: 3600, employees: 2 }, { domain: 'mail.google.com', total_seconds: 1800, employees: 1 }],
    })
    render(<ActivityLogsPage />)
    expect(await screen.findByText('github.com')).toBeInTheDocument()
    expect(screen.getByText('mail.google.com')).toBeInTheDocument()
    expect(screen.getByText(/1h 0m · 2 employees/)).toBeInTheDocument()
    expect(screen.getByText(/30m · 1 employee$/)).toBeInTheDocument()
    expect(screen.getByText(/Only the domain is recorded/)).toBeInTheDocument()
  })

  it('says so when no website time was recorded', async () => {
    activity.report.mockResolvedValue(report)
    render(<ActivityLogsPage />)
    expect(await screen.findByText('No website time recorded for this period.')).toBeInTheDocument()
  })

  it('lists real rows from the activity report', async () => {
    activity.report.mockResolvedValue(report)
    render(<ActivityLogsPage />)
    expect(await screen.findByText('Ann Lee')).toBeInTheDocument()
    expect(screen.getByText(/chrome 1h 0m/)).toBeInTheDocument()
    expect(screen.queryByText(/demo|sample/i)).not.toBeInTheDocument()
  })

  it('shows an empty state when nothing was recorded and reloads for another period', async () => {
    activity.report.mockResolvedValue({ ...report, rows: [] })
    render(<ActivityLogsPage />)
    expect(await screen.findByText('No activity recorded')).toBeInTheDocument()
    await userEvent.selectOptions(screen.getByLabelText(/period/i), 'today')
    await waitFor(() => expect(activity.report).toHaveBeenCalledTimes(2))
  })
})

describe('Features Trackora does not have', () => {
  it('say so instead of showing sample employees', () => {
    for (const Page of [ScreenshotsPage, RecordingsPage]) {
      const { unmount } = render(<Page />)
      expect(screen.getByText(/not (available|collected)/i)).toBeInTheDocument()
      expect(screen.queryByText(/demo|sample|placeholder/i)).not.toBeInTheDocument()
      unmount()
    }
  })
})
