import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ScreenshotsPage from '@/pages/Screenshots/ScreenshotsPage'
import { screenshotService } from '@/services/screenshotService'
import { useAuthStore } from '@/stores/authStore'

vi.mock('@/services/screenshotService', () => ({ screenshotService: { settings: vi.fn(), list: vi.fn(), image: vi.fn(), remove: vi.fn() } }))
const api = vi.mocked(screenshotService)
const shot = { id: 's1', employee_id: 'e1', employee_name: 'Ann Lee', employee_code: 'ANN-1', captured_at: '2026-12-17T06:00:00Z', size_bytes: 1000 }
const as = (role: string) => useAuthStore.setState({ user: { role } as never })

beforeEach(() => {
  vi.resetAllMocks()
  URL.revokeObjectURL = vi.fn()
  as('ADMIN')
  api.settings.mockResolvedValue({ enabled: true, interval_minutes: 10, retention_days: 30 })
  api.list.mockResolvedValue({ items: [shot], total: 1, page: 1, page_size: 50, pages: 1 })
  api.image.mockResolvedValue('blob:one')
})

describe('Screenshots', () => {
  it('says they are not collected while switched off, and asks for no list', async () => {
    api.settings.mockResolvedValue({ enabled: false, interval_minutes: 10, retention_days: 30 })
    render(<ScreenshotsPage />)
    expect(await screen.findByText(/not collected/i)).toBeInTheDocument()
    expect(api.list).not.toHaveBeenCalled()
  })

  it('shows managers no screenshots', async () => {
    as('MANAGER')
    render(<ScreenshotsPage />)
    expect(await screen.findByText(/administrators only/i)).toBeInTheDocument()
    expect(api.list).not.toHaveBeenCalled()
  })

  it('downloads a picture only when an admin opens it, and releases it on close', async () => {
    const user = userEvent.setup()
    render(<ScreenshotsPage />)
    expect(await screen.findByText('Ann Lee')).toBeInTheDocument()
    expect(api.image).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: /open/i }))
    expect(await screen.findByRole('img', { name: /screen of ann lee/i })).toHaveAttribute('src', 'blob:one')
    await user.click(screen.getByRole('button', { name: /close/i }))
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:one')
  })

  it('asks before deleting', async () => {
    const user = userEvent.setup()
    api.remove.mockResolvedValue()
    render(<ScreenshotsPage />)
    await user.click(await screen.findByRole('button', { name: /open/i }))
    await user.click(screen.getByRole('button', { name: /^delete$/i }))
    expect(api.remove).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: /delete permanently/i }))
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith('s1'))
  })
})
