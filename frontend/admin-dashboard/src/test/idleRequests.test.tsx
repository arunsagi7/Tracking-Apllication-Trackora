import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import CorrectionsPage from '@/pages/Corrections/CorrectionsPage'
import { activityService } from '@/services/activityService'
import { taskService } from '@/services/taskService'
import { composeIdleReason } from '@/utils/idleReasons'
import type { IdleRequest } from '@/types/activity'

vi.mock('@/services/activityService', () => ({ activityService: { idleRequests: vi.fn(), decideIdleRequest: vi.fn() } }))
vi.mock('@/services/taskService', () => ({ taskService: { listCorrections: vi.fn(), decideCorrection: vi.fn() } }))

const activity = vi.mocked(activityService)
const tasks = vi.mocked(taskService)

const pending: IdleRequest = {
  id: 'r1', employee_id: 'e1', employee_code: 'E1', employee_name: 'Asha K', department_name: 'Dev', client_event_id: 'idle-1',
  idle_started_at: '2026-12-08T10:00:00Z', idle_ended_at: '2026-12-08T10:20:00Z', idle_seconds: 1200,
  reason: 'Meeting: sprint planning', status: 'PENDING', requested_at: '2026-12-08T10:21:00Z',
  decided_by_name: null, decided_at: null, admin_note: '',
}

beforeEach(() => {
  vi.resetAllMocks()
  tasks.listCorrections.mockResolvedValue([])
  activity.idleRequests.mockResolvedValue([pending])
  activity.decideIdleRequest.mockResolvedValue({ ...pending, status: 'APPROVED' })
})

describe('Idle time approvals (admin)', () => {
  it('opens on the Idle time tab from a notification link and approves with a note', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter initialEntries={['/corrections?tab=idle']}><CorrectionsPage /></MemoryRouter>)
    expect(screen.getByRole('tab', { name: 'Idle time' })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByText('Meeting: sprint planning')).toBeInTheDocument()
    expect(screen.getByText('20m')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Note for Asha K'), 'Confirmed in calendar')
    await user.click(screen.getByRole('button', { name: 'Approve Asha K' }))
    await waitFor(() => expect(activity.decideIdleRequest).toHaveBeenCalledWith('r1', 'APPROVE', 'Confirmed in calendar'))
    expect(activity.idleRequests).toHaveBeenCalledTimes(2) // reloaded
  })

  it('rejects, and shows decided requests with their status', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter initialEntries={['/corrections?tab=idle']}><CorrectionsPage /></MemoryRouter>)
    await user.click(await screen.findByRole('button', { name: 'Reject Asha K' }))
    await waitFor(() => expect(activity.decideIdleRequest).toHaveBeenCalledWith('r1', 'REJECT', undefined))
    activity.idleRequests.mockResolvedValue([{ ...pending, status: 'REJECTED', admin_note: 'No meeting', decided_by_name: 'admin@x', decided_at: '2026-12-08T12:00:00Z' }])
    await user.click(screen.getByRole('button', { name: 'Rejected' }))
    const row = (await screen.findByText('No meeting')).closest('tr')!
    expect(within(row).getByText('Rejected · stays idle')).toBeInTheDocument()
    expect(activity.idleRequests).toHaveBeenLastCalledWith('REJECTED')
  })

  it('keeps task corrections on the first tab', async () => {
    render(<MemoryRouter><CorrectionsPage /></MemoryRouter>)
    expect(screen.getByRole('tab', { name: 'Task time' })).toHaveAttribute('aria-selected', 'true')
    await waitFor(() => expect(tasks.listCorrections).toHaveBeenCalledWith('PENDING'))
    expect(activity.idleRequests).not.toHaveBeenCalled()
  })
})

describe('idle reason', () => {
  it('needs a reason', () => {
    expect(composeIdleReason('Meeting', '')).toBe('Meeting')
    expect(composeIdleReason('Phone call', 'with client')).toBe('Phone call: with client')
    expect(composeIdleReason('Other', '')).toBeNull()
    expect(composeIdleReason('Other', 'x'.repeat(900))).toHaveLength(500)
  })
})
