import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import MyActivityPage from '@/pages/Employee/MyActivityPage'
import { activityService } from '@/services/activityService'
import { meService } from '@/services/meService'

vi.mock('@/services/activityService', () => ({ activityService: { timeline: vi.fn() } }))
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
})
