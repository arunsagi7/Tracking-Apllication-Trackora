export type RoomType = 'PERMANENT' | 'TEMPORARY'

export interface RoomAllowedMemberInfo {
  user_id: string
  name: string
  email: string
  role: string
  department_name?: string | null
}

export interface Room {
  id: string
  organization_id: string
  name: string
  type: RoomType
  capacity: number
  description: string
  created_by_user_id: string | null
  created_by_name?: string | null
  scheduled_at: string | null
  is_restricted?: boolean
  allowed_members?: RoomAllowedMemberInfo[]
  can_join_directly?: boolean
  created_at: string
  updated_at: string
}

export interface RoomCreateInput {
  name: string
  type?: RoomType
  capacity?: number
  description?: string
  scheduled_at?: string | null
  is_restricted?: boolean
  allowed_user_ids?: string[]
}

export interface RoomUpdateInput {
  name?: string
  type?: RoomType
  capacity?: number
  description?: string
  scheduled_at?: string | null
  is_restricted?: boolean
  allowed_user_ids?: string[]
}

export interface RoomTokenResponse {
  token: string
  server_url: string
  room_name: string
  participant_identity: string
}

export interface ChatMessage {
  id: string
  room_id: string | null
  sender_user_id: string
  sender_name: string
  recipient_user_id: string | null
  text: string
  is_direct: boolean
  created_at: string
  read_at?: string | null
}

export interface Contact {
  user_id: string
  name: string
  email: string
  role: string
  department_name?: string | null
  unread_count?: number
  last_message_at?: string | null
}

export type PresenceStatus = 'ONLINE' | 'BUSY' | 'IN_ROOM' | 'OFFLINE'

export interface Presence {
  user_id: string
  user_name: string
  user_email: string
  user_role: string
  status: PresenceStatus
  current_desk: string
  x: number
  y: number
  is_camera_on: boolean
  is_muted: boolean
  desk_entered_at?: string | null
  updated_at: string
}

export interface PresenceUpdateInput {
  status?: PresenceStatus
  x?: number
  y?: number
  desk?: string
  is_camera_on?: boolean
  is_muted?: boolean
}

export interface RoomLockState {
  room_name: string
  is_locked: boolean
  locked_by_user_id: string | null
  locked_by_name: string | null
  locked_at: string | null
}

export type RoomKnockStatus = 'PENDING' | 'APPROVED' | 'DECLINED' | 'CANCELLED'

export interface RoomKnockRequest {
  id: string
  room_name: string
  requester_user_id: string
  requester_name: string
  status: RoomKnockStatus
  responded_by_user_id: string | null
  responded_at: string | null
  created_at: string
}

export interface RoomLocksSnapshot {
  locks: RoomLockState[]
  incoming_knocks: RoomKnockRequest[]
  my_knocks: RoomKnockRequest[]
}

export interface GuestInviteCreateResponse {
  token: string
  room_id: string
  room_name: string
  organization_name: string
}

export interface GuestInviteValidateResponse {
  valid: boolean
  organization_name: string
  room_id: string
  room_name: string
}

export interface GuestInviteJoinResponse {
  access_token: string
  refresh_token: string
  token_type: string
  expires_in: number
  refresh_expires_in: number
  room_id: string
  room_name: string
}

export interface GuestRoomAccessRequest {
  id: string
  guest_user_id: string
  guest_name: string
  requested_room: string
  requested_room_name: string
  status: 'pending' | 'approved_room' | 'approved_all' | 'rejected'
  responded_by_user_id: string | null
  responded_at: string | null
  created_at: string
}

export interface GuestAccessStatusResponse {
  role: string
  is_guest: boolean
  access_mode: 'specific_room' | 'all_offices'
  allowed_rooms: string[]
  latest_request: GuestRoomAccessRequest | null
}

export interface GuestAccessRespondResponse {
  status: string
  action: 'approve_room' | 'approve_all' | 'reject'
  guest_name: string
  requested_room: string
  requested_room_name: string
  access_mode: 'specific_room' | 'all_offices'
  allowed_rooms: string[]
}

export interface RoomJoinRequest {
  id: string
  room_id: string
  room_name: string
  requester_user_id: string
  requester_name: string
  requester_email: string
  requester_department?: string | null
  status: 'PENDING' | 'APPROVED' | 'DECLINED'
  responded_by_user_id: string | null
  responded_at: string | null
  created_at: string
}

export interface RoomJoinStatusResponse {
  room_id: string
  room_name: string
  is_restricted: boolean
  can_join: boolean
  created_by_name?: string | null
  request: RoomJoinRequest | null
}
