import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import MyAppsPage from '@/pages/Employee/MyAppsPage'
import { meService } from '@/services/meService'

vi.mock('@/services/meService', () => ({ meService: { activitySummary: vi.fn(), sessions: vi.fn() } }))
const me = vi.mocked(meService)

const base = {
  date_from: '2026-12-07', date_to: '2026-12-07', timezone: 'Asia/Kolkata',
  total_active_seconds: 0, total_idle_seconds: 0, daily: [], apps: [],
}

beforeEach(() => vi.resetAllMocks())

describe('My applications (employee self-view)', () => {
  it('shows my own applications and website domains', async () => {
    me.activitySummary.mockResolvedValue({
      ...base,
      apps: [{ app_name: 'chrome', total_seconds: 5400 }, { app_name: 'excel', total_seconds: 1200 }],
      websites: [{ domain: 'github.com', total_seconds: 3600 }],
    })
    render(<MyAppsPage />)
    expect(await screen.findByText('github.com')).toBeInTheDocument()
    expect(screen.getByText('chrome')).toBeInTheDocument()
    expect(screen.getByText('excel')).toBeInTheDocument()
    expect(screen.queryByText(/being built/i)).not.toBeInTheDocument()
  })

  it('works with an older server that sends no websites', async () => {
    me.activitySummary.mockResolvedValue({ ...base, apps: [{ app_name: 'code', total_seconds: 60 }] })
    render(<MyAppsPage />)
    expect(await screen.findByText('code')).toBeInTheDocument()
    expect(screen.getByText('No website time recorded for this period.')).toBeInTheDocument()
  })
})
