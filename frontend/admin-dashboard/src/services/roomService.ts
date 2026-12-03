import { apiClient } from '@/services/apiClient'
import type { Page } from '@/types/employee'
import type { ChatMessage, Contact, Room, RoomCreateInput, RoomTokenResponse, RoomUpdateInput } from '@/types/room'

/** Virtual-office rooms (Cosmos port). The organization is always taken from the sign-in. */
export const roomService = {
  list(params: { page: number; page_size: number }): Promise<Page<Room>> {
    return apiClient.get<Page<Room>>('/rooms/', { params }).then((r) => r.data)
  },
  create(input: RoomCreateInput): Promise<Room> {
    return apiClient.post<Room>('/rooms/', input).then((r) => r.data)
  },
  get(id: string): Promise<Room> {
    return apiClient.get<Room>(`/rooms/${id}`).then((r) => r.data)
  },
  update(id: string, input: RoomUpdateInput): Promise<Room> {
    return apiClient.patch<Room>(`/rooms/${id}`, input).then((r) => r.data)
  },
  remove(id: string): Promise<void> {
    return apiClient.delete(`/rooms/${id}`).then(() => undefined)
  },
  token(id: string): Promise<RoomTokenResponse> {
    return apiClient.post<RoomTokenResponse>(`/rooms/${id}/token`).then((r) => r.data)
  },
  end(id: string): Promise<void> {
    return apiClient.post(`/rooms/${id}/end`).then(() => undefined)
  },
  messages(id: string): Promise<ChatMessage[]> {
    return apiClient.get<ChatMessage[]>(`/rooms/${id}/messages`).then((r) => r.data)
  },
  sendMessage(id: string, text: string): Promise<ChatMessage> {
    return apiClient.post<ChatMessage>(`/rooms/${id}/messages`, { text }).then((r) => r.data)
  },
  moderate(id: string, identity: string, action: 'mute' | 'remove', trackSid?: string): Promise<{ action: string; ok: boolean }> {
    return apiClient.post(`/rooms/${id}/participants/${identity}/${action}`, trackSid ? { track_sid: trackSid } : {}).then((r) => r.data)
  },
  contacts(): Promise<Contact[]> {
    return apiClient.get<Contact[]>('/chat/contacts').then((r) => r.data)
  },
  directMessages(userId: string): Promise<ChatMessage[]> {
    return apiClient.get<ChatMessage[]>(`/chat/direct/${userId}`).then((r) => r.data)
  },
  sendDirect(userId: string, text: string): Promise<ChatMessage> {
    return apiClient.post<ChatMessage>(`/chat/direct/${userId}`, { text }).then((r) => r.data)
  },
}
