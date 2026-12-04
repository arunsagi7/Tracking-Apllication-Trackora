import { apiClient } from '@/services/apiClient'

export interface AppNotification {
  id: string
  sender_name: string
  title: string
  message: string
  event_type: string
  action_url: string
  is_read: boolean
  created_at: string
}

/** In-app notifications for the signed-in user (backend enforces per-user isolation). */
export const notificationService = {
  async list(unreadOnly = false): Promise<AppNotification[]> {
    const { data } = await apiClient.get<AppNotification[]>('/notifications/', {
      params: unreadOnly ? { unread_only: true } : {},
    })
    return data
  },
  async unreadCount(): Promise<number> {
    const { data } = await apiClient.get<{ unread_count: number }>('/notifications/unread-count')
    return data.unread_count
  },
  async markAllRead(): Promise<void> {
    await apiClient.post('/notifications/read-all')
  },
  async markRead(id: string): Promise<void> {
    await apiClient.post(`/notifications/${id}/read`)
  },
}
