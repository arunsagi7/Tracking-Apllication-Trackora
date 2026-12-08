import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import MyActivityPage from '@/pages/Employee/MyActivityPage'
import { activityService } from '@/services/activityService'
import { meService } from '@/services/meService'

vi.mock('@/services/activityService', () => ({ activityService: { timeline: vi.fn(), myIdleRequests: vi.fn(), requestIdleWork: vi.fn() } }))
vi.mock('@/services/meService', () => ({ meService: { activitySummary: vi.fn() } }))

const activity = vi.mocked(activityService)
const me = vi.mocked(meService)

beforeEach(() => {
  vi.resetAllMocks()
  me.activitySummary.mockResolvedValue({
    date_from: '2026-12-08', date_to: '2026-12-08', timezone: 'UTC',
    total_active_seconds: 5400, total_idle_seconds: 600, daily: [],
    apps: [
      { app_name: 'chrome', total_seconds: 3600, websites: [{ domain: 'linkedin.com', total_seconds: 3000 }, { domain: 'github.com', total_seconds: 600 }] },
      { app_name: 'Code', total_seconds: 1800, websites: [] },
    ],
    websites: [],
  })
  activity.myIdleRequests.mockResolvedValue([])
  activity.timeline.mockResolvedValue({
    employee_id: 'me', employee_name: 'Me', date: '2026-12-08', timezone: 'UTC',
    items: [
      { kind: 'APP', started_at: '2026-12-08T09:00:00Z', ended_at: '2026-12-08T09:50:00Z', duration_seconds: 3000, app_name: 'chrome', process_id: 1, domain: 'linkedin.com', state: null },
    ],
  })
})

describe('My Activity (employee)', () => {
  it('shows own active/idle time, apps with the websites inside each browser, and the timeline', async () => {
    render(<MyActivityPage />)
    expect(await screen.findByText('1h 30m')).toBeInTheDocument()
    const sites = screen.getByRole('list', { name: 'Websites in Google Chrome' })
    expect(within(sites).getByText('linkedin.com')).toBeInTheDocument()
    expect(within(sites).getByText('github.com')).toBeInTheDocument()
    expect(screen.getByText('Visual Studio Code')).toBeInTheDocument()
    const timeline = await screen.findByRole('list', { name: 'Activity timeline' })
    expect(within(timeline).getByText('linkedin.com')).toBeInTheDocument()
    expect(activity.timeline).toHaveBeenCalledWith({ day: expect.any(String) })
  })

  it('lets the employee say idle time was work, with a reason, and shows request statuses', async () => {
    const user = userEvent.setup()
    activity.timeline.mockResolvedValue({
      employee_id: 'me', employee_name: 'Me', date: '2026-12-08', timezone: 'UTC',
      items: [
        { kind: 'STATE', started_at: '2026-12-08T10:00:00Z', ended_at: '2026-12-08T10:20:00Z', duration_seconds: 1200, app_name: null, process_id: null, domain: null, state: 'IDLE', client_event_id: 'idle-1', idle_request_status: null },
        { kind: 'STATE', started_at: '2026-12-08T11:00:00Z', ended_at: '2026-12-08T11:10:00Z', duration_seconds: 600, app_name: null, process_id: null, domain: null, state: 'ACTIVE', client_event_id: 'idle-2', idle_request_status: 'APPROVED' },
      ],
    })
    activity.myIdleRequests.mockResolvedValue([{
      id: 'r2', employee_id: 'me', employee_code: 'E1', employee_name: 'Me', department_name: null, client_event_id: 'idle-2',
      idle_started_at: '2026-12-08T11:00:00Z', idle_ended_at: '2026-12-08T11:10:00Z', idle_seconds: 600,
      reason: 'Phone call', status: 'APPROVED', requested_at: '2026-12-08T11:11:00Z', decided_by_name: 'admin@x', decided_at: '2026-12-08T12:00:00Z', admin_note: 'ok',
    }])
    activity.requestIdleWork.mockResolvedValue({} as never)
    render(<MyActivityPage />)
    const timeline = await screen.findByRole('list', { name: 'Activity timeline' })
    expect(within(timeline).getByText('Approved · counted as work')).toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: 'My idle-time requests' })).getByText('Phone call')).toBeInTheDocument()

    await user.click(within(timeline).getByRole('button', { name: 'I was working' }))
    const dialog = screen.getByRole('dialog', { name: 'Were you working?' })
    await user.selectOptions(within(dialog).getByLabelText('What were you doing?'), 'Other')
    await user.click(within(dialog).getByRole('button', { name: 'Send for approval' }))
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Please describe')
    await user.type(within(dialog).getByLabelText(/Details/), 'Power cut, worked on paper')
    await user.click(within(dialog).getByRole('button', { name: 'Send for approval' }))
    await waitFor(() => expect(activity.requestIdleWork).toHaveBeenCalledWith('idle-1', 'Power cut, worked on paper'))
    expect(await screen.findByRole('status')).toHaveTextContent('Sent to your admin for approval')
  })
})
