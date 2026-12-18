import { taskService } from '@/services/taskService'
import { toUserMessage } from '@/utils/apiError'
import type { TaskProject } from '@/types/task'

/** HRMS: a project can be deleted only by the person who created it (SUPER_ADMIN keeps its higher access). */
export function canDeleteTaskProject(project: TaskProject, user: { id: string; role: string } | null | undefined): boolean {
  return Boolean(user && (project.created_by_user_id === user.id || user.role === 'SUPER_ADMIN'))
}

/**
 * Trello column handlers for one board's project catalog. The server still refuses a project whose tasks
 * already have recorded work; its message is shown to the user.
 */
export function trelloProjectDeletion(
  projects: TaskProject[] | undefined,
  user: { id: string; role: string } | null | undefined,
  onDeleted: () => void,
) {
  const byName = new Map((projects ?? []).map((project) => [project.project_name, project]))
  return {
    canDeleteProject: (name: string) => {
      const project = byName.get(name)
      return Boolean(project && canDeleteTaskProject(project, user))
    },
    onDeleteProject: async (name: string) => {
      const project = byName.get(name)
      if (!project) return
      try {
        await taskService.deleteProject(project.id)
      } catch (error) {
        throw new Error(toUserMessage(error), { cause: error })
      }
      onDeleted()
    },
  }
}
