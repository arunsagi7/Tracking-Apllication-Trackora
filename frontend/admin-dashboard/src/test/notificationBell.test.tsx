import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NotificationBell } from '@/components/common/NotificationBell'
import { notificationService, type AppNotification } from '@/services/notificationService'

vi.mock('@/services/notificationService', () => ({
  notificationService: { list: vi.fn(), unreadCount: vi.fn(), markRead: vi.fn(), markAllRead: vi.fn() },
}))
const svc = vi.mocked(notificationService)

const note = (id: string, title: string, url = '', is_read = false): AppNotification => ({
  id, title, sender_name: 'Asha K', message: `${title} details`, event_type: 'GENERAL', action_url: url, is_read,
  created_at: new Date().toISOString(),
})

beforeEach(() => {
  vi.resetAllMocks()
  svc.unreadCount.mockResolvedValue(3)
  svc.list.mockResolvedValue([
    note('n1', 'Leave request from Asha K', '/leave'),
    note('n2', 'Idle time request', '/corrections?tab=idle'),
    note('n3', 'Task assigned'),
    note('n4', 'Old one', '', true),
  ])
  svc.markRead.mockResolvedValue()
  svc.markAllRead.mockResolvedValue()
})

function renderBell() {
  return render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <NotificationBell />
      <Routes>
        <Route path="/dashboard" element={<p>Dashboard page</p>} />
        <Route path="/leave" element={<p>Leave page</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('NotificationBell', () => {
  it('shows the real unread count from the server', async () => {
    renderBell()
    expect(await screen.findByTestId('notification-count')).toHaveTextContent('3')
    expect(screen.getByRole('button', { name: 'Notifications, 3 unread' })).toBeInTheDocument()
  })

  it('opening one notification marks only that one read and follows its link', async () => {
    const user = userEvent.setup()
    renderBell()
    await screen.findByTestId('notification-count')
    await user.click(screen.getByRole('button', { name: /Notifications/ }))
    await user.click(await screen.findByText('Leave request from Asha K'))
    expect(svc.markRead).toHaveBeenCalledWith('n1')
    expect(svc.markAllRead).not.toHaveBeenCalled()
    expect(await screen.findByText('Leave page')).toBeInTheDocument()
    expect(screen.getByTestId('notification-count')).toHaveTextContent('2')
  })

  it('mark all read clears the badge', async () => {
    const user = userEvent.setup()
    renderBell()
    await screen.findByTestId('notification-count')
    await user.click(screen.getByRole('button', { name: /Notifications/ }))
    await user.click(await screen.findByRole('button', { name: /Mark all read/ }))
    expect(svc.markAllRead).toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByTestId('notification-count')).not.toBeInTheDocument())
  })

  it('shows 9+ for large counts and an empty state', async () => {
    const user = userEvent.setup()
    svc.unreadCount.mockResolvedValue(14)
    svc.list.mockResolvedValue([])
    renderBell()
    expect(await screen.findByTestId('notification-count')).toHaveTextContent('9+')
    await user.click(screen.getByRole('button', { name: /Notifications/ }))
    expect(await screen.findByText('No notifications yet.')).toBeInTheDocument()
  })
})
