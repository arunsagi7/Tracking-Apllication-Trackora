import { apiClient } from '@/services/apiClient'
import type { Page } from '@/types/employee'
import type {
  ChatMessage,
  Contact,
  GuestAccessRespondResponse,
  GuestAccessStatusResponse,
  GuestInviteCreateResponse,
  GuestInviteJoinResponse,
  GuestInviteValidateResponse,
  GuestRoomAccessRequest,
  Room,
  RoomCreateInput,
  RoomJoinRequest,
  RoomJoinStatusResponse,
  RoomKnockRequest,
  RoomLockState,
  RoomLocksSnapshot,
  RoomTokenResponse,
  RoomUpdateInput,
} from '@/types/room'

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
  locks(): Promise<RoomLocksSnapshot> {
    return apiClient.get<RoomLocksSnapshot>('/rooms/locks').then((r) => r.data)
  },
  toggleLock(room_name: string, is_locked: boolean): Promise<RoomLockState> {
    return apiClient.post<RoomLockState>('/rooms/locks/toggle', { room_name, is_locked }).then((r) => r.data)
  },
  knock(room_name: string): Promise<RoomKnockRequest> {
    return apiClient.post<RoomKnockRequest>('/rooms/knocks', { room_name }).then((r) => r.data)
  },
  respondKnock(knockId: string, action: 'approve' | 'decline'): Promise<RoomKnockRequest> {
    return apiClient.post<RoomKnockRequest>(`/rooms/knocks/${knockId}/respond`, { action }).then((r) => r.data)
  },
  createGuestInvite(room_id: string): Promise<GuestInviteCreateResponse> {
    return apiClient.post<GuestInviteCreateResponse>('/rooms/guest-invite', { room_id }).then((r) => r.data)
  },
  validateGuestInvite(token: string): Promise<GuestInviteValidateResponse> {
    return apiClient.get<GuestInviteValidateResponse>('/rooms/guest-invite/validate', { params: { token } }).then((r) => r.data)
  },
  joinGuestInvite(token: string, guest_name: string): Promise<GuestInviteJoinResponse> {
    return apiClient.post<GuestInviteJoinResponse>('/rooms/guest-invite/join', { token, guest_name }).then((r) => r.data)
  },
  guestAccessStatus(): Promise<GuestAccessStatusResponse> {
    return apiClient.get<GuestAccessStatusResponse>('/rooms/guest-access/status').then((r) => r.data)
  },
  requestGuestAccess(room_id: string, room_name: string): Promise<GuestRoomAccessRequest> {
    return apiClient.post<GuestRoomAccessRequest>('/rooms/guest-access/request', { room_id, room_name }).then((r) => r.data)
  },
  pendingGuestAccess(): Promise<GuestRoomAccessRequest[]> {
    return apiClient.get<GuestRoomAccessRequest[]>('/rooms/guest-access/pending').then((r) => r.data)
  },
  respondGuestAccess(requestId: string, action: 'approve_room' | 'approve_all' | 'reject'): Promise<GuestAccessRespondResponse> {
    return apiClient.post<GuestAccessRespondResponse>(`/rooms/guest-access/${requestId}/respond`, { action }).then((r) => r.data)
  },
  joinStatus(id: string): Promise<RoomJoinStatusResponse> {
    return apiClient.get<RoomJoinStatusResponse>(`/rooms/${id}/join-requests/status`).then((r) => r.data)
  },
  requestJoin(id: string): Promise<RoomJoinRequest> {
    return apiClient.post<RoomJoinRequest>(`/rooms/${id}/join-requests`).then((r) => r.data)
  },
  incomingJoinRequests(): Promise<RoomJoinRequest[]> {
    return apiClient.get<RoomJoinRequest[]>('/rooms/join-requests/incoming').then((r) => r.data)
  },
  respondJoinRequest(requestId: string, action: 'approve' | 'decline'): Promise<RoomJoinRequest> {
    return apiClient.post<RoomJoinRequest>(`/rooms/join-requests/${requestId}/respond`, { action }).then((r) => r.data)
  },
}
