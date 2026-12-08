import { type ReactNode, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { cn } from '@/utils/cn'
import {
  formatHours, taskCodeLabel, TASK_PRIORITY_BADGE, TASK_PRIORITY_LABELS, TASK_STATUS_LABELS, TASK_STATUS_ORDER,
} from '@/utils/task'
import {
  addDays, daysBetween, daysLeft, isOverdue, isoDate, parseIsoDate, projectLabel, REVIEW_STATUSES,
  taskStartDay, todayIso,
} from '@/utils/taskWorkspace'
import type { Task, TaskPriority, TaskQuality, TaskStatus } from '@/types/task'

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('') || '?'
}

export function PriorityPill({ priority }: { priority: TaskPriority }) {
  return (
    <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', TASK_PRIORITY_BADGE[priority])}>
      {TASK_PRIORITY_LABELS[priority]}
    </span>
  )
}

export function DueCell({ task }: { task: Task }) {
  if (!task.due_date) return <span className="text-ink-faint">—</span>
  const left = daysLeft(task)
  const label = task.due_time ? `${task.due_date} ${task.due_time.slice(0, 5)}` : task.due_date
  return (
    <div>
      <p className="text-ink-muted">{label}</p>
      {left !== null && (
        <p className={cn('text-xs', isOverdue(task) ? 'font-medium text-rose-600' : left <= 1 ? 'text-amber-600' : 'text-ink-faint')}>
          {left < 0 ? `${-left} day${left === -1 ? '' : 's'} overdue` : left === 0 ? 'Due today' : `${left} day${left === 1 ? '' : 's'} left`}
        </p>
      )}
    </div>
  )
}

function Avatar({ name }: { name: string }) {
  return (
    <span title={name} className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-[10px] font-semibold text-white">
      {initials(name)}
    </span>
  )
}

function TaskCard({ task, onOpen, showAssignee }: { task: Task; onOpen: (id: string) => void; showAssignee: boolean }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(task.id)}
      className="w-full rounded-xl border border-line bg-white p-3 text-left shadow-card transition hover:border-brand-200 hover:shadow-pop"
    >
      <p className="text-sm font-medium text-ink">{task.task_name}</p>
      <div className="mt-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[11px] text-brand-700">{taskCodeLabel(task)}</span>
          <PriorityPill priority={task.priority} />
        </div>
        {showAssignee && <Avatar name={task.assignee_name} />}
      </div>
      {task.due_date && (
        <p className={cn('mt-1.5 text-[11px]', isOverdue(task) ? 'text-rose-600' : 'text-ink-faint')}>Due {task.due_date}</p>
      )}
    </button>
  )
}

// ---- Board (Kanban by status) --------------------------------------------------------------------

const BOARD_COLUMNS: { title: string; statuses: TaskStatus[]; border: string }[] = [
  { title: 'To Do', statuses: ['NOT_STARTED'], border: 'border-t-slate-300' },
  { title: 'In Progress', statuses: ['IN_PROGRESS'], border: 'border-t-sky-500' },
  { title: 'Paused', statuses: ['PAUSED'], border: 'border-t-amber-500' },
  { title: 'Submitted', statuses: ['SUBMITTED', 'RESUBMITTED'], border: 'border-t-violet-500' },
  { title: 'Rework', statuses: ['REWORK_NEEDED'], border: 'border-t-rose-500' },
  { title: 'Done', statuses: ['COMPLETED'], border: 'border-t-emerald-500' },
  { title: 'On Hold', statuses: ['ON_HOLD'], border: 'border-t-slate-400' },
]

export function BoardView({ tasks, onOpen, showAssignee }: { tasks: Task[]; onOpen: (id: string) => void; showAssignee: boolean }) {
  return (
    <div className="flex gap-3 overflow-x-auto pb-3" aria-label="Board">
      {BOARD_COLUMNS.map((col) => {
        const list = tasks.filter((t) => col.statuses.includes(t.status))
        return (
          <section key={col.title} aria-label={col.title} className={cn('flex w-64 shrink-0 flex-col rounded-xl border border-t-4 border-line bg-slate-50 p-3', col.border)}>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{col.title}</h3>
              <span className="rounded-full bg-white px-2 text-xs font-semibold text-ink-muted">{list.length}</span>
            </div>
            <div className="space-y-2">
              {list.map((t) => <TaskCard key={t.id} task={t} onOpen={onOpen} showAssignee={showAssignee} />)}
              {list.length === 0 && <p className="py-4 text-center text-xs text-ink-faint">No tasks</p>}
            </div>
          </section>
        )
      })}
    </div>
  )
}

// ---- Trello (one column per project, with an "add a card" composer) -----------------------------

export function TrelloView({
  tasks, onOpen, showAssignee, onAddCard,
}: {
  tasks: Task[]
  onOpen: (id: string) => void
  showAssignee: boolean
  /** When set, each column shows "+ Add a card" and calls this with the project name. */
  onAddCard?: (project: string) => void
}) {
  const [newProject, setNewProject] = useState('')
  const [extraProjects, setExtraProjects] = useState<string[]>([])
  const projects = useMemo(() => {
    const names = new Set(tasks.map((t) => projectLabel(t.project_name)))
    extraProjects.forEach((p) => names.add(p))
    return [...names].sort((a, b) => (a === 'General' ? -1 : b === 'General' ? 1 : a.localeCompare(b)))
  }, [tasks, extraProjects])

  return (
    <div className="flex gap-3 overflow-x-auto pb-3" aria-label="Projects board">
      {projects.map((p) => {
        const list = tasks.filter((t) => projectLabel(t.project_name) === p)
        return (
          <section key={p} aria-label={p} className="flex w-72 shrink-0 flex-col rounded-xl bg-slate-100 p-3">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="truncate text-sm font-semibold text-ink">{p}</h3>
              <span className="rounded-full bg-white px-2 text-xs font-semibold text-ink-muted">{list.length}</span>
            </div>
            <div className="space-y-2">
              {list.map((t) => (
                <div key={t.id}>
                  <TaskCard task={t} onOpen={onOpen} showAssignee={showAssignee} />
                </div>
              ))}
            </div>
            {onAddCard && (
              <button
                type="button"
                onClick={() => onAddCard(p === 'General' ? '' : p)}
                className="mt-2 flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm text-ink-muted hover:bg-white hover:text-ink"
              >
                <Plus size={14} aria-hidden /> Add a card
              </button>
            )}
          </section>
        )
      })}
      {onAddCard && (
        <form
          className="w-72 shrink-0 rounded-xl border border-dashed border-line p-3"
          onSubmit={(e) => {
            e.preventDefault()
            const name = newProject.trim()
            if (!name) return
            setExtraProjects((x) => (x.includes(name) ? x : [...x, name]))
            setNewProject('')
          }}
        >
          <input
            aria-label="New project name"
            value={newProject}
            onChange={(e) => setNewProject(e.target.value)}
            maxLength={255}
            placeholder="+ Add another project"
            className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm outline-none focus:border-brand-400"
          />
        </form>
      )}
    </div>
  )
}

// ---- Timeline (Gantt-style bars over a 4-week window) --------------------------------------------

const WINDOW_DAYS = 28

export function TimelineView({ tasks, onOpen }: { tasks: Task[]; onOpen: (id: string) => void }) {
  const [start, setStart] = useState(() => addDays(todayIso(), -7))
  const end = addDays(start, WINDOW_DAYS - 1)
  const today = todayIso()
  const days = Array.from({ length: WINDOW_DAYS }, (_, i) => addDays(start, i))
  const rows = tasks
    .map((t) => {
      const s = taskStartDay(t)
      const e = t.due_date && t.due_date >= s ? t.due_date : s
      return { t, s, e }
    })
    .filter(({ s, e }) => e >= start && s <= end)
    .sort((a, b) => a.s.localeCompare(b.s))
  const pct = (d: string) => (Math.min(Math.max(daysBetween(start, d), 0), WINDOW_DAYS) / WINDOW_DAYS) * 100

  return (
    <Card className="p-5">
      <div className="mb-4 flex items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-ink">{start} → {end}</h3>
        <div className="flex gap-2">
          <Button variant="secondary" aria-label="Previous weeks" onClick={() => setStart((s) => addDays(s, -14))}><ChevronLeft size={15} /></Button>
          <Button variant="secondary" onClick={() => setStart(addDays(todayIso(), -7))}>Today</Button>
          <Button variant="secondary" aria-label="Next weeks" onClick={() => setStart((s) => addDays(s, 14))}><ChevronRight size={15} /></Button>
        </div>
      </div>
      <div className="overflow-x-auto">
        <div className="min-w-[760px]">
          <div className="flex border-b border-line pb-1 text-[10px] text-ink-faint">
            <div className="w-56 shrink-0" />
            <div className="flex flex-1">
              {days.map((d) => (
                <div key={d} className={cn('flex-1 text-center', d === today && 'font-semibold text-brand-700')}>
                  {parseIsoDate(d).getDate()}
                </div>
              ))}
            </div>
          </div>
          {rows.length === 0 ? (
            <p className="py-10 text-center text-sm text-ink-faint">No tasks in these weeks.</p>
          ) : rows.map(({ t, s, e }) => {
            const left = pct(s)
            const width = Math.max(pct(addDays(e, 1)) - left, 100 / WINDOW_DAYS)
            return (
              <div key={t.id} className="flex items-center border-b border-line/60 py-1.5">
                <button type="button" onClick={() => onOpen(t.id)} className="w-56 shrink-0 truncate pr-3 text-left text-sm text-ink hover:text-brand-700">
                  <span className="mr-1.5 font-mono text-[11px] text-brand-700">{taskCodeLabel(t)}</span>{t.task_name}
                </button>
                <div className="relative h-6 flex-1">
                  {today >= start && today <= end && (
                    <div className="absolute inset-y-0 w-px bg-brand-400" style={{ left: `${pct(today) + 50 / WINDOW_DAYS}%` }} aria-hidden />
                  )}
                  <button
                    type="button"
                    onClick={() => onOpen(t.id)}
                    title={`${t.task_name} · ${s} → ${e} · ${TASK_STATUS_LABELS[t.status]}`}
                    className={cn(
                      'absolute inset-y-0.5 truncate rounded-md px-2 text-left text-[11px] font-medium',
                      t.status === 'COMPLETED' ? 'bg-emerald-100 text-emerald-800'
                        : isOverdue(t) ? 'bg-rose-100 text-rose-800'
                          : REVIEW_STATUSES.includes(t.status) ? 'bg-violet-100 text-violet-800'
                            : 'bg-sky-100 text-sky-800',
                    )}
                    style={{ left: `${left}%`, width: `${width}%` }}
                  >
                    {TASK_STATUS_LABELS[t.status]}
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </Card>
  )
}

// ---- Calendar (month grid by due date) -----------------------------------------------------------

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function CalendarView({ tasks, onOpen }: { tasks: Task[]; onOpen: (id: string) => void }) {
  const [month, setMonth] = useState(() => todayIso().slice(0, 7))
  const first = parseIsoDate(`${month}-01`)
  const offset = (first.getDay() + 6) % 7
  const gridStart = addDays(isoDate(first), -offset)
  const cells = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i))
  const today = todayIso()
  const shift = (n: number) => {
    const d = parseIsoDate(`${month}-01`)
    d.setMonth(d.getMonth() + n)
    setMonth(isoDate(d).slice(0, 7))
  }
  const byDay = useMemo(() => {
    const map = new Map<string, Task[]>()
    for (const t of tasks) {
      const day = t.due_date ?? taskStartDay(t)
      map.set(day, [...(map.get(day) ?? []), t])
    }
    return map
  }, [tasks])

  return (
    <Card className="p-5">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-base font-semibold text-ink">
          {first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
        </h3>
        <div className="flex gap-2">
          <Button variant="secondary" aria-label="Previous month" onClick={() => shift(-1)}><ChevronLeft size={15} /></Button>
          <Button variant="secondary" onClick={() => setMonth(todayIso().slice(0, 7))}>Today</Button>
          <Button variant="secondary" aria-label="Next month" onClick={() => shift(1)}><ChevronRight size={15} /></Button>
        </div>
      </div>
      <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border border-line bg-line text-xs">
        {WEEKDAYS.map((d) => <div key={d} className="bg-slate-50 px-2 py-1.5 font-medium text-ink-muted">{d}</div>)}
        {cells.map((d) => {
          const list = byDay.get(d) ?? []
          return (
            <div key={d} className={cn('min-h-24 bg-white p-1.5', d.slice(0, 7) !== month && 'bg-slate-50/60 text-ink-faint')}>
              <p className={cn('mb-1 text-right', d === today && 'font-bold text-brand-700')}>{parseIsoDate(d).getDate()}</p>
              <ul className="space-y-0.5">
                {list.slice(0, 3).map((t) => (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => onOpen(t.id)}
                      title={t.task_name}
                      className={cn('w-full truncate rounded px-1 py-0.5 text-left text-[11px]',
                        t.status === 'COMPLETED' ? 'bg-emerald-50 text-emerald-700' : isOverdue(t) ? 'bg-rose-50 text-rose-700' : 'bg-sky-50 text-sky-700')}
                    >
                      {taskCodeLabel(t)} · {t.task_name}
                    </button>
                  </li>
                ))}
                {list.length > 3 && <li className="px-1 text-[11px] text-ink-faint">+{list.length - 3} more</li>}
              </ul>
            </div>
          )
        })}
      </div>
    </Card>
  )
}

// ---- Summary -------------------------------------------------------------------------------------

const QUALITY_LABELS: Record<TaskQuality, string> = {
  EXCELLENT: 'Excellent', GOOD: 'Good', NEEDS_IMPROVEMENT: 'Needs improvement', REWORK_NEEDED: 'Rework needed', REJECTED: 'Rejected',
}

function Bars({ title, rows }: { title: string; rows: { label: string; count: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.count))
  const shown = rows.filter((r) => r.count > 0)
  return (
    <Card className="p-5">
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      {shown.length === 0 ? <p className="py-6 text-center text-sm text-ink-faint">Nothing yet</p> : (
        <ul className="mt-3 space-y-2">
          {shown.map((r) => (
            <li key={r.label} className="flex items-center gap-3 text-sm">
              <span className="w-36 shrink-0 truncate text-ink-muted">{r.label}</span>
              <span className="h-2 flex-1 rounded-full bg-slate-100">
                <span className="block h-2 rounded-full bg-brand-500" style={{ width: `${(r.count / max) * 100}%` }} />
              </span>
              <span className="w-8 text-right font-medium text-ink">{r.count}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: string }) {
  return (
    <Card className="px-4 py-3">
      <p className="text-xs text-ink-faint">{label}</p>
      <p className={cn('mt-1 text-2xl font-semibold text-ink', tone)}>{value}</p>
    </Card>
  )
}

export function SummaryView({ tasks, showAssignee }: { tasks: Task[]; showAssignee: boolean }) {
  const count = (fn: (t: Task) => boolean) => tasks.filter(fn).length
  const completed = count((t) => t.status === 'COMPLETED')
  const cancelled = count((t) => t.status === 'CANCELLED')
  const countable = tasks.length - cancelled
  const logged = tasks.reduce((s, t) => s + (t.total_time_taken ?? 0), 0)
  const allotted = tasks.reduce((s, t) => s + (t.allotted_time ?? 0), 0)
  const byAssignee = new Map<string, number>()
  tasks.forEach((t) => byAssignee.set(t.assignee_name, (byAssignee.get(t.assignee_name) ?? 0) + 1))
  const byProject = new Map<string, number>()
  tasks.forEach((t) => byProject.set(projectLabel(t.project_name), (byProject.get(projectLabel(t.project_name)) ?? 0) + 1))
  const qualities = Object.keys(QUALITY_LABELS) as TaskQuality[]

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <Stat label="Total" value={tasks.length} />
        <Stat label="To do" value={count((t) => t.status === 'NOT_STARTED')} />
        <Stat label="Active" value={count((t) => ['IN_PROGRESS', 'PAUSED', 'REWORK_NEEDED'].includes(t.status))} />
        <Stat label="In review" value={count((t) => REVIEW_STATUSES.includes(t.status))} />
        <Stat label="Completed" value={completed} tone="text-emerald-700" />
        <Stat label="Overdue" value={count((t) => isOverdue(t))} tone="text-rose-600" />
        <Stat label="Completion" value={`${countable ? Math.round((completed / countable) * 100) : 0}%`} />
      </div>
      <Card className="flex flex-wrap items-center gap-6 px-5 py-4 text-sm">
        <span className="text-ink-muted">Hours logged <strong className="ml-1 text-ink">{formatHours(logged)}</strong></span>
        <span className="text-ink-muted">Hours allotted <strong className="ml-1 text-ink">{formatHours(allotted)}</strong></span>
        {allotted > 0 && (
          <span className="flex flex-1 items-center gap-2">
            <span className="h-2 flex-1 rounded-full bg-slate-100">
              <span className={cn('block h-2 rounded-full', logged > allotted ? 'bg-rose-500' : 'bg-emerald-500')} style={{ width: `${Math.min(100, (logged / allotted) * 100)}%` }} />
            </span>
            <span className="text-xs text-ink-muted">{Math.round((logged / allotted) * 100)}%</span>
          </span>
        )}
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Bars title="By status" rows={TASK_STATUS_ORDER.map((s) => ({ label: TASK_STATUS_LABELS[s], count: count((t) => t.status === s) }))} />
        <Bars title="By priority" rows={(['HIGH', 'MEDIUM', 'LOW'] as TaskPriority[]).map((p) => ({ label: TASK_PRIORITY_LABELS[p], count: count((t) => t.priority === p) }))} />
        {showAssignee && <Bars title="By assignee" rows={[...byAssignee.entries()].map(([label, n]) => ({ label, count: n })).sort((a, b) => b.count - a.count)} />}
        <Bars title="By project" rows={[...byProject.entries()].map(([label, n]) => ({ label, count: n })).sort((a, b) => b.count - a.count)} />
        <Bars title="Review quality" rows={qualities.map((q) => ({ label: QUALITY_LABELS[q], count: count((t) => t.quality_of_task === q) }))} />
      </div>
    </div>
  )
}

