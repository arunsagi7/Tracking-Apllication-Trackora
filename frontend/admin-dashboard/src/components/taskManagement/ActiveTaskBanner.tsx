import { useEffect, useState } from 'react'
import { ArrowRight, Coffee, PauseCircle, PlayCircle, Rocket } from 'lucide-react'
import { Link } from 'react-router-dom'
import { taskService } from '@/services/taskService'
import { resumeTaskWithAttendance } from '@/services/taskAttendanceSync'
import { toUserMessage } from '@/utils/apiError'
import type { ActiveSession } from '@/types/task'

const pad = (value: number) => String(value).padStart(2, '0')
const secondsSince = (iso: string, nowMs: number) => Math.max(0, Math.floor((nowMs - new Date(iso).getTime()) / 1000))

const formatElapsed = (seconds: number) =>
  [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60].map(pad).join(':')

function formatBreak(remaining: number): string {
  const seconds = Math.abs(remaining)
  return `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)} ${remaining < 0 ? '(Exceeded)' : 'remaining'}`
}

/** The current time, ticking every second while `active`. */
function useNow(active: boolean): number {
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [active])
  return nowMs
}

/** HRMS "WORKING 01:23:45": time since the current check-in. */
export function WorkingBadge({ since }: { since: string }) {
  const elapsed = formatElapsed(secondsSince(since, useNow(true)))
  return (
    <div className="flex justify-end">
      <div className="flex items-center gap-3 rounded-xl border border-[#a7f3d0] bg-[#ecfdf5] px-3 py-[7px] text-[#047857]">
        <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#10b981] shadow-[0_0_0_4px_#a7f3d0]" />
        <span className="flex flex-col leading-tight">
          <span className="text-[11px] font-bold">WORKING</span>
          <span className="text-[13px] font-bold tabular-nums">{elapsed}</span>
        </span>
      </div>
    </div>
  )
}

const card = 'flex flex-wrap items-center gap-3 rounded-[14px] border border-[#EAECEF] px-[18px] py-4 shadow-[0_2px_10px_rgba(209,78,154,0.04)]'

/** What the person is doing now: the running task, their break or pause, or nothing. */
export function ActiveTaskBanner({ session, taskLink, showIdle, onChanged }: {
  session: ActiveSession | null
  taskLink: string
  /** Say so when nothing is running (not for admins). */
  showIdle: boolean
  onChanged: () => void
}) {
  const [resuming, setResuming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const running = session?.active ? session : null
  const pause = running ? null : session?.active_pause ?? null
  const nowMs = useNow(Boolean(running || pause))

  if (running) {
    return (
      <div className={`${card} justify-between border-l-[3px] border-l-[#0284C7] bg-white`}>
        <div className="flex items-center gap-3">
          <PlayCircle size={22} className="text-[#0284C7]" aria-hidden />
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wide text-[#0284C7]">Currently working on</p>
            <p className="text-sm font-bold text-[#1F2937]">
              {running.task_name}<span className="ml-2 text-xs text-[#6B7280]">{running.task_code}</span>
            </p>
          </div>
        </div>
        <div className="flex items-center gap-4">
          {running.session && (
            <span className="text-xl font-bold tabular-nums text-[#0284C7]">{formatElapsed(secondsSince(running.session.start_time, nowMs))}</span>
          )}
          <Link to={`${taskLink}?task=${running.task_id}`} className="rounded-lg border border-[#EAECEF] bg-white px-3 py-1.5 text-xs font-semibold text-[#1F2937] hover:border-[#D14E9A] hover:text-[#D14E9A]">Go to task</Link>
        </div>
      </div>
    )
  }

  if (pause) {
    const onBreak = pause.pause_type === 'BREAK'
    const allowed = pause.break_duration_minutes
    const passed = secondsSince(pause.start_time, nowMs)
    const exceeded = allowed !== null && passed > allowed * 60
    const Icon = onBreak ? Coffee : PauseCircle
    const resume = async () => {
      setResuming(true)
      setError(null)
      try {
        await resumeTaskWithAttendance(pause.task_id)
        onChanged()
      } catch (err) {
        setError(toUserMessage(err))
      } finally {
        setResuming(false)
      }
    }
    return (
      <div className={`${card} justify-between border-l-[3px] border-l-[#d97706] bg-[#fffbeb]`}>
        <div className="flex items-center gap-3">
          <Icon size={22} className="text-[#d97706]" aria-hidden />
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wide text-[#d97706]">
              {onBreak ? `Currently on break${allowed ? ` (${allowed} mins)` : ''}` : 'Currently paused'}
            </p>
            <p className="text-sm font-bold text-[#1F2937]">
              {pause.task_name}{pause.reason && <span className="ml-1 text-xs font-medium text-[#8c8c8c]">— {pause.reason}</span>}
            </p>
            {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
          </div>
        </div>
        <div className="flex items-center gap-4">
          <span className={`text-xl font-bold tabular-nums ${exceeded ? 'text-[#cf1322]' : 'text-[#d97706]'}`}>
            {allowed ? formatBreak(allowed * 60 - passed) : formatElapsed(passed)}
          </span>
          <button type="button" disabled={resuming} onClick={() => void resume()} className="rounded-lg bg-[#D14E9A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#b93f86] disabled:opacity-50">
            {resuming ? 'Resuming…' : 'Resume Task'}
          </button>
        </div>
      </div>
    )
  }

  if (!showIdle) return null
  return (
    <div className={`${card} bg-white text-sm text-[#6B7280]`}>
      <Rocket size={17} aria-hidden /><span>No task in progress right now.</span>
      <Link to={taskLink} className="ml-auto inline-flex items-center gap-1 font-semibold text-[#D14E9A]">View your tasks <ArrowRight size={15} aria-hidden /></Link>
    </div>
  )
}
