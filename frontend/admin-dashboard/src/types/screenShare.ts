export type ShareState = 'WORKING' | 'REQUEST_PENDING' | 'SHARING' | 'REQUEST_REJECTED' | 'OFFLINE' | 'SESSION_ENDED'
export type RequestStatus = 'PENDING' | 'APPROVED' | 'ACTIVE' | 'REJECTED' | 'ENDED' | 'EXPIRED' | 'CANCELLED'
/** CONSENT: the employee approves each request. DIRECT: an authorized viewer starts it; the employee is shown who and why. */
export type ShareMode = 'CONSENT' | 'DIRECT'
/** Whether direct viewing is available for the organization (decided by the server, never by the browser). */
export type DirectState = 'CONSENT_ONLY' | 'NOTICE_PERIOD' | 'DIRECT_ACTIVE' | 'DISABLED_ON_SERVER'

export interface MonitorRow {
  employee_id: string
  employee_code: string
  employee_name: string
  department: string | null
  attendance_status: string | null
  work_session_status: 'WORKING' | 'ON_BREAK' | 'ENDED' | 'NONE'
  online: boolean
  state: ShareState
  request_id: string | null
  request_status: RequestStatus | null
  end_reason: string | null
  can_request: boolean
  cannot_request_reason: string | null
  direct_can_start?: boolean
  direct_unavailable_reason?: string | null
  request_mode?: ShareMode | null
}

export interface MonitorList {
  configured: boolean
  online_count: number
  sharing_count: number
  items: MonitorRow[]
  direct_state?: DirectState
  direct_effective_at?: string | null
}

export interface ShareRequest {
  id: string
  employee_id: string
  status: RequestStatus
  requested_at: string
  expires_at: string
  responded_at: string | null
  started_at: string | null
  ended_at: string | null
  end_reason: string | null
  mode?: ShareMode
  reason?: string | null
}

/** Short-lived, view-only LiveKit token. The LiveKit API secret never reaches the browser. */
export interface ViewerToken {
  url: string
  token: string
  room: string
  expires_in: number
  request: ShareRequest
}

export interface SessionViewer {
  user_id: string | null
  name: string | null
  joined_at: string
}

/** One live view or request from the audit log (no screen content is ever stored). */
export interface ShareSession {
  id: string
  mode: ShareMode
  status: RequestStatus
  organization_id: string
  employee_id: string
  employee_name: string
  employee_code: string
  department: string | null
  requested_by_user_id: string
  requested_by_name: string | null
  requested_by_role: string | null
  reason: string | null
  authorization_reference: string | null
  policy_version: string | null
  requested_at: string
  started_at: string | null
  ended_at: string | null
  end_reason: string | null
  viewers: SessionViewer[]
}
