/** Shapes for the Leave / Permission API (backend app/schemas/leave_request.py). */

export type LeaveType = 'LEAVE' | 'PERMISSION'
export type LeaveStatus = 'PENDING' | 'APPROVED' | 'REJECTED'

/** A single leave / permission request (GET responses). */
export interface LeaveRequest {
  id: string
  employee_id: string
  employee_name: string
  employee_code: string
  request_type: LeaveType
  subject: string
  reason: string
  start_date: string | null
  end_date: string | null
  start_time: string | null
  end_time: string | null
  status: LeaveStatus
  decision_note: string
  decided_by_user_id: string | null
  decided_at: string | null
  created_at: string
}

/** Body for POST /leave-requests/ (the signed-in employee submits). */
export interface LeaveRequestInput {
  request_type: LeaveType
  subject: string
  reason?: string
  start_date?: string | null
  end_date?: string | null
  start_time?: string | null
  end_time?: string | null
}

/** Body for POST /leave-requests/{id}/decision. */
export interface LeaveDecisionInput {
  status: Extract<LeaveStatus, 'APPROVED' | 'REJECTED'>
  decision_note?: string
}

/** Paginated list envelope (backend app/schemas/common.py Page). */
export interface LeavePage {
  items: LeaveRequest[]
  total: number
  page: number
  page_size: number
  pages: number
}
