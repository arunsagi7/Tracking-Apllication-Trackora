import { type FormEvent, type ReactNode, useMemo, useState } from 'react'
import { CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, ClipboardList, MoreVertical, Plus, Trash2, Zap } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { cn } from '@/utils/cn'
import {
  RECURRING_OUTCOMES, taskCodeLabel, TASK_PRIORITY_BADGE, TASK_PRIORITY_LABELS, TASK_STATUS_LABELS, TASK_STATUS_ORDER,
} from '@/utils/task'
import {
  addDays, daysBetween, daysLeft, isOverdue, isoDate, parseIsoDate, projectLabel, REVIEW_STATUSES,
  taskStartDay, todayIso,
} from '@/utils/taskWorkspace'
import type { Task, TaskPriority, TaskQuality, TaskStatus } from '@/types/task'
import { QUALITY_COLORS, QUALITY_LABELS, QUALITY_LEVELS } from '@/utils/taskQuality'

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
      className="task-form-typography w-full rounded-lg border border-[#dbe1e8] bg-white p-3 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
    >
      <p className="text-[13px] font-medium leading-[18px] text-[#172b4d]">{task.task_name}</p>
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

const BOARD_COLUMNS: { title: string; statuses: TaskStatus[]; color: string }[] = [
  { title: 'TO DO', statuses: ['NOT_STARTED'], color: '#cbd5e1' },
  { title: 'IN PROGRESS', statuses: ['IN_PROGRESS'], color: '#0284c7' },
  { title: 'PAUSED', statuses: ['PAUSED', 'ON_HOLD'], color: '#f59e0b' },
  { title: 'SUBMITTED', statuses: ['SUBMITTED', 'RESUBMITTED'], color: '#8b5cf6' },
  { title: 'REWORK', statuses: ['REWORK_NEEDED'], color: '#ef4444' },
  { title: 'DONE', statuses: ['COMPLETED'], color: '#10b981' },
  { title: 'NOT COMPLETED', statuses: ['MISSED', 'EXPIRED', 'REJECTED'], color: '#be123c' },
]

export function BoardView({ tasks, onOpen, showAssignee }: { tasks: Task[]; onOpen: (id: string) => void; showAssignee: boolean }) {
  return (
    <div className="task-form-typography flex gap-4 overflow-x-auto pb-4" aria-label="Board">
      {BOARD_COLUMNS.map((col) => {
        const list = tasks.filter((t) => col.statuses.includes(t.status))
        // Only recurring work ends this way, so other boards do not show an empty column.
        if (col.statuses.includes('MISSED') && list.length === 0) return null
        return (
          <section key={col.title} aria-label={col.title} className="flex min-h-[470px] w-[288px] shrink-0 flex-col rounded-xl border-t-[3px] bg-[#f3f4f6] p-3" style={{ borderTopColor: col.color }}>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-[13px] font-bold text-[#64748b]">{col.title}</h3>
              <span className="rounded-full bg-[#e2e8f0] px-2.5 py-0.5 text-xs font-bold text-[#475569]">{list.length}</span>
            </div>
            <div className="space-y-2">
              {list.map((t) => <TaskCard key={t.assignment_id ?? t.id} task={t} onOpen={onOpen} showAssignee={showAssignee} />)}
              {list.length === 0 && <p className="py-4 text-center text-xs text-[#94a3b8]">No tasks</p>}
            </div>
          </section>
        )
      })}
    </div>
  )
}

// ---- Trello (one column per project, with an "add a card" composer) -----------------------------

export function TrelloView({
  tasks, onOpen, showAssignee, onAddCard, projects: projectNames = [], onCreateProject, canDeleteProject, onDeleteProject,
}: {
  tasks: Task[]
  onOpen: (id: string) => void
  showAssignee: boolean
  projects?: string[]
  /** When set, each column shows "+ Add a card" and calls this with the project name. */
  onAddCard?: (project: string, title: string) => Promise<void>
  onCreateProject?: (project: string) => Promise<void>
  /** HRMS: only the project's creator sees "Delete this project" in the column menu. */
  canDeleteProject?: (project: string) => boolean
  onDeleteProject?: (project: string) => Promise<void>
}) {
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [deletingProject, setDeletingProject] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<{ project: string; message: string } | null>(null)
  const deleteProject = async (project: string) => {
    setMenuFor(null)
    if (!onDeleteProject) return
    if (!window.confirm(`Delete this project?\n\nThis will delete “${project}” and all of its tasks. Projects with recorded work can't be deleted.`)) return
    setDeletingProject(project)
    setDeleteError(null)
    try {
      await onDeleteProject(project === 'General' ? '' : project)
      setExtraProjects((current) => current.filter((name) => name !== project))
    } catch (error) {
      setDeleteError({ project, message: error instanceof Error ? error.message : 'Could not delete this project.' })
    } finally {
      setDeletingProject(null)
    }
  }
  const [newProject, setNewProject] = useState('')
  const [extraProjects, setExtraProjects] = useState<string[]>([])
  const [addingProject, setAddingProject] = useState(false)
  const [savingProject, setSavingProject] = useState(false)
  const [projectError, setProjectError] = useState('')
  const [addingCardTo, setAddingCardTo] = useState<string | null>(null)
  const [newCardTitle, setNewCardTitle] = useState('')
  const [savingCard, setSavingCard] = useState(false)
  const [cardError, setCardError] = useState('')
  const projects = useMemo(() => {
    const names = new Set([...tasks.map((t) => projectLabel(t.project_name)), ...projectNames.map(projectLabel)])
    extraProjects.forEach((p) => names.add(p))
    return [...names].sort((a, b) => (a === 'General' ? -1 : b === 'General' ? 1 : a.localeCompare(b)))
  }, [tasks, projectNames, extraProjects])
  const palette = [
    { color: '#7c3aed', tint: '#f5f3ff' },
    { color: '#f97316', tint: '#fff7ed' },
    { color: '#2563eb', tint: '#eff6ff' },
    { color: '#059669', tint: '#ecfdf5' },
    { color: '#d9469b', tint: '#fdf2f8' },
  ]

  const saveProject = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const name = newProject.trim()
    if (!name) return
    setSavingProject(true)
    setProjectError('')
    try {
      if (onCreateProject) await onCreateProject(name)
      else setExtraProjects((current) => current.includes(name) ? current : [...current, name])
      setNewProject('')
      setAddingProject(false)
    } catch (error) {
      setProjectError(error instanceof Error ? error.message : 'Could not create project.')
    } finally {
      setSavingProject(false)
    }
  }

  const saveCard = async (event: FormEvent<HTMLFormElement>, project: string) => {
    event.preventDefault()
    const title = newCardTitle.trim()
    if (!title || !onAddCard) return
    setSavingCard(true)
    setCardError('')
    try {
      await onAddCard(project === 'General' ? '' : project, title)
      setNewCardTitle('')
      setAddingCardTo(null)
    } catch (error) {
      setCardError(error instanceof Error ? error.message : 'Could not add this card.')
    } finally {
      setSavingCard(false)
    }
  }

  return (
    <div className="task-form-typography task-trello-scroll flex items-start gap-5 overflow-x-auto pb-4" aria-label="Projects board">
      {projects.map((project, index) => {
        const list = tasks.filter((task) => projectLabel(task.project_name) === project)
        const theme = palette[index % palette.length]
        return (
          <section key={project} aria-label={project} className="flex max-h-[calc(100vh-14rem)] min-h-[260px] w-[340px] shrink-0 flex-col overflow-hidden rounded-xl border border-[#e2e8f0] border-t-[5px] p-3.5 shadow-sm" style={{ backgroundColor: theme.tint, borderTopColor: theme.color }}>
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="truncate text-[13px] font-extrabold uppercase tracking-wide text-[#172b4d]">{project}</h3>
              <span className="rounded-full border border-white bg-white/80 px-2 py-0.5 text-[11px] font-bold" style={{ color: theme.color }}>{list.length}</span>
              {onDeleteProject && canDeleteProject?.(project === 'General' ? '' : project) ? (
                <div className="relative shrink-0">
                  <button
                    type="button"
                    aria-label={`Project actions for ${project}`}
                    aria-haspopup="menu"
                    aria-expanded={menuFor === project}
                    disabled={deletingProject === project}
                    onClick={() => setMenuFor((current) => (current === project ? null : project))}
                    className="grid h-6 w-6 place-items-center rounded text-[#64748b] hover:bg-white/80 disabled:opacity-50"
                  >
                    <MoreVertical size={15} aria-hidden />
                  </button>
                  {menuFor === project && (
                    <div role="menu" className="absolute right-0 top-7 z-20 w-48 rounded-lg border border-[#e2e8f0] bg-white p-1 shadow-lg">
                      <button type="button" role="menuitem" onClick={() => void deleteProject(project)} className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm font-medium text-rose-600 hover:bg-rose-50">
                        <Trash2 size={14} aria-hidden /> Delete this project
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <MoreVertical size={15} className="shrink-0 text-[#cbd5e1]" aria-hidden />
              )}
            </div>
            {deleteError?.project === project && <p role="alert" className="mb-2 rounded-md bg-rose-50 px-2.5 py-1.5 text-xs text-rose-700">{deleteError.message}</p>}
            <div className="task-trello-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-1">
              {list.map((t) => (
                <button key={t.assignment_id ?? t.id} type="button" onClick={() => onOpen(t.id)} className="w-full overflow-hidden rounded-lg border border-[#dbe1e8] bg-white text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
                  <span className="block h-2" style={{ backgroundColor: theme.color }} />
                  <span className="block px-3.5 pt-3 text-sm font-medium leading-5 text-[#172b4d]">{t.task_name}</span>
                  <span className="flex items-center justify-between gap-2 px-3.5 pb-3 pt-3">
                    <span className="flex min-w-0 items-center gap-2 text-[11px] font-medium">
                      {t.status === 'COMPLETED' ? <CheckCircle2 size={13} className="shrink-0 text-emerald-600" /> : <Zap size={13} className="shrink-0 text-orange-500" />}
                      <span className="shrink-0 text-blue-600">{taskCodeLabel(t)}</span>
                      <span className={cn('truncate', t.priority === 'HIGH' ? 'text-red-600' : t.priority === 'MEDIUM' ? 'text-amber-600' : 'text-blue-600')}>{t.priority === 'HIGH' ? '↑' : t.priority === 'LOW' ? '↓' : '▪'} {TASK_PRIORITY_LABELS[t.priority]}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 text-[10px] text-[#64748b]">
                      {t.due_date && <><CalendarDays size={12} className="text-indigo-500" />{t.due_date}</>}
                      {showAssignee && <span title={t.assignee_name} className="flex h-6 w-6 items-center justify-center rounded-full bg-[#6750c8] text-[9px] font-bold text-white">{initials(t.assignee_name)}</span>}
                    </span>
                  </span>
                </button>
              ))}
              {list.length === 0 && <p className="px-2 py-8 text-center text-xs italic text-[#94a3b8]">No tasks in this project yet.</p>}
              {addingCardTo === project && onAddCard && (
                <form className="rounded-lg border border-[#D14E9A] bg-white p-2 shadow-sm" onSubmit={(event) => void saveCard(event, project)}>
                  <textarea autoFocus aria-label={`New card in ${project}`} value={newCardTitle} onChange={(event) => setNewCardTitle(event.target.value)} maxLength={255} placeholder="Enter a title for this card..." className="min-h-[76px] w-full resize-y border-0 px-1 py-1 text-sm text-[#172b4d] outline-none placeholder:text-[#98a2b3]" />
                  {cardError && <p role="alert" className="px-1 pb-1 text-xs text-rose-600">{cardError}</p>}
                  <div className="flex items-center gap-2 px-1 pt-1">
                    <Button type="submit" variant="primary" disabled={savingCard || !newCardTitle.trim()} className="bg-[#D14E9A] px-3 py-1.5 text-xs hover:bg-[#B83681]">{savingCard ? 'Adding...' : 'Add Card'}</Button>
                    <button type="button" disabled={savingCard} aria-label="Cancel adding card" onClick={() => { setAddingCardTo(null); setNewCardTitle(''); setCardError('') }} className="rounded p-1 text-[#64748b] hover:bg-slate-100"><span aria-hidden>×</span></button>
                  </div>
                </form>
              )}
            </div>
            {onAddCard && (
              <button
                type="button"
                onClick={() => { setAddingCardTo(project); setNewCardTitle(''); setCardError('') }}
                className="mt-2 flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-2 text-[13px] font-medium text-[#526078] hover:bg-white/80 hover:text-[#172b4d]"
              >
                <Plus size={15} aria-hidden /> Add a card <ClipboardList size={14} className="ml-auto text-[#cbd5e1]" aria-hidden />
              </button>
            )}
          </section>
        )
      })}
      {onAddCard && (
        addingProject ? <form className="w-[340px] shrink-0 space-y-2 rounded-xl border border-dashed border-[#cbd5e1] bg-white p-3.5" onSubmit={saveProject}>
          <input autoFocus aria-label="New project name" value={newProject} onChange={(event) => setNewProject(event.target.value)} maxLength={255} placeholder="Project name" className="h-9 w-full rounded-lg border border-[#e2e8f0] bg-white px-3 text-sm outline-none focus:border-[#D14E9A]" />
          {projectError && <p role="alert" className="text-xs text-rose-600">{projectError}</p>}
          <div className="flex items-center gap-2"><Button type="submit" variant="primary" disabled={savingProject || !newProject.trim()} className="bg-[#D14E9A] text-xs hover:bg-[#B83681]">{savingProject ? 'Adding…' : 'Add project'}</Button><button type="button" onClick={() => { setAddingProject(false); setProjectError('') }} className="text-xs text-[#64748b]">Cancel</button></div>
        </form> : <button type="button" onClick={() => setAddingProject(true)} className="flex h-[68px] w-[340px] shrink-0 items-center gap-2 rounded-xl border border-dashed border-[#cbd5e1] bg-white/60 px-4 text-[13px] font-semibold text-[#526078] hover:border-[#D14E9A] hover:bg-white hover:text-[#D14E9A]"><Plus size={17} />Add another project</button>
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
              <div key={t.assignment_id ?? t.id} className="flex items-center border-b border-line/60 py-1.5">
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
                  <li key={t.assignment_id ?? t.id}>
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


const STATUS_COLORS: Partial<Record<TaskStatus, string>> = {
  COMPLETED: '#16a34a', IN_PROGRESS: '#d9469b', PAUSED: '#d97706', ON_HOLD: '#f59e0b',
  SUBMITTED: '#e8790c', RESUBMITTED: '#e8790c', NOT_STARTED: '#94a3b8', REWORK_NEEDED: '#ef4444', CANCELLED: '#64748b',
  MISSED: '#be123c', EXPIRED: '#c2410c', REJECTED: '#b91c1c',
}

function DistributionChart({ title, subtitle, rows, kind }: {
  title: string; subtitle: string; rows: { label: string; count: number; color: string }[]; kind: 'donut' | 'bars'
}) {
  const total = rows.reduce((sum, row) => sum + row.count, 0)
  const max = Math.max(1, ...rows.map((row) => row.count))
  const percentBefore = (index: number) => total ? rows.slice(0, index).reduce((sum, row) => sum + row.count, 0) / total * 100 : 0
  const gradient = rows.map((row, index) => {
    const start = percentBefore(index)
    const end = percentBefore(index + 1)
    return `${row.color} ${start}% ${end}%`
  }).join(', ')
  const legendRows = rows.filter((row) => row.count > 0)

  return <Card className="min-h-[330px] p-5">
    <h3 className="text-base font-bold text-[#172b4d]">{title}</h3>
    <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>
    {kind === 'bars' ? <div className="mt-5 flex h-[245px] items-end justify-around border-b border-slate-300 px-3">
      {rows.map((row) => <div key={row.label} className="flex h-full w-1/4 flex-col items-center justify-end gap-2">
        <span className="text-xs text-slate-500">{row.count}</span>
        <div className="w-4/5 rounded-t-lg" style={{ height: `${Math.max(row.count ? 3 : 0, row.count / max * 78)}%`, backgroundColor: row.color }} />
        <span className="pb-1 text-xs text-slate-500">{row.label}</span>
      </div>)}
    </div> : total === 0 ? <p className="grid min-h-[260px] place-items-center text-sm text-slate-400">{title.startsWith('Quality') ? 'No rated tasks in this scope yet.' : 'No tasks to summarize yet.'}</p> : <>
      <div className="flex min-h-[235px] items-center justify-center">
        <div className="h-44 w-44 rounded-full" style={{ background: `conic-gradient(${gradient})`, mask: 'radial-gradient(circle, transparent 0 48%, #000 49%)', WebkitMask: 'radial-gradient(circle, transparent 0 48%, #000 49%)' }} />
      </div>
      <div className="flex flex-wrap justify-center gap-x-4 gap-y-2">
        {legendRows.map((row) => <span key={row.label} className="inline-flex items-center gap-1.5 text-xs text-slate-600"><i className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: row.color }} />{row.label}</span>)}
      </div>
    </>}
  </Card>
}

function Stat({ label, value, tone }: { label: string; value: ReactNode; tone: 'slate' | 'green' | 'blue' | 'purple' }) {
  const style = {
    slate: { background: '#f7f9fc', border: '#dbe3ef', label: '#64748b', value: '#172033' },
    green: { background: '#f0fdf4', border: '#a7f3c4', label: '#15803d', value: '#16a34a' },
    blue: { background: '#eff6ff', border: '#b7d4ff', label: '#1d4ed8', value: '#2563eb' },
    purple: { background: '#faf5ff', border: '#e5c9ff', label: '#7e22ce', value: '#7c3aed' },
  }[tone]
  return <section className="rounded-2xl border px-6 py-5" style={{ backgroundColor: style.background, borderColor: style.border }}>
    <p className="text-sm font-semibold" style={{ color: style.label }}>{label}</p>
    <p className="mt-1 text-3xl font-bold" style={{ color: style.value }}>{value}</p>
  </section>
}

export function SummaryView({ tasks }: { tasks: Task[]; showAssignee: boolean }) {
  const count = (fn: (t: Task) => boolean) => tasks.filter(fn).length
  const completed = count((t) => t.status === 'COMPLETED')
  const cancelled = count((t) => t.status === 'CANCELLED' || RECURRING_OUTCOMES.includes(t.status))
  const countable = tasks.length - cancelled
  const qualities = (Object.keys(QUALITY_LABELS) as TaskQuality[]).filter(
    (quality) => QUALITY_LEVELS.some((level) => level.value === quality) || tasks.some((task) => task.quality_of_task === quality),
  )
  const qualityColors = QUALITY_COLORS
  const priorityColors: Record<TaskPriority, string> = { HIGH: '#f97316', MEDIUM: '#6366f1', LOW: '#16a34a' }
  const priorityOrder: TaskPriority[] = ['HIGH', 'MEDIUM', 'LOW']

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Total Work Items" value={tasks.length} tone="slate" />
        <Stat label="Completed Items" value={completed} tone="green" />
        <Stat label="Active In-Flight" value={count((task) => task.status === 'IN_PROGRESS')} tone="blue" />
        <Stat label="Completion Percentage" value={`${countable ? Math.round((completed / countable) * 100) : 0}%`} tone="purple" />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <DistributionChart title="Status breakdown" subtitle="Current work item status across the team." kind="donut"
          rows={TASK_STATUS_ORDER.map((status) => ({ label: TASK_STATUS_LABELS[status], count: count((task) => task.status === status), color: STATUS_COLORS[status] ?? '#94a3b8' }))} />
        <DistributionChart title="Priority distribution" subtitle="Task count by priority for the same scope." kind="bars"
          rows={priorityOrder.map((priority) => ({ label: TASK_PRIORITY_LABELS[priority], count: count((task) => task.priority === priority), color: priorityColors[priority] }))} />
        <DistributionChart title="Quality rating distribution" subtitle="Admin review ratings for the same scope." kind="donut"
          rows={qualities.map((quality) => ({ label: QUALITY_LABELS[quality], count: count((task) => task.quality_of_task === quality), color: qualityColors[quality] }))} />
      </div>
    </div>
  )
}

