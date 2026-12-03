/** Shapes for the Tasks API (backend app/schemas/task.py). */

export type TaskPriority = 'LOW' | 'MEDIUM' | 'HIGH'
export type TaskStatus =
  | 'NOT_STARTED'
  | 'IN_PROGRESS'
  | 'PAUSED'
  | 'SUBMITTED'
  | 'REWORK_NEEDED'
  | 'RESUBMITTED'
  | 'COMPLETED'
  | 'ON_HOLD'
  | 'CANCELLED'
export type TaskQuality = 'EXCELLENT' | 'GOOD' | 'NEEDS_IMPROVEMENT' | 'REWORK_NEEDED' | 'REJECTED'
export type PauseType = 'BREAK' | 'ANOTHER_REASON'

export interface Task {
  id: string
  task_code: string
  sub_task_code: string | null
  department_id: string | null
  department_name: string | null
  project_name: string
  task_name: string
  task_details: string
  assigned_to_employee_id: string
  assignee_name: string
  assignee_code: string
  assigned_by_user_id: string | null
  assigned_by_name: string | null
  priority: TaskPriority
  start_date: string | null
  assigned_date: string | null
  due_date: string | null
  due_time: string | null
  allotted_time: number | null
  status: TaskStatus
  status_before_hold: TaskStatus | null
  total_time_taken: number
  remaining_or_over_time: number
  task_sheet_link: string
  employee_remarks: string
  submitted_date: string | null
  quality_of_task: TaskQuality | null
  rating: number | null
  admin_remarks: string
  reviewed_date: string | null
  reviewed_by_user_id: string | null
  rework_count: number
  cancel_reason: string
  created_at: string
  updated_at: string
}

export interface TaskCreateInput {
  task_name: string
  assigned_to_employee_id: string
  project_name?: string
  task_details?: string
  priority?: TaskPriority
  start_date?: string | null
  due_date?: string | null
  due_time?: string | null
  allotted_time?: number | null
}

export type TaskUpdateInput = Partial<TaskCreateInput>

export interface TaskSubmitInput {
  task_sheet_link?: string
  employee_remarks?: string
}

export interface TaskApproveInput {
  quality_of_task: TaskQuality
  rating?: number | null
  admin_remarks?: string
}

export interface TaskReworkInput {
  admin_remarks?: string
}

export interface TaskCancelInput {
  cancel_reason?: string
}

export interface TaskPauseInput {
  pause_type?: PauseType
  break_option?: string
  break_duration_minutes?: number | null
  reason?: string
}

export interface TimerSession {
  id: string
  task_id: string
  employee_id: string
  start_time: string
  end_time: string | null
  duration_seconds: number | null
  is_rework_session: boolean
}

export interface ActiveSession {
  active: boolean
  task_id: string | null
  task_code: string | null
  task_name: string | null
  session: TimerSession | null
}

export interface TaskAttachment {
  id: string
  task_id: string
  filename: string
  content_type: string
  size_bytes: number
  uploaded_by_user_id: string | null
  uploaded_by_name: string | null
  is_creation_attachment: boolean
  created_at: string
}

export interface TaskAttachmentInput {
  filename: string
  content_base64: string
  content_type?: string
  is_creation_attachment?: boolean
}

export interface TaskPage {
  items: Task[]
  total: number
  page: number
  page_size: number
  pages: number
}

export type TaskActivityAction =
  | 'CREATED' | 'ASSIGNED' | 'EDITED' | 'STARTED' | 'PAUSED' | 'RESUMED' | 'SUBMITTED'
  | 'APPROVED' | 'REWORK_REQUESTED' | 'HOLD' | 'RELEASED_HOLD' | 'CANCELLED'
  | 'ATTACHMENT_ADDED' | 'ATTACHMENT_REMOVED'
  | 'CORRECTION_REQUESTED' | 'CORRECTION_DECIDED' | 'COMMENT'

export interface TaskActivity {
  id: string
  task_id: string
  actor_user_id: string | null
  actor_name: string | null
  action: TaskActivityAction
  from_status: TaskStatus | null
  to_status: TaskStatus | null
  note: string
  created_at: string
}

export type CorrectionStatus = 'PENDING' | 'APPROVED' | 'REJECTED'

export interface Correction {
  id: string
  session_id: string
  task_id: string
  task_code: string
  requested_by_employee_id: string
  requested_by_name: string
  requested_by_code: string
  reason: string
  original_end_time: string | null
  requested_end_time: string
  status: CorrectionStatus
  admin_notes: string
  decided_by_user_id: string | null
  decided_at: string | null
  created_at: string
}

export interface CorrectionCreateInput {
  session_id: string
  reason: string
  requested_end_time: string
}

export interface CorrectionDecisionInput {
  decision: 'APPROVE' | 'REJECT'
  admin_notes?: string
}

export interface TaskComment {
  id: string
  actor_user_id: string | null
  actor_name: string | null
  text: string
  created_at: string
}

export interface ReportStatusCount { status: TaskStatus; count: number }
export interface ReportQualityCount { quality: TaskQuality; count: number }
export interface ReportEmployeeStat { name: string; code: string; count: number; hours: number }
export interface ReportDepartmentStat { name: string; count: number; hours: number }

export interface AdminReport {
  summary: {
    total_tasks: number
    completed: number
    completion_rate: number
    overdue: number
    total_hours: number
    avg_rating: number | null
    monthly_assigned_hours?: number
    monthly_working_hours?: number
    monthly_working_days?: number
    monthly_capacity_percentage?: number
    month_name?: string
  }
  by_status: ReportStatusCount[]
  by_employee: ReportEmployeeStat[]
  by_department: ReportDepartmentStat[]
}

export interface TimelinePoint {
  date: string
  work_seconds: number
  break_seconds: number
}

export interface AllocationPoint {
  date: string
  assigned_hours: number
  capacity_hours: number
}

export interface MyReport {
  summary: {
    total_tasks: number
    completed: number
    completion_rate: number
    total_hours: number
    avg_rating: number | null
  }
  by_status: ReportStatusCount[]
  by_quality: ReportQualityCount[]
}

// ---- Task Management · Projects/Boards overview ----
export interface ProjectOverview {
  project_name: string
  task_count: number
  not_started: number
  in_progress: number
  in_review: number
  completed: number
  on_hold: number
  cancelled: number
  total_hours: number
  allotted_hours: number
}

export interface DepartmentOverview {
  department_id: string | null
  department_name: string
  project_count: number
  task_count: number
  not_started: number
  in_progress: number
  in_review: number
  completed: number
  on_hold: number
  cancelled: number
  total_hours: number
  allotted_hours: number
  projects: ProjectOverview[]
}

export interface TaskOverview {
  department_count: number
  project_count: number
  task_count: number
  departments: DepartmentOverview[]
}

// ---- Task Management · per-project Summary ----
export interface ProjectStatusCount { status: TaskStatus; count: number }
export interface ProjectPriorityCount { priority: TaskPriority; count: number }
export interface ProjectQualityCount { quality: TaskQuality; count: number }

export interface ProjectSummary {
  total: number
  backlog: number
  active: number
  in_review: number
  completed: number
  cancelled: number
  completion_percentage: number
  total_hours: number
  allotted_hours: number
  by_status: ProjectStatusCount[]
  by_priority: ProjectPriorityCount[]
  by_quality: ProjectQualityCount[]
}

export type TaskBucket = 'all' | 'backlog' | 'active' | 'review' | 'completed'
