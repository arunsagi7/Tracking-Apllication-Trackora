export type RoomType = 'PERMANENT' | 'TEMPORARY'

export interface Room {
  id: string
  organization_id: string
  name: string
  type: RoomType
  capacity: number
  description: string
  created_by_user_id: string | null
  scheduled_at: string | null
  created_at: string
  updated_at: string
}

export interface RoomCreateInput {
  name: string
  type: RoomType
  capacity: number
  description?: string
  scheduled_at?: string | null
}

export interface RoomUpdateInput {
  name?: string
  type?: RoomType
  capacity?: number
  description?: string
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
}

export interface Contact {
  user_id: string
  name: string
  email: string
  role: string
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
