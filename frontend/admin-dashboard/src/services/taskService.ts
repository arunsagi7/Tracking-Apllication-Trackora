import { apiClient } from '@/services/apiClient'
import type {
  ActiveSession,
  AdopsFlowCreateInput,
  AdopsFlowCreateResult,
  AllocationPoint,
  Correction,
  CorrectionCreateInput,
  CorrectionDecisionInput,
  CorrectionStatus,
  AdminReport,
  NormalKpiReport,
  RecurringKpiTarget,
  RecurringKpiTargetInput,
  MyReport,
  Task,
  TaskActivity,
  TaskAuditPage,
  TaskActivityAction,
  TaskComment,
  TaskApproveInput,
  TaskAttachment,
  TaskAttachmentInput,
  TaskCancelInput,
  TaskCreateInput,
  TaskPage,
  TaskPauseInput,
  TaskPriority,
  TaskReworkInput,
  TaskStatus,
  TaskSubmitInput,
  TaskUpdateInput,
  TaskOverview,
  RecurringTaskCreateInput,
  RecurringTaskDefinition,
  RecurringTaskUpdateInput,
  RecurringToggleResult,
  InterTeamCreateInput,
  InterTeamCreateResult,
  TaskMode,
  WorkspaceBucket,
  WorkspaceScope,
  ProjectSummary,
  PerformanceReport,
  WorkSchedule,
  WorkScheduleInput,
  TaskBucket,
  TimelinePoint,
  TimerSession,
  WeeklyAllocationReport,
  WorkTimelineReport,
  TaskProject,
  TaskProjectMode,
  TaskReporterOption,
  TaskRequest,
  TaskRequestAttachment,
  TaskRequestAttachmentKind,
  TaskRequestRecipient,
} from '@/types/task'

function clean<T extends object>(params: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== '' && v !== null),
  ) as Partial<T>
}

function stripUndefined<T extends object>(payload: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(payload).filter(([, v]) => v !== undefined),
  ) as Partial<T>
}

/** Tasks API. The employee and organization are always taken from the sign-in, never sent. */
export const taskService = {
  // HRMS project catalog and task requests
  listProjects(params?: { department_id?: string; mode?: TaskProjectMode }): Promise<TaskProject[]> {
    return apiClient.get<TaskProject[]>('/tasks/projects', { params: clean(params ?? {}) }).then((r) => r.data)
  },
  /** Every department (HRMS shows them all to team leads and employees, who may not read the department admin list). */
  departmentOptions(): Promise<Array<{ id: string; name: string; employee_count: number }>> {
    return apiClient.get<Array<{ id: string; name: string; employee_count: number }>>('/tasks/department-options').then((r) => r.data)
  },
  reporterOptions(params?: { department_id?: string }): Promise<TaskReporterOption[]> {
    return apiClient.get<TaskReporterOption[]>('/tasks/reporter-options', { params: clean(params ?? {}) }).then((r) => r.data)
  },
  /** HRMS: only the project's creator may delete it, and only while no work is recorded on its tasks. */
  deleteProject(id: string): Promise<void> {
    return apiClient.delete(`/tasks/projects/${id}`).then(() => undefined)
  },
  /** One HRMS workspace list: a scope (my tasks, my team, a department board...), a tab bucket and a mode. */
  workspace(params: {
    scope?: WorkspaceScope
    bucket?: WorkspaceBucket
    mode?: TaskMode | 'all'
    department_id?: string
    project_name?: string
    outcome_status?: '' | 'approved' | 'rejected'
    request_status?: 'pending' | 'rejected'
  }): Promise<Task[]> {
    return apiClient.get<Task[]>('/tasks/workspace', { params: clean(params) }).then((r) => r.data)
  },
  /** Work waiting on my review: everything for admins/managers; direct reports and own workflows for a team lead. */
  reviewQueue(): Promise<Task[]> {
    return apiClient.get<Task[]>('/tasks/review-queue').then((r) => r.data)
  },
  /** Create an ordered inter-team workflow (ITASK) of 1-20 series. */
  createInterTeam(input: InterTeamCreateInput): Promise<InterTeamCreateResult> {
    return apiClient.post<InterTeamCreateResult>('/tasks/inter-team', input).then((r) => r.data)
  },
  /** Create an Adops Team Flow: every project and the final task are created together or not at all. */
  createAdopsFlow(input: AdopsFlowCreateInput): Promise<AdopsFlowCreateResult> {
    return apiClient.post<AdopsFlowCreateResult>('/tasks/inter-team/adops', input).then((r) => r.data)
  },
  createProject(input: { project_name: string; department_id?: string | null; mode?: TaskProjectMode }): Promise<TaskProject> {
    return apiClient.post<TaskProject>('/tasks/projects', clean(input)).then((r) => r.data)
  },
  listTaskRequests(taskId: string): Promise<TaskRequest[]> {
    return apiClient.get<TaskRequest[]>(`/tasks/${taskId}/requests`).then((r) => r.data)
  },
  createTaskRequest(taskId: string, input: {
    content: string
    recipient_department_id?: string
    recipient_user_id?: string
    recipient_employee_id?: string
  }): Promise<TaskRequest> {
    return apiClient.post<TaskRequest>(`/tasks/${taskId}/requests`, input).then((r) => r.data)
  },
  /** HRMS: My Request = sent by me, External Request = sent to me; bucket splits Pending from Completed. */
  taskRequestInbox(direction: 'sent' | 'received' = 'received', bucket?: 'pending' | 'completed'): Promise<TaskRequest[]> {
    return apiClient
      .get<TaskRequest[]>('/tasks/requests/inbox', { params: clean({ direction, bucket }) })
      .then((r) => r.data)
  },
  /** People a request can go to: a department's active employees, or the admins. */
  taskRequestRecipients(params: { department_id?: string; admins?: boolean }): Promise<TaskRequestRecipient[]> {
    return apiClient
      .get<TaskRequestRecipient[]>('/tasks/request-recipients', { params: clean(params) })
      .then((r) => r.data)
  },
  /** Requester only, once a response is submitted: accept it, send it back for rework, or close the request. */
  decideTaskRequest(
    id: string,
    decision: 'ACCEPT' | 'REWORK' | 'REJECT',
    text = '',
  ): Promise<TaskRequest> {
    return apiClient
      .post<TaskRequest>(`/tasks/requests/${id}/decision`, {
        decision,
        rejection_reason: decision === 'REJECT' ? text : '',
        rework_content: decision === 'REWORK' ? text : '',
      })
      .then((r) => r.data)
  },
  respondToTaskRequest(id: string, content: string): Promise<TaskRequest> {
    return apiClient.post<TaskRequest>(`/tasks/requests/${id}/respond`, { content }).then((r) => r.data)
  },
  addTaskRequestRound(id: string, rework_content: string): Promise<TaskRequest> {
    return apiClient.post<TaskRequest>(`/tasks/requests/${id}/rounds`, { rework_content }).then((r) => r.data)
  },
  addTaskRequestAttachment(id: string, input: {
    filename: string
    content_type?: string
    content_base64: string
    kind?: TaskRequestAttachmentKind
    round_id?: string
  }): Promise<TaskRequestAttachment> {
    return apiClient.post<TaskRequestAttachment>(`/tasks/requests/${id}/attachments`, clean(input)).then((r) => r.data)
  },
  async fetchTaskRequestAttachmentBlobUrl(requestId: string, attachmentId: string): Promise<string> {
    const { data } = await apiClient.get<Blob>(`/tasks/requests/${requestId}/attachments/${attachmentId}/download`, {
      responseType: 'blob',
    })
    return URL.createObjectURL(data)
  },
  async downloadTaskRequestAttachment(requestId: string, attachmentId: string, filename: string): Promise<void> {
    const { data } = await apiClient.get<Blob>(`/tasks/requests/${requestId}/attachments/${attachmentId}/download`, {
      responseType: 'blob',
    })
    const url = URL.createObjectURL(data)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  },

  // admin / manager
  create(input: TaskCreateInput): Promise<Task> {
    return apiClient.post<Task>('/tasks/', input).then((r) => r.data)
  },
  update(id: string, input: TaskUpdateInput): Promise<Task> {
    return apiClient.patch<Task>(`/tasks/${id}`, stripUndefined(input)).then((r) => r.data)
  },
  listForReview(params: { page: number; page_size: number; status?: TaskStatus; mode?: 'normal' | 'recurring'; unassigned?: boolean }): Promise<TaskPage> {
    return apiClient.get<TaskPage>('/tasks/', { params: clean(params) }).then((r) => r.data)
  },
  listTeamTasks(params: { page: number; page_size: number; status?: TaskStatus; mode?: 'normal' | 'recurring'; unassigned?: boolean }): Promise<TaskPage> {
    return apiClient.get<TaskPage>('/tasks/team', { params: clean(params) }).then((r) => r.data)
  },
  approve(id: string, input: TaskApproveInput): Promise<Task> {
    return apiClient.post<Task>(`/tasks/${id}/review/approve`, clean(input)).then((r) => r.data)
  },
  rework(id: string, input: TaskReworkInput): Promise<Task> {
    return apiClient.post<Task>(`/tasks/${id}/review/rework`, input).then((r) => r.data)
  },
  hold(id: string): Promise<Task> {
    return apiClient.post<Task>(`/tasks/${id}/hold`).then((r) => r.data)
  },
  releaseHold(id: string): Promise<Task> {
    return apiClient.post<Task>(`/tasks/${id}/release-hold`).then((r) => r.data)
  },
  /** Permanently deletes a task. The server refuses once time has been logged (cancel it instead). */
  remove(id: string): Promise<void> {
    return apiClient.delete(`/tasks/${id}`).then(() => undefined)
  },
  cancel(id: string, input: TaskCancelInput): Promise<Task> {
    return apiClient.post<Task>(`/tasks/${id}/cancel`, input).then((r) => r.data)
  },

  // employee
  listMine(params: { page: number; page_size: number; status?: TaskStatus; mode?: 'normal' | 'recurring' }): Promise<TaskPage> {
    return apiClient.get<TaskPage>('/tasks/mine', { params: clean(params) }).then((r) => r.data)
  },
  listDepartmentRequests(params: { page: number; page_size: number; status: 'pending' | 'approved' | 'rejected'; mode?: 'normal' | 'recurring' }): Promise<TaskPage> {
    return apiClient.get<TaskPage>('/tasks/department-requests', { params }).then((r) => r.data)
  },
  decideDepartmentRequest(id: string, decision: 'APPROVE' | 'REJECT', assigned_to_employee_id?: string | null): Promise<Task> {
    return apiClient.post<Task>(`/tasks/${id}/department-decision`, { decision, assigned_to_employee_id }).then((r) => r.data)
  },
  createRecurring(input: RecurringTaskCreateInput): Promise<RecurringTaskDefinition> {
    return apiClient.post<RecurringTaskDefinition>('/tasks/recurring', input).then((r) => r.data)
  },
  listRecurring(params?: { scope?: WorkspaceScope; department_id?: string; project_name?: string }): Promise<RecurringTaskDefinition[]> {
    return apiClient.get<RecurringTaskDefinition[]>('/tasks/recurring', { params: clean(params ?? {}) }).then((r) => r.data)
  },
  getRecurring(id: string): Promise<RecurringTaskDefinition> {
    return apiClient.get<RecurringTaskDefinition>(`/tasks/recurring/${id}`).then((r) => r.data)
  },
  /** Creator only. Future occurrences that have not started follow the new rule. */
  updateRecurring(id: string, input: RecurringTaskUpdateInput): Promise<RecurringTaskDefinition> {
    return apiClient.patch<RecurringTaskDefinition>(`/tasks/recurring/${id}`, stripUndefined(input)).then((r) => r.data)
  },
  /** Creator only. Skips one scheduled date, or brings a skipped date back. */
  toggleRecurringDate(id: string, day: string): Promise<RecurringToggleResult> {
    return apiClient.post<RecurringToggleResult>(`/tasks/recurring/${id}/toggle-date`, { day }).then((r) => r.data)
  },
  /** Every day of one schedule, newest first. */
  recurringHistory(id: string): Promise<Task[]> {
    return apiClient.get<Task[]>(`/tasks/recurring/${id}/history`).then((r) => r.data)
  },
  /** Closes one submitted recurring day. It is not sent back for rework. */
  rejectRecurring(taskId: string, admin_remarks: string): Promise<Task> {
    return apiClient.post<Task>(`/tasks/${taskId}/review/reject`, { admin_remarks }).then((r) => r.data)
  },
  normalKpi(params: { year: number; employee_id?: string }): Promise<NormalKpiReport> {
    return apiClient.get<NormalKpiReport>('/tasks/kpi/normal-weekly', { params: clean(params) }).then((r) => r.data)
  },
  saveWeeklyKpi(input: { employee_id: string; week_start: string; percentage: number }): Promise<void> {
    return apiClient.put('/tasks/kpi/normal-weekly/override', input).then(() => undefined)
  },
  resetWeeklyKpi(params: { employee_id: string; week_start: string }): Promise<void> {
    return apiClient.delete('/tasks/kpi/normal-weekly/override', { params }).then(() => undefined)
  },
  recurringKpiTargets(): Promise<RecurringKpiTarget[]> {
    return apiClient.get<RecurringKpiTarget[]>('/tasks/kpi/recurring-targets').then((r) => r.data)
  },
  createRecurringKpiTarget(input: RecurringKpiTargetInput): Promise<RecurringKpiTarget> {
    return apiClient.post<RecurringKpiTarget>('/tasks/kpi/recurring-targets', input).then((r) => r.data)
  },
  updateRecurringKpiTarget(id: string, input: { is_active: boolean } | { incentive_percentage: number } | { reset_incentive: true }): Promise<RecurringKpiTarget> {
    return apiClient.patch<RecurringKpiTarget>(`/tasks/kpi/recurring-targets/${id}`, input).then((r) => r.data)
  },
  stopRecurring(id: string): Promise<void> {
    return apiClient.post(`/tasks/recurring/${id}/stop`).then(() => undefined)
  },
  activeSession(): Promise<ActiveSession> {
    return apiClient.get<ActiveSession>('/tasks/active-session').then((r) => r.data)
  },
  start(id: string): Promise<Task> {
    return apiClient.post<Task>(`/tasks/${id}/start`).then((r) => r.data)
  },
  pause(id: string, input: TaskPauseInput): Promise<Task> {
    return apiClient.post<Task>(`/tasks/${id}/pause`, clean(input)).then((r) => r.data)
  },
  resume(id: string): Promise<Task> {
    return apiClient.post<Task>(`/tasks/${id}/resume`).then((r) => r.data)
  },
  submit(id: string, input: TaskSubmitInput): Promise<Task> {
    return apiClient.post<Task>(`/tasks/${id}/submit`, clean(input)).then((r) => r.data)
  },

  // shared
  get(id: string): Promise<Task> {
    return apiClient.get<Task>(`/tasks/${id}`).then((r) => r.data)
  },
  sessions(id: string): Promise<TimerSession[]> {
    return apiClient.get<TimerSession[]>(`/tasks/${id}/sessions`).then((r) => r.data)
  },
  activity(id: string): Promise<TaskActivity[]> {
    return apiClient.get<TaskActivity[]>(`/tasks/${id}/activity`).then((r) => r.data)
  },

  // time corrections
  requestCorrection(input: CorrectionCreateInput): Promise<Correction> {
    return apiClient.post<Correction>('/tasks/corrections', input).then((r) => r.data)
  },
  listCorrections(status?: CorrectionStatus): Promise<Correction[]> {
    return apiClient
      .get<Correction[]>('/tasks/corrections', { params: status ? { status } : {} })
      .then((r) => r.data)
  },
  decideCorrection(id: string, input: CorrectionDecisionInput): Promise<Correction> {
    return apiClient.post<Correction>(`/tasks/corrections/${id}/decision`, input).then((r) => r.data)
  },

  // comments
  listComments(id: string): Promise<TaskComment[]> {
    return apiClient.get<TaskComment[]>(`/tasks/${id}/comments`).then((r) => r.data)
  },
  addComment(id: string, text: string): Promise<TaskComment> {
    return apiClient.post<TaskComment>(`/tasks/${id}/comments`, { text }).then((r) => r.data)
  },

  // reports
  reportAdmin(params?: {
    status?: string
    priority?: string
    employee_id?: string
    date_from?: string
    date_to?: string
  }): Promise<AdminReport> {
    return apiClient.get<AdminReport>('/tasks/reports', { params: clean(params ?? {}) }).then((r) => r.data)
  },
  reportMine(): Promise<MyReport> {
    return apiClient.get<MyReport>('/tasks/reports/mine').then((r) => r.data)
  },
  auditHistory(params: {
    page: number
    page_size: number
    action?: TaskActivityAction
    search?: string
    date_from?: string
    date_to?: string
  }): Promise<TaskAuditPage> {
    return apiClient.get<TaskAuditPage>('/tasks/audit-history', { params: clean(params) }).then((r) => r.data)
  },
  auditHistoryAdmin(params: {
    page: number
    page_size: number
    action?: TaskActivityAction
    search?: string
    date_from?: string
    date_to?: string
    actor_user_id?: string
  }): Promise<TaskAuditPage> {
    return apiClient.get<TaskAuditPage>('/tasks/audit-history/admin', { params: clean(params) }).then((r) => r.data)
  },
  dailyTimeline(params?: { employee_id?: string; days?: number }): Promise<TimelinePoint[]> {
    return apiClient.get<TimelinePoint[]>('/tasks/reports/daily-timeline', { params: clean(params ?? {}) }).then((r) => r.data)
  },
  assignedHours(params?: { employee_id?: string; days?: number }): Promise<AllocationPoint[]> {
    return apiClient.get<AllocationPoint[]>('/tasks/reports/assigned-hours', { params: clean(params ?? {}) }).then((r) => r.data)
  },
  weeklyAllocation(params: { week_date: string; employee_id?: string }): Promise<WeeklyAllocationReport> {
    return apiClient.get<WeeklyAllocationReport>('/tasks/reports/weekly-allocation', { params: clean(params) }).then((r) => r.data)
  },
  workTimeline(params?: { date?: string; mode?: 'day' | 'week'; employee_id?: string; tz_offset?: number }): Promise<WorkTimelineReport> {
    return apiClient.get<WorkTimelineReport>('/tasks/reports/work-timeline', { params: clean(params ?? {}) }).then((r) => r.data)
  },
  /** The company work schedule behind capacity charts and KPI targets (admins only). */
  workSchedule(): Promise<WorkSchedule> {
    return apiClient.get<WorkSchedule>('/tasks/settings/work-schedule').then((r) => r.data)
  },
  saveWorkSchedule(input: WorkScheduleInput): Promise<WorkSchedule> {
    return apiClient.put<WorkSchedule>('/tasks/settings/work-schedule', input).then((r) => r.data)
  },
  performanceReport(params: { year?: number; employee_id?: string }): Promise<PerformanceReport> {
    return apiClient.get<PerformanceReport>('/tasks/reports/monthly-performance', { params: clean(params) }).then((r) => r.data)
  },
  overview(): Promise<TaskOverview> {
    return apiClient.get<TaskOverview>('/tasks/overview').then((r) => r.data)
  },
  projectTasks(params: {
    department_id?: string
    project_name?: string
    bucket?: TaskBucket
    status?: TaskStatus
    mode?: 'normal' | 'recurring'
    all_projects?: boolean
    unassigned_only?: boolean
    /** Recurring mode: only the newest matching day of each schedule. */
    latest_per_series?: boolean
    page: number
    page_size: number
  }): Promise<TaskPage> {
    return apiClient.get<TaskPage>('/tasks/project-tasks', { params: clean(params) }).then((r) => r.data)
  },
  projectSummary(params: { department_id?: string; project_name?: string; employee_id?: string; reporter_user_id?: string; priority?: TaskPriority; status?: TaskStatus; mode?: 'normal' | 'recurring'; all_projects?: boolean }): Promise<ProjectSummary> {
    return apiClient.get<ProjectSummary>('/tasks/project-summary', { params: clean(params) }).then((r) => r.data)
  },
  departmentTasks(params: { department_id?: string; bucket?: TaskBucket; mode?: 'normal' | 'recurring'; page: number; page_size: number }): Promise<TaskPage> {
    return apiClient.get<TaskPage>('/tasks/department-tasks', { params: clean(params) }).then((r) => r.data)
  },

  // attachments
  listAttachments(id: string): Promise<TaskAttachment[]> {
    return apiClient.get<TaskAttachment[]>(`/tasks/${id}/attachments`).then((r) => r.data)
  },
  addAttachment(id: string, input: TaskAttachmentInput): Promise<TaskAttachment> {
    return apiClient.post<TaskAttachment>(`/tasks/${id}/attachments`, input).then((r) => r.data)
  },
  async fetchAttachmentBlob(taskId: string, attachmentId: string): Promise<Blob> {
    const { data } = await apiClient.get<Blob>(`/tasks/${taskId}/attachments/${attachmentId}/download`, {
      responseType: 'blob',
    })
    return data
  },
  async downloadAttachment(taskId: string, attachmentId: string, filename: string): Promise<void> {
    const { data } = await apiClient.get<Blob>(`/tasks/${taskId}/attachments/${attachmentId}/download`, {
      responseType: 'blob',
    })
    const url = URL.createObjectURL(data)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  },
  deleteAttachment(taskId: string, attachmentId: string): Promise<void> {
    return apiClient.delete(`/tasks/${taskId}/attachments/${attachmentId}`).then(() => undefined)
  },
}
