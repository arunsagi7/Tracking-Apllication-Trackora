import { apiClient } from '@/services/apiClient'
import type {
  ActiveSession,
  AllocationPoint,
  Correction,
  CorrectionCreateInput,
  CorrectionDecisionInput,
  CorrectionStatus,
  AdminReport,
  MyReport,
  Task,
  TaskActivity,
  TaskComment,
  TaskApproveInput,
  TaskAttachment,
  TaskAttachmentInput,
  TaskCancelInput,
  TaskCreateInput,
  TaskPage,
  TaskPauseInput,
  TaskReworkInput,
  TaskStatus,
  TaskSubmitInput,
  TaskUpdateInput,
  TaskOverview,
  ProjectSummary,
  TaskBucket,
  TimelinePoint,
  TimerSession,
} from '@/types/task'

function clean<T extends object>(params: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== '' && v !== null),
  ) as Partial<T>
}

/** Tasks API. The employee and organization are always taken from the sign-in, never sent. */
export const taskService = {
  // admin / manager
  create(input: TaskCreateInput): Promise<Task> {
    return apiClient.post<Task>('/tasks/', clean(input)).then((r) => r.data)
  },
  update(id: string, input: TaskUpdateInput): Promise<Task> {
    return apiClient.patch<Task>(`/tasks/${id}`, clean(input)).then((r) => r.data)
  },
  listForReview(params: { page: number; page_size: number; status?: TaskStatus }): Promise<TaskPage> {
    return apiClient.get<TaskPage>('/tasks/', { params: clean(params) }).then((r) => r.data)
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
  listMine(params: { page: number; page_size: number; status?: TaskStatus }): Promise<TaskPage> {
    return apiClient.get<TaskPage>('/tasks/mine', { params: clean(params) }).then((r) => r.data)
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
    return apiClient.post<Task>(`/tasks/${id}/submit`, input).then((r) => r.data)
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
  reportAdmin(params?: { status?: string; employee_id?: string; date_from?: string; date_to?: string }): Promise<AdminReport> {
    return apiClient.get<AdminReport>('/tasks/reports', { params: params ?? {} }).then((r) => r.data)
  },
  reportMine(): Promise<MyReport> {
    return apiClient.get<MyReport>('/tasks/reports/mine').then((r) => r.data)
  },
  dailyTimeline(params?: { employee_id?: string; days?: number }): Promise<TimelinePoint[]> {
    return apiClient.get<TimelinePoint[]>('/tasks/reports/daily-timeline', { params: clean(params ?? {}) }).then((r) => r.data)
  },
  assignedHours(params?: { employee_id?: string; days?: number }): Promise<AllocationPoint[]> {
    return apiClient.get<AllocationPoint[]>('/tasks/reports/assigned-hours', { params: clean(params ?? {}) }).then((r) => r.data)
  },
  overview(): Promise<TaskOverview> {
    return apiClient.get<TaskOverview>('/tasks/overview').then((r) => r.data)
  },
  projectTasks(params: {
    department_id?: string
    project_name?: string
    bucket?: TaskBucket
    status?: TaskStatus
    page: number
    page_size: number
  }): Promise<TaskPage> {
    return apiClient.get<TaskPage>('/tasks/project-tasks', { params: clean(params) }).then((r) => r.data)
  },
  projectSummary(params: { department_id?: string; project_name?: string }): Promise<ProjectSummary> {
    return apiClient.get<ProjectSummary>('/tasks/project-summary', { params: clean(params) }).then((r) => r.data)
  },
  departmentTasks(params: { department_id?: string; bucket?: TaskBucket; page: number; page_size: number }): Promise<TaskPage> {
    return apiClient.get<TaskPage>('/tasks/department-tasks', { params: clean(params) }).then((r) => r.data)
  },

  // attachments
  listAttachments(id: string): Promise<TaskAttachment[]> {
    return apiClient.get<TaskAttachment[]>(`/tasks/${id}/attachments`).then((r) => r.data)
  },
  addAttachment(id: string, input: TaskAttachmentInput): Promise<TaskAttachment> {
    return apiClient.post<TaskAttachment>(`/tasks/${id}/attachments`, input).then((r) => r.data)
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
