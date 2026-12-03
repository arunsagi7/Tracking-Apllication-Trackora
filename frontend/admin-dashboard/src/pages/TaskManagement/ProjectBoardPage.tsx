import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft, Calendar as CalIcon, CheckCircle2, ChevronLeft, ChevronRight,
  ClipboardList, Inbox, LayoutGrid, ListChecks, Search, Table2,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { PageHeader } from '@/components/common/PageHeader'
import { TaskDetailModal } from '@/components/tasks/TaskDetailModal'
import { TaskFormModal } from '@/components/tasks/TaskFormModal'
import { TaskStatusBadge } from '@/components/tasks/TaskStatusBadge'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { cn } from '@/utils/cn'
import {
  formatHours, taskCodeLabel,
  TASK_PRIORITY_BADGE, TASK_PRIORITY_LABELS, TASK_STATUS_LABELS,
} from '@/utils/task'
import type { Task, TaskBucket, TaskPriority, TaskQuality, TaskStatus } from '@/types/task'

type Tab = 'summary' | 'backlog' | 'board' | 'timeline' | 'calendar' | 'list' | 'review' | 'completed'

const TABS: { key: Tab; label: string; icon: LucideIcon }[] = [
  { key: 'summary', label: 'Summary', icon: LayoutGrid },
  { key: 'backlog', label: 'Backlog', icon: Inbox },
  { key: 'board', label: 'Board', icon: ClipboardList },
  { key: 'timeline', label: 'Timeline', icon: ListChecks },
  { key: 'calendar', label: 'Calendar', icon: CalIcon },
  { key: 'list', label: 'List', icon: Table2 },
  { key: 'review', label: 'Review', icon: Search },
  { key: 'completed', label: 'Completed', icon: CheckCircle2 },
]

// Which server bucket each tab loads (Board/Timeline/Calendar/List share "all").
const TAB_BUCKET: Record<Tab, TaskBucket> = {
  summary: 'all', backlog: 'backlog', board: 'all', timeline: 'all',
  calendar: 'all', list: 'all', review: 'review', completed: 'completed',
}

const COLUMNS: { label: string; statuses: TaskStatus[] }[] = [
  { label: 'To Do', statuses: ['NOT_STARTED', 'ON_HOLD'] },
  { label: 'In Progress', statuses: ['IN_PROGRESS', 'PAUSED', 'REWORK_NEEDED'] },
  { label: 'In Review', statuses: ['SUBMITTED', 'RESUBMITTED'] },
  { label: 'Completed', statuses: ['COMPLETED'] },
  { label: 'Cancelled', statuses: ['CANCELLED'] },
]

const PRIORITY_ORDER: TaskPriority[] = ['HIGH', 'MEDIUM', 'LOW']
const QUALITY_LABELS: Record<TaskQuality, string> = {
  EXCELLENT: 'Excellent', GOOD: 'Good', NEEDS_IMPROVEMENT: 'Needs improvement',
  REWORK_NEEDED: 'Rework needed', REJECTED: 'Rejected',
}
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function Stat({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <Card className={cn('p-4', tone)}>
      <p className="text-xs font-medium text-ink-muted">{label}</p>
      <p className="mt-1 text-3xl font-semibold text-ink">{value}</p>
    </Card>
  )
}

function Breakdown({ title, subtitle, rows, empty }: {
  title: string; subtitle: string; rows: { label: string; count: number; badge?: string }[]; empty: string
}) {
  const total = rows.reduce((s, r) => s + r.count, 0)
  return (
    <Card className="p-5">
      <h3 className="text-base font-semibold text-ink">{title}</h3>
      <p className="mt-0.5 text-xs text-ink-muted">{subtitle}</p>
      {total === 0 ? (
        <p className="py-10 text-center text-sm text-ink-faint">{empty}</p>
      ) : (
        <ul className="mt-4 space-y-2.5">
          {rows.filter((r) => r.count > 0).map((r) => (
            <li key={r.label} className="flex items-center gap-3">
              <span className={cn('min-w-[7rem] rounded-full px-2 py-0.5 text-xs font-medium', r.badge ?? 'bg-slate-100 text-slate-600')}>{r.label}</span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                <div className="h-full rounded-full bg-brand-500" style={{ width: `${(r.count / total) * 100}%` }} />
              </div>
              <span className="w-8 text-right text-sm font-medium text-ink">{r.count}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function TaskRowList({ items, onOpen }: { items: Task[]; onOpen: (id: string) => void }) {
  if (items.length === 0) return <Card><EmptyState icon={Table2} title="No tasks" description="Nothing in this view." /></Card>
  return (
    <Card>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-faint">
              <th className="px-6 py-3 font-medium">Code</th>
              <th className="px-6 py-3 font-medium">Task</th>
              <th className="px-6 py-3 font-medium">Assignee</th>
              <th className="px-6 py-3 font-medium">Priority</th>
              <th className="px-6 py-3 font-medium">Status</th>
              <th className="px-6 py-3 font-medium">Due</th>
              <th className="px-6 py-3 font-medium">Time</th>
              <th className="px-6 py-3" />
            </tr>
          </thead>
          <tbody>
            {items.map((t) => (
              <tr key={t.id} className="border-b border-line/70 last:border-0">
                <td className="px-6 py-3 font-mono text-xs text-ink-muted">{taskCodeLabel(t)}</td>
                <td className="px-6 py-3 text-ink">{t.task_name}</td>
                <td className="px-6 py-3 text-ink-muted">{t.assignee_name}</td>
                <td className="px-6 py-3"><span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', TASK_PRIORITY_BADGE[t.priority])}>{TASK_PRIORITY_LABELS[t.priority]}</span></td>
                <td className="px-6 py-3"><TaskStatusBadge status={t.status} /></td>
                <td className="px-6 py-3 text-ink-muted">{t.due_date ?? '—'}</td>
                <td className="px-6 py-3 text-ink-muted">{formatHours(t.total_time_taken)}{t.allotted_time != null ? ` / ${formatHours(t.allotted_time)}` : ''}</td>
                <td className="px-6 py-3 text-right"><Button variant="secondary" onClick={() => onOpen(t.id)}>Open</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

export default function ProjectBoardPage() {
  const [params] = useSearchParams()
  const deptParam = params.get('dept') ?? 'none'
  const departmentId = deptParam === 'none' ? undefined : deptParam
  const projectName = params.get('project') ?? ''
  const deptName = params.get('deptName') ?? 'No department'
  const projectLabel = projectName.trim() === '' ? 'General Tasks' : projectName

  const [tab, setTab] = useState<Tab>('summary')
  const [query, setQuery] = useState('')
  const [assignee, setAssignee] = useState('ALL')
  const [monthCursor, setMonthCursor] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1) })
  const [detailId, setDetailId] = useState<string | null>(null)
  const [editing, setEditing] = useState<Task | null>(null)

  const bucket = TAB_BUCKET[tab]
  const summary = useRemote(`psum-${deptParam}-${projectName}`, () =>
    taskService.projectSummary({ department_id: departmentId, project_name: projectName }))
  const list = useRemote(`pboard-${deptParam}-${projectName}-${bucket}`, () =>
    taskService.projectTasks({ department_id: departmentId, project_name: projectName, bucket, page: 1, page_size: 100 }))

  const items = useMemo(() => list.data?.items ?? [], [list.data])
  const assignees = useMemo(() => Array.from(new Set(items.map((t) => t.assignee_name))).sort(), [items])
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items.filter((t) =>
      (assignee === 'ALL' || t.assignee_name === assignee) &&
      (q === '' || t.task_name.toLowerCase().includes(q) || taskCodeLabel(t).toLowerCase().includes(q) || t.assignee_name.toLowerCase().includes(q)),
    )
  }, [items, query, assignee])

  const refresh = () => { list.reload(); summary.reload() }
  const s = summary.data
  const showControls = tab !== 'summary'

  return (
    <div className="space-y-6">
      <Link to="/tasks/projects" className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink">
        <ArrowLeft size={16} aria-hidden /> Back to Projects
      </Link>
      <PageHeader title={projectLabel} description={`${deptName} · ${s?.total ?? 0} task${(s?.total ?? 0) === 1 ? '' : 's'}`} />

      <nav className="flex flex-wrap items-center gap-1 overflow-x-auto border-b border-line" aria-label="Board views">
        {TABS.map(({ key, label, icon: Icon }) => (
          <button key={key} type="button" onClick={() => setTab(key)}
            className={cn('-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition-colors',
              tab === key ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-muted hover:border-line hover:text-ink')}>
            <Icon size={16} aria-hidden /> {label}
          </button>
        ))}
      </nav>

      {showControls && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[16rem] flex-1">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint" aria-hidden />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search task, code, assignee…"
              className="w-full rounded-lg border border-line bg-white py-2 pl-9 pr-3 text-sm text-ink placeholder:text-ink-faint focus:border-brand-400 focus:outline-none" />
          </div>
          <select value={assignee} onChange={(e) => setAssignee(e.target.value)}
            className="rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-brand-400">
            <option value="ALL">All team members</option>
            {assignees.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>
      )}

      {(tab === 'summary' ? summary.loading && !summary.data : list.loading && !list.data) ? (
        <p className="px-6 py-10 text-center text-sm text-ink-muted">Loading…</p>
      ) : (tab === 'summary' ? summary.error : list.error) ? (
        <p className="px-6 py-10 text-center text-sm text-rose-600">{tab === 'summary' ? summary.error : list.error}</p>
      ) : (
        <>
          {tab === 'summary' && s && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <Stat label="Total Work Items" value={String(s.total)} tone="" />
                <Stat label="Completed Items" value={String(s.completed)} tone="bg-emerald-50/60" />
                <Stat label="Active In-Flight" value={String(s.active)} tone="bg-blue-50/60" />
                <Stat label="Completion Percentage" value={`${s.completion_percentage}%`} tone="bg-violet-50/60" />
              </div>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <Breakdown title="Status breakdown" subtitle="Current work item status across the project."
                  rows={s.by_status.map((r) => ({ label: TASK_STATUS_LABELS[r.status], count: r.count }))} empty="No tasks to summarize yet." />
                <Breakdown title="Priority distribution" subtitle="Task count by priority for the same scope."
                  rows={PRIORITY_ORDER.map((p) => ({ label: TASK_PRIORITY_LABELS[p], count: s.by_priority.find((r) => r.priority === p)?.count ?? 0, badge: TASK_PRIORITY_BADGE[p] }))} empty="No tasks to summarize yet." />
                <Breakdown title="Quality rating distribution" subtitle="Admin review ratings for the same scope."
                  rows={s.by_quality.map((r) => ({ label: QUALITY_LABELS[r.quality], count: r.count }))} empty="No rated tasks in this scope yet." />
              </div>
            </div>
          )}

          {tab === 'board' && (
            filtered.length === 0 ? <Card><EmptyState icon={ClipboardList} title="No tasks" description="Assign tasks to this project to populate the board." /></Card> : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
                {COLUMNS.map((col) => {
                  const cards = filtered.filter((t) => col.statuses.includes(t.status))
                  return (
                    <div key={col.label} className="rounded-2xl border border-line bg-slate-50/60 p-3">
                      <div className="mb-3 flex items-center justify-between px-1">
                        <span className="text-sm font-semibold text-ink">{col.label}</span>
                        <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-ink-muted">{cards.length}</span>
                      </div>
                      <div className="space-y-2">
                        {cards.map((t) => (
                          <button key={t.id} type="button" onClick={() => setDetailId(t.id)}
                            className="w-full rounded-xl border border-line bg-white p-3 text-left shadow-sm transition-shadow hover:shadow-card">
                            <p className="font-mono text-[11px] text-ink-faint">{taskCodeLabel(t)}</p>
                            <p className="mt-0.5 line-clamp-2 text-sm text-ink">{t.task_name}</p>
                            <div className="mt-2 flex items-center justify-between">
                              <span className="truncate text-xs text-ink-muted">{t.assignee_name}</span>
                              <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium', TASK_PRIORITY_BADGE[t.priority])}>{TASK_PRIORITY_LABELS[t.priority]}</span>
                            </div>
                          </button>
                        ))}
                        {cards.length === 0 && <p className="px-1 py-2 text-xs text-ink-faint">—</p>}
                      </div>
                    </div>
                  )
                })}
              </div>
            )
          )}

          {(tab === 'list' || tab === 'backlog' || tab === 'review' || tab === 'completed') && (
            <TaskRowList items={filtered} onOpen={setDetailId} />
          )}

          {tab === 'timeline' && (
            filtered.filter((t) => t.due_date).length === 0
              ? <Card><EmptyState icon={ListChecks} title="No dated tasks" description="Tasks need a due date to appear on the timeline." /></Card>
              : (
                <Card className="p-5">
                  <ol className="relative space-y-4 border-l border-line pl-5">
                    {[...filtered].filter((t) => t.due_date).sort((a, b) => (a.due_date! < b.due_date! ? -1 : 1)).map((t) => (
                      <li key={t.id} className="relative">
                        <span className="absolute -left-[22px] top-1.5 h-2.5 w-2.5 rounded-full bg-brand-500" />
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-medium text-ink-muted">{t.due_date}</span>
                          <TaskStatusBadge status={t.status} />
                          <button type="button" onClick={() => setDetailId(t.id)} className="text-sm text-ink hover:text-brand-700">{t.task_name}</button>
                          <span className="text-xs text-ink-faint">· {t.assignee_name}</span>
                        </div>
                      </li>
                    ))}
                  </ol>
                </Card>
              )
          )}

          {tab === 'calendar' && (() => {
            const year = monthCursor.getFullYear(); const month = monthCursor.getMonth()
            const firstDow = new Date(year, month, 1).getDay()
            const days = new Date(year, month + 1, 0).getDate()
            const byDay = new Map<number, Task[]>()
            filtered.forEach((t) => {
              if (!t.due_date) return
              const d = new Date(t.due_date)
              if (d.getFullYear() === year && d.getMonth() === month) {
                const k = d.getDate(); byDay.set(k, [...(byDay.get(k) ?? []), t])
              }
            })
            const cells: (number | null)[] = [...Array(firstDow).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)]
            const monthName = monthCursor.toLocaleString('default', { month: 'long', year: 'numeric' })
            return (
              <Card className="p-5">
                <div className="mb-4 flex items-center justify-between">
                  <h3 className="text-base font-semibold text-ink">{monthName}</h3>
                  <div className="flex items-center gap-1">
                    <button type="button" onClick={() => setMonthCursor(new Date(year, month - 1, 1))} className="rounded-lg p-1.5 text-ink-muted hover:bg-slate-100"><ChevronLeft size={16} /></button>
                    <button type="button" onClick={() => setMonthCursor(new Date(year, month + 1, 1))} className="rounded-lg p-1.5 text-ink-muted hover:bg-slate-100"><ChevronRight size={16} /></button>
                  </div>
                </div>
                <div className="grid grid-cols-7 gap-1 text-center text-xs font-medium text-ink-faint">
                  {WEEKDAYS.map((d) => <div key={d} className="py-1">{d}</div>)}
                </div>
                <div className="mt-1 grid grid-cols-7 gap-1">
                  {cells.map((day, i) => (
                    <div key={i} className={cn('min-h-[84px] rounded-lg border border-line/70 p-1.5', day ? 'bg-white' : 'bg-slate-50/50')}>
                      {day && <p className="text-xs font-medium text-ink-muted">{day}</p>}
                      <div className="mt-1 space-y-1">
                        {(byDay.get(day ?? -1) ?? []).slice(0, 3).map((t) => (
                          <button key={t.id} type="button" onClick={() => setDetailId(t.id)}
                            className="block w-full truncate rounded bg-brand-50 px-1.5 py-0.5 text-left text-[11px] text-brand-700 hover:bg-brand-100">{t.task_name}</button>
                        ))}
                        {(byDay.get(day ?? -1)?.length ?? 0) > 3 && <p className="px-1 text-[11px] text-ink-faint">+{(byDay.get(day ?? -1)!.length - 3)} more</p>}
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            )
          })()}
        </>
      )}

      {detailId && (
        <TaskDetailModal taskId={detailId} onClose={() => setDetailId(null)} onChanged={refresh}
          onEdit={(t) => { setDetailId(null); setEditing(t) }} />
      )}
      {editing && <TaskFormModal task={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh() }} />}
    </div>
  )
}
