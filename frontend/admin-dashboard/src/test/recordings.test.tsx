import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import RecordingsPage from '@/pages/Recordings/RecordingsPage'
import { recordingService } from '@/services/recordingService'
import { useAuthStore } from '@/stores/authStore'

vi.mock('@/services/recordingService', () => ({ recordingService: { settings: vi.fn(), sessions: vi.fn(), segments: vi.fn(), video: vi.fn(), remove: vi.fn() } }))
const api = vi.mocked(recordingService)
const on = { enabled: true, retention_days: 7, stored_bytes: 3 * 1024 ** 3, max_storage_gb: 100 }
const session = {
  work_session_id: 'w1', employee_id: 'e1', employee_name: 'Ann Lee', employee_code: 'ANN-1', segments: 2, size_bytes: 22_000_000,
  first_started_at: '2027-01-04T04:00:00Z', last_ended_at: '2027-01-04T04:10:00Z', recorded_seconds: 600,
}
const part = (id: string, minute: number) => ({
  id, started_at: `2027-01-04T04:0${minute}:00Z`, ended_at: `2027-01-04T04:0${minute + 4}:00Z`, duration_seconds: 240, size_bytes: 11_000_000,
})
const as = (role: string) => useAuthStore.setState({ user: { role } as never })

beforeEach(() => {
  vi.resetAllMocks()
  URL.revokeObjectURL = vi.fn()
  as('ADMIN')
  api.settings.mockResolvedValue(on)
  api.sessions.mockResolvedValue({ items: [session], total: 1, page: 1, page_size: 50, pages: 1 })
  api.segments.mockResolvedValue([part('r1', 0), part('r2', 5)])
  api.video.mockImplementation(async (id) => `blob:${id}`)
})

describe('Screen recordings', () => {
  it('says they are not collected while switched off, and asks for no list', async () => {
    api.settings.mockResolvedValue({ ...on, enabled: false })
    render(<RecordingsPage />)
    expect(await screen.findByText(/not collected/i)).toBeInTheDocument()
    expect(api.sessions).not.toHaveBeenCalled()
  })

  it('shows managers no recordings', async () => {
    as('MANAGER')
    render(<RecordingsPage />)
    expect(await screen.findByText(/administrators only/i)).toBeInTheDocument()
    expect(api.sessions).not.toHaveBeenCalled()
  })

  it('opens video only on request, plays the next part after the first, and releases each one', async () => {
    const user = userEvent.setup()
    render(<RecordingsPage />)
    expect(await screen.findByText('Ann Lee')).toBeInTheDocument()
    expect(screen.getByText('10 min')).toBeInTheDocument()
    expect(api.video).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: /play/i }))
    const first = await screen.findByLabelText(/recording from/i)
    expect(first).toHaveAttribute('src', 'blob:r1')
    expect(api.video).toHaveBeenCalledTimes(1)
    fireEvent.ended(first)
    await waitFor(() => expect(screen.getByLabelText(/recording from/i)).toHaveAttribute('src', 'blob:r2'))
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:r1')
  })

  it('asks before deleting a part and then goes on with the next', async () => {
    const user = userEvent.setup()
    api.remove.mockResolvedValue()
    render(<RecordingsPage />)
    await user.click(await screen.findByRole('button', { name: /play/i }))
    await user.click(await screen.findByRole('button', { name: /^delete this part$/i }))
    expect(api.remove).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: /permanently/i }))
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith('r1'))
    await waitFor(() => expect(screen.getByLabelText(/recording from/i)).toHaveAttribute('src', 'blob:r2'))
  })
})
