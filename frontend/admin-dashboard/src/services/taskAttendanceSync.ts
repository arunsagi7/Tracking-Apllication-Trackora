import { attendanceService } from '@/services/attendanceService'
import { taskService } from '@/services/taskService'
import type { TaskPauseInput } from '@/types/task'

/** Keep task timers and the server-authoritative attendance state in step. The desktop app
 * observes these attendance changes through its existing tracking-status poll. */
export async function pauseTaskForAttendanceBreak(taskId: string, input: TaskPauseInput) {
  const status = await attendanceService.myStatus()
  if (status.state !== 'WORKING' || !status.allowed_actions.break_start) {
    throw new Error('Clock in and end any current break before starting a task break.')
  }

  await attendanceService.act('break-start')
  try {
    return await taskService.pause(taskId, input)
  } catch (error) {
    try { await attendanceService.act('break-end') } catch { /* keep the original task error */ }
    throw error
  }
}

export async function resumeTaskWithAttendance(taskId: string) {
  const [status, activeTaskSession] = await Promise.all([
    attendanceService.myStatus(),
    taskService.activeSession(),
  ])
  const taskWasOnBreak = activeTaskSession.active_pause?.task_id === taskId
    && activeTaskSession.active_pause.pause_type === 'BREAK'
  const endedBreak = taskWasOnBreak && status.state === 'ON_BREAK' && status.allowed_actions.break_end
  if (endedBreak) await attendanceService.act('break-end')
  try {
    return await taskService.resume(taskId)
  } catch (error) {
    if (endedBreak) {
      try { await attendanceService.act('break-start') } catch { /* keep the original task error */ }
    }
    throw error
  }
}

export async function clockOutFromTask(taskId: string) {
  const status = await attendanceService.myStatus()
  if (status.state !== 'WORKING' && status.state !== 'ON_BREAK') {
    throw new Error('You must be clocked in to clock out from a task.')
  }

  const restoreBreak = status.state === 'ON_BREAK'
  if (restoreBreak && !status.allowed_actions.break_end) throw new Error('Your attendance break cannot be ended right now.')
  await taskService.pause(taskId, { pause_type: 'ANOTHER_REASON', reason: 'Clocked out' })
  let endedBreak = false
  try {
    if (restoreBreak) {
      await attendanceService.act('break-end')
      endedBreak = true
    }
    return await attendanceService.act('clock-out')
  } catch (error) {
    if (!restoreBreak || endedBreak) {
      try { await taskService.resume(taskId) } catch { /* keep the attendance error */ }
    }
    if (endedBreak) {
      try { await attendanceService.act('break-start') } catch { /* keep the attendance error */ }
    }
    throw error
  }
}
