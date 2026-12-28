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
  // How a recurring day can end without being completed. Set by the server, never picked by a person.
  | 'MISSED'
  | 'EXPIRED'
  | 'REJECTED'
/** The five HRMS review levels; the last three values are older Trakora reviews that still load. */
export type TaskQuality =
  | 'EXCELLENT'
  | 'GOOD'
  | 'SATISFACTORY'
  | 'BELOW_EXPECTATIONS'
  | 'UNSATISFACTORY'
  | 'NEEDS_IMPROVEMENT'
  | 'REWORK_NEEDED'
  | 'REJECTED'
export type TaskMode = 'normal' | 'recurring' | 'interteam'
export type WorkspaceScope = 'mine' | 'team' | 'department' | 'department_mine' | 'department_requests'
export type WorkspaceBucket =
  | 'all'
  | 'active'
  | 'submitted'
  | 'review'
  | 'completed'
  | 'backlog'
  | 'external'
  | 'approved_requests'
  | 'rejected_requests'

/** One person's share of a multi-assignee task (HRMS TaskAssignment). */
export interface TaskAssigneeInfo {
  assignment_id: string
  employee_id: string
  name: string
  employee_code: string
  allotted_time: number
  status: TaskStatus
  total_time_taken: number
  task_sheet_link: string
  employee_remarks: string
  submitted_date: string | null
  quality_of_task: TaskQuality | null
  rating: number | null
  reviewer_remarks?: string
  reviewed_date?: string | null
  rework_count?: number
}
export type PauseType = 'BREAK' | 'ANOTHER_REASON'
export type TaskProjectMode = 'NORMAL' | 'RECURRING'
export type TaskRequestStatus = 'PENDING' | 'ACCEPTED' | 'REJECTED'
export type TaskRequestAttachmentKind = 'REQUEST' | 'REWORK' | 'RESPONSE'

export interface TaskProject {
  id: string
  project_name: string
  department_id: string | null
  department_name: string | null
  mode: TaskProjectMode
  created_by_user_id: string | null
  created_at: string
  updated_at: string
}

export interface TaskRequestAttachment {
  id: string
  task_request_id: string
  round_id: string | null
  kind: TaskRequestAttachmentKind
  filename: string
  content_type: string
  size_bytes: number
  uploaded_by_user_id: string | null
  created_at: string
}

export interface TaskRequestRound {
  id: string
  task_request_id: string
  round_number: number
  rework_content: string
  response_content: string
  responded_at: string | null
  created_at: string
}

export interface TaskRequest {
  id: string
  task_id: string
  task_code: string
  sub_task_code?: string | null
  task_name: string
  created_by_user_id: string | null
  created_by_name: string
  created_by_department?: string
  recipient_department_id: string | null
  recipient_user_id: string | null
  recipient_employee_id: string | null
  recipient_name: string
  recipient_department?: string
  decision_status: TaskRequestStatus
  rejection_reason: string
  decided_by_user_id: string | null
  decided_at: string | null
  content: string
  attachment: string
  attachment_name: string
  attachment_size: number | null
  response_content: string
  response_attachment: string
  response_attachment_name: string
  response_attachment_size: number | null
  responded_at: string | null
  attachments: TaskRequestAttachment[]
  rounds: TaskRequestRound[]
  /** How many times the requester sent the response back (HRMS rework rounds). */
  rework_count?: number
  /** The current round (or the first request) still has no submitted response. */
  awaiting_response?: boolean
  created_at: string
  updated_at: string
}

/** Someone a task request can be sent to (HRMS request_recipients). */
export interface TaskRequestRecipient {
  kind: 'employee' | 'admin'
  id: string
  name: string
  department_id: string | null
  department_name: string
}

export interface Task {
  id: string
  task_code: string
  sub_task_code: string | null
  department_id: string | null
  /** Department name snapshot, mirrored from HRMS task rows. */
  department?: string
  department_name: string | null
  project_name: string
  task_name: string
  task_details: string
  created_by_user_id?: string | null
  created_by_name?: string | null
  assigned_to_employee_id: string | null
  assigned_to_admin_user_id?: string | null
  assignee_name: string
  assignee_code: string
  assigned_by_user_id: string | null
  assigned_by_name: string | null
  reporter_user_id?: string | null
  reporter_name?: string | null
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
  approved_by_name?: string | null
  rework_count: number
  cancel_reason: string
  department_request_status?: 'not_requested' | 'pending' | 'approved' | 'rejected'
  department_request_decided_by_user_id?: string | null
  department_request_recipient_employee_id?: string | null
  department_request_decided_at?: string | null
  task_creation_attachments?: { name?: string; url?: string; [key: string]: unknown }[]
  attachments?: TaskAttachment[]
  last_activity?: string | null
  recurring_source_id?: string | null
  generated_for_date?: string | null
  created_by_role?: string | null
  created_by_department_id?: string | null
  /** A cross-department request seen by its assignee (HRMS External Task tab). */
  is_external?: boolean
  department_request_recipient_name?: string | null
  /** Set when this row is one person's share of a multi-assignee task. */
  assignment_id?: string | null
  assignees?: TaskAssigneeInfo[]
  inter_team_workflow_id?: string | null
  inter_team_code?: string | null
  inter_team_sequence?: number | null
  inter_team_total_steps?: number | null
  inter_team_current_step?: number | null
  inter_team_status?: string | null
  inter_team_is_active?: boolean
  /** Set when the step belongs to an Adops Team Flow; its final task opens after every project is approved. */
  adops_code?: string | null
  adops_status?: string | null
  adops_project_order?: number | null
  is_adops_final?: boolean
  created_at: string
  updated_at: string
}

export interface TaskCreateInput {
  task_name: string
  assigned_to_employee_id?: string | null
  department_id?: string | null
  reporter_user_id?: string | null
  project_name?: string
  task_details?: string
  priority?: TaskPriority
  start_date?: string | null
  due_date?: string | null
  due_time?: string | null
  allotted_time?: number | null
  /** Two or more people with their own hours (admins and team leads, normal tasks only). */
  assignees?: { employee_id: string; allotted_time: number }[]
  workspace_scope?: WorkspaceScope
}

export interface InterTeamStepInput {
  task_name: string
  assigned_to_employee_id: string
  task_details?: string
  priority?: TaskPriority
  allotted_hours: number
  allotted_minutes: number
  start_date?: string | null
  due_date?: string | null
  due_time?: string | null
  reporter_user_id?: string | null
}

export interface InterTeamCreateInput {
  project_name: string
  department_id: string
  workspace_scope?: WorkspaceScope
  series: InterTeamStepInput[]
}

export interface InterTeamCreateResult {
  inter_team_workflow_id: string
  inter_team_code: string
  project_name: string
  total_steps: number
  steps: Task[]
}

/** HRMS Adops Team Flow: projects that run side by side, then one gated final task. */
export interface AdopsFlowCreateInput {
  department_id: string
  workspace_scope?: WorkspaceScope
  projects: { project_name: string; series: InterTeamStepInput[] }[]
  final_task: InterTeamStepInput
}

export interface AdopsFlowCreateResult {
  adops_flow_id: string
  adops_code: string
  status: string
  total_subtasks: number
  projects: InterTeamCreateResult[]
  final_task: Task
}

export interface RecurringTaskCreateInput extends TaskCreateInput {
  assigned_to_employee_id: string | null
  start_date: string
  end_date?: string | null
  weekdays: number[]
}

export interface RecurringTaskDefinition {
  id: string
  /** Shared by every day of the schedule, e.g. RTASK-4. */
  task_code?: string
  task_name: string
  project_name: string
  task_details: string
  assigned_to_employee_id: string | null
  assignee_name?: string | null
  department_id?: string | null
  reporter_user_id?: string | null
  priority: TaskPriority
  allotted_time: number | null
  start_date: string
  end_date: string | null
  weekdays: number[]
  excluded_dates: string[]
  is_active: boolean
  created_by_user_id?: string | null
  created_by_name?: string | null
  created_at: string
}

export type RecurringTaskUpdateInput = Partial<Omit<RecurringTaskDefinition, 'id' | 'is_active' | 'created_at' | 'created_by_user_id'>>

export interface RecurringToggleResult {
  action: 'included' | 'excluded'
  date: string
  definition: RecurringTaskDefinition
}

export interface TaskReporterOption {
  user_id: string
  name: string
  role: 'ADMIN' | 'SUPER_ADMIN' | 'MANAGER' | 'TEAM_LEAD' | 'EMPLOYEE' | 'CONSULTANT' | 'ACCOUNTANT'
  department_name: string | null
  team_lead_order: number | null
  /** Listed because an employee of the department reports to them (HRMS "Reporting To"). */
  is_reporting_to?: boolean
}

export type TaskUpdateInput = Partial<TaskCreateInput> & { status?: TaskStatus; assignment_id?: string | null }

export interface TaskSubmitInput {
  task_sheet_link?: string
  employee_remarks?: string
}

export interface TaskApproveInput {
  quality_of_task: TaskQuality
  rating?: number | null
  admin_remarks?: string
  /** Review one person's share of a multi-assignee task. */
  assignment_id?: string | null
}

export interface TaskReworkInput {
  admin_remarks?: string
  assignment_id?: string | null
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

export interface ActivePause {
  task_id: string
  task_code: string | null
  task_name: string | null
  pause_type: PauseType
  break_option: string
  break_duration_minutes: number | null
  reason: string
  start_time: string
}

export interface ActiveSession {
  active: boolean
  task_id: string | null
  task_code: string | null
  task_name: string | null
  session: TimerSession | null
  /** The task on a break or paused, when no timer is running. */
  active_pause?: ActivePause | null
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
  | 'APPROVED' | 'REJECTED' | 'REWORK_REQUESTED' | 'HOLD' | 'RELEASED_HOLD' | 'CANCELLED'
  | 'ATTACHMENT_ADDED' | 'ATTACHMENT_REMOVED'
  | 'CORRECTION_REQUESTED' | 'CORRECTION_DECIDED' | 'COMMENT'
  | 'REQUEST_SENT' | 'REQUEST_RESPONDED' | 'REQUEST_REWORK_REQUESTED'
  | 'REQUEST_ACCEPTED' | 'REQUEST_CLOSED'
  | 'DEPARTMENT_REQUEST_APPROVED' | 'DEPARTMENT_REQUEST_REJECTED'
  | 'DEPARTMENT_REQUEST_SENT'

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

export interface TaskAuditEntry extends TaskActivity {
  task_code: string
  sub_task_code: string | null
  task_name: string
  actor_role: 'SUPER_ADMIN' | 'ADMIN' | 'MANAGER' | 'TEAM_LEAD' | 'EMPLOYEE' | 'CONSULTANT' | 'ACCOUNTANT' | null
}

export interface TaskAuditPage {
  items: TaskAuditEntry[]
  total: number
  page: number
  page_size: number
  pages: number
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

export interface AdminReportTask {
  id: string
  task_code: string
  sub_task_code: string | null
  task_name: string
  assigned_to_name: string | null
  assigned_by_name: string | null
  priority: TaskPriority
  status: TaskStatus
  total_time_taken: number
  allotted_time: number | null
  assigned_date: string | null
  quality_of_task: TaskQuality | null
  rating: number | null
}

export interface TaskDashboardCounts {
  monthly_assigned_hours?: number
  monthly_working_hours?: number
  monthly_working_days?: number
  monthly_capacity_percentage?: number
  month_name?: string
  daily_work_hours?: number
  normal_tasks?: number
  recurring_tasks?: number
  interteam_tasks?: number
  in_progress?: number
  review_pending?: number
  awaiting_department_approval?: number
}

export interface AdminReport {
  summary: {
    total_tasks: number
    completed: number
    completion_rate: number
    overdue: number
    total_hours: number
    avg_rating: number | null
  } & TaskDashboardCounts
  by_status: ReportStatusCount[]
  by_employee: ReportEmployeeStat[]
  by_department: ReportDepartmentStat[]
  employees?: WeeklyAllocationEmployee[]
  tasks?: AdminReportTask[]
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

export interface WeeklyAllocationTask {
  id: string
  /** One person's share of a shared task: the same task can appear once per person. */
  assignment_id?: string | null
  task_code: string
  sub_task_code: string | null
  task_name: string
  allotted_time: number
  tracked_hours: number
  assignee_name: string
  priority: TaskPriority
  status: TaskStatus
}

export interface WeeklyAllocationEmployee {
  id: string
  name: string
  department: string | null
}

export interface WeeklyAllocationEmployeeDay {
  employee_id: string
  employee_name: string
  department: string
  date: string
  day_name: string
  full_day_name: string
  is_working_day: boolean
  assigned_hours: number
  target_hours: number
  task_count: number
  tasks: WeeklyAllocationTask[]
}

export interface WeeklyAllocationDay {
  date: string
  day_name: string
  full_day_name: string
  is_working_day: boolean
  target_hours: number
  team_target_hours: number
  assigned_hours: number
  average_assigned_hours: number
  available_hours: number
  overtime_hours: number
  task_count: number
  tasks: WeeklyAllocationTask[]
}

export interface WeeklyAllocationReport {
  actor_name: string
  selected_employee_id: string | null
  is_aggregate: boolean
  active_employee_count: number
  employees: WeeklyAllocationEmployee[]
  week_start: string
  week_end: string
  week_label: string
  total_week_assigned_hours: number
  average_week_assigned_hours: number
  total_week_capacity_hours: number
  week_capacity_percentage: number
  total_working_days: number
  days_meeting_target: number
  month_name: string
  month_assigned_hours: number
  month_capacity_hours: number
  month_capacity_percentage: number
  month_remaining_hours: number
  month_working_days: number
  daily_target_hours: number
  /** 0 = Monday … 6 = Sunday */
  working_day_indices: number[]
  days: WeeklyAllocationDay[]
  employee_days: WeeklyAllocationEmployeeDay[]
}

export interface MyReport {
  summary: {
    total_tasks: number
    completed: number
    completion_rate: number
    overdue: number
    total_hours: number
    avg_rating: number | null
  } & TaskDashboardCounts & {
    awaiting_requirement_requests?: number
    awaiting_internal_requests?: number
    awaiting_external_requests?: number
  }
  by_status: ReportStatusCount[]
  by_quality: ReportQualityCount[]
  tasks: MyReportTask[]
}

export interface MyReportTask {
  id: string
  assignment_id?: string | null
  task_code: string
  sub_task_code: string | null
  task_name: string
  priority: TaskPriority
  status: TaskStatus
  total_time_taken: number
  allotted_time: number | null
  assigned_date: string | null
  quality_of_task: TaskQuality | null
  rating: number | null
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

export interface WorkTimelineEvent {
  id: string
  type: 'work' | 'break' | 'another_reason'
  task_id: string
  task_code: string
  sub_task_code: string | null
  task_name: string
  start_time: string
  end_time: string
  duration_seconds: number
  duration_minutes: number
  label: string
  break_option: string
  break_duration_minutes: number | null
  reason: string
  is_active: boolean
}

export interface WorkTimelineDayData {
  date: string
  day_name: string
  actor_id: string
  actor_name: string
  department: string
  work_hours: number
  work_minutes: number
  break_hours: number
  break_minutes: number
  another_reason_hours: number
  another_reason_minutes: number
  untracked_hours: number
  untracked_minutes: number
  total_logged_hours: number
  work_target_met: boolean
  break_exceeded: boolean
  break_allowance_remaining_minutes: number
  events: WorkTimelineEvent[]
}

export interface WorkTimelineStandardBreak {
  name: string
  start: string
  end: string
  duration_minutes: number
}

export interface WorkTimelineOfficeSchedule {
  start_time: string
  end_time: string
  total_office_hours: number
  target_work_hours: number
  break_allowance_hours: number
  break_allowance_minutes: number
  working_days: number[]
  standard_breaks: WorkTimelineStandardBreak[]
}

export interface WorkTimelineReport {
  view_type: 'all_employees' | 'day' | 'week'
  date: string
  office_schedule: WorkTimelineOfficeSchedule
  employees_options: WeeklyAllocationEmployee[]
  employees: WorkTimelineDayData[]
  days: WorkTimelineDayData[]
  data: WorkTimelineDayData | null
  current_day: WorkTimelineDayData | null
}

// ---- Company work schedule ----
export interface WorkScheduleBreak {
  name: string
  start: string
  end: string
  duration_minutes: number
}

export interface WorkSchedule {
  daily_target_hours: number
  shift_start: string
  shift_end: string
  shift_hours: number
  /** 0 = Monday … 6 = Sunday */
  working_days: number[]
  breaks: WorkScheduleBreak[]
  break_allowance_minutes: number
  break_allowance_hours: number
  net_scheduled_minutes: number
}

export type WorkScheduleInput = Pick<WorkSchedule, 'daily_target_hours' | 'shift_start' | 'shift_end' | 'working_days'> & {
  breaks: Pick<WorkScheduleBreak, 'name' | 'start' | 'end'>[]
}

// ---- KPI (HRMS performance report) ----
export type TargetMetCode = 'fully_met' | 'partially_met' | 'below_average' | 'not_met'

export interface PerformanceEmployee {
  id: string
  name: string
  role: string | null
  department: string
  employee_code: string
}

export interface PerformanceMonth {
  month_num: number
  month_name: string
  full_month_name: string
  target_hours: number
  working_days: number
  assigned_hours: number
  completed_hours: number
  working_hours: number
  effective_hours: number
  avg_rating: number | null
  rework_count: number
  on_time_pct: number | null
  target_met_status: string
  target_met_code: TargetMetCode
  completed_tasks_count: number
  assigned_tasks_count: number
}

export interface PerformanceCurrentMonth {
  month_label: string
  as_of_date: string
  working_days_elapsed: number
  target_hours_to_date: number
  assigned_tasks_count: number
  completed_tasks_count: number
  incomplete_tasks_count: number
  assigned_hours: number
  completed_hours: number
  working_hours: number
  avg_rating: number | null
  rework_count: number
}

export interface PerformanceSummary {
  daily_target_hours: number
  working_day_indices: number[]
  shift_start: string
  shift_end: string
  target_hours_per_month: number
  total_closed_months: number
  total_target_hours: number
  total_assigned_hours: number
  total_completed_hours: number
  fully_met_count: number
  partially_met_count: number
  below_avg_count: number
  not_met_count: number
  met_target_months: number
  consistency_text: string
  consistency_percentage: number
  overall_avg_rating: number | null
  overall_on_time_pct: number | null
  total_reworks: number
}

export interface PerformancePieSlice { name: string; value: number; color: string }

export interface AnnualPerformance {
  evaluated_year: number
  evaluated_months_count: number
  evaluated_period_label: string
  presented_target_hours: number
  total_completed_hours: number
  capacity_percentage: number
  capacity_score: number
  overall_avg_rating: number | null
  quality_percentage: number
  quality_score: number
  final_score: number
  score_gap: number
  band_name: string
  band_code: string
  band_color: string
  assessment_summary: string
  total_reworks: number
  overall_on_time_pct: number | null
  score_pie_data: PerformancePieSlice[]
  target_met_pie_data: PerformancePieSlice[]
}

export interface PerformanceReport {
  year: number
  available_years: number[]
  is_admin: boolean
  target_employee: PerformanceEmployee
  employees: PerformanceEmployee[]
  closed_months: PerformanceMonth[]
  current_month: PerformanceCurrentMonth
  summary: PerformanceSummary
  annual_performance: AnnualPerformance
}

/** Task KPI (backend app/schemas/task_kpi.py). */
export interface KpiEmployee {
  id: string
  employee_code: string
  name: string
  department_id: string | null
  department: string | null
  role: string | null
}

export interface NormalKpiWeek {
  week_start: string
  week_end: string
  assigned_hours: number
  worked_hours: number
  assigned_tasks: number
  completed_tasks: number
  average_rating: number | null
  hours_percentage: number | null
  completion_percentage: number | null
  quality_percentage: number | null
  rated_tasks: number
  calculated_percentage: number | null
  manual_percentage: number | null
  percentage: number | null
  outcome: 'met' | 'missed' | 'in_progress' | 'upcoming' | 'no_data'
}

export interface NormalKpiMonth {
  month: string
  month_label: string
  average_percentage: number | null
  weeks: NormalKpiWeek[]
}

export interface NormalKpiRow {
  employee: KpiEmployee
  current_week: NormalKpiWeek | null
  year_summary: {
    assigned_hours: number
    worked_hours: number
    assigned_tasks: number
    completed_tasks: number
    average_rating: number | null
    hours_percentage: number | null
    completion_percentage: number | null
    quality_percentage: number | null
    kpi_percentage: number | null
    recommended_hike_percentage: number
  }
  months: NormalKpiMonth[]
}

export interface NormalKpiReport {
  data: NormalKpiRow[]
  year: number
  available_years: number[]
}

export interface RecurringKpiMonth {
  target_id: string
  month: string
  month_label: string
  monthly_target: number
  completed_count: number
  score_percentage: number
  incentive_percentage: number
  calculated_incentive_percentage: number
  incentive_is_manual: boolean
  is_active: boolean
  outcome: 'met' | 'missed' | 'in_progress' | 'upcoming' | 'paused'
}

/** One employee + project + metric, with a target for each month. */
export interface RecurringKpiTarget {
  id: string
  target_ids: string[]
  project_name: string
  metric_name: string
  employee: KpiEmployee
  target_count: number
  completed_count: number
  score_percentage: number
  is_active: boolean
  status: 'Active' | 'Paused' | 'Mixed'
  months: RecurringKpiMonth[]
}

export interface RecurringKpiTargetInput {
  project_name: string
  metric_name: string
  employee_id: string
  /** First day of the month, YYYY-MM-01. */
  target_month: string
  monthly_target: number
}
