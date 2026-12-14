import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Filter,
  ListFilter,
  Minus,
  Plus,
  RefreshCw,
  Search,
  X,
  Zap,
} from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { avatarColorFor, avatarInitials, type HrmsGroupBy, type ReporterOption } from '@/components/tasks/HrmsBoardTable'
import { cn } from '@/utils/cn'
import { taskCodeLabel, TASK_PRIORITY_LABELS, TASK_STATUS_LABELS } from '@/utils/task'
import type { ProjectSummary, Task, TaskPriority, TaskQuality, TaskStatus } from '@/types/task'

const PRIORITY_ORDER: TaskPriority[] = ['HIGH', 'MEDIUM', 'LOW']
const QUALITY_LABELS: Record<TaskQuality, string> = {
  EXCELLENT: 'Excellent',
  GOOD: 'Good',
  NEEDS_IMPROVEMENT: 'Needs improvement',
  REWORK_NEEDED: 'Rework needed',
  REJECTED: 'Rejected',
}
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export const BOARD_KANBAN_COLUMNS: { label: string; statuses: TaskStatus[]; color: string }[] = [
  { label: 'TO DO', statuses: ['NOT_STARTED'], color: '#cbd5e1' },
  { label: 'IN PROGRESS', statuses: ['IN_PROGRESS'], color: '#0284c7' },
  { label: 'PAUSED', statuses: ['PAUSED', 'ON_HOLD'], color: '#f59e0b' },
  { label: 'SUBMITTED', statuses: ['SUBMITTED', 'RESUBMITTED'], color: '#8b5cf6' },
  { label: 'REWORK', statuses: ['REWORK_NEEDED'], color: '#ef4444' },
  { label: 'DONE', statuses: ['COMPLETED'], color: '#10b981' },
  { label: 'CANCELLED', statuses: ['CANCELLED'], color: '#64748b' },
]

export function BoardStatCard({
  label,
  value,
  tone,
}: {
  label: string
  value: string
  tone: 'slate' | 'green' | 'blue' | 'purple'
}) {
  const styles = {
    slate: { background: '#f7f9fc', border: '#dbe3ef', label: '#64748b', value: '#172033' },
    green: { background: '#f0fdf4', border: '#a7f3c4', label: '#15803d', value: '#16a34a' },
    blue: { background: '#eff6ff', border: '#b7d4ff', label: '#1d4ed8', value: '#2563eb' },
    purple: { background: '#faf5ff', border: '#e5c9ff', label: '#7e22ce', value: '#7c3aed' },
  }[tone]
  return (
    <section
      className="rounded-2xl border px-6 py-5 shadow-none"
      style={{ backgroundColor: styles.background, borderColor: styles.border }}
    >
      <p className="text-sm font-semibold" style={{ color: styles.label }}>
        {label}
      </p>
      <p className="mt-1 text-3xl font-bold" style={{ color: styles.value }}>
        {value}
      </p>
    </section>
  )
}

function SummaryChartCard({
  title,
  subtitle,
  rows,
  kind,
  empty,
}: {
  title: string
  subtitle: string
  rows: { label: string; count: number }[]
  kind: 'status' | 'priority' | 'quality'
  empty: string
}) {
  const palette =
    kind === 'status'
      ? ['#16a34a', '#d9469b', '#d97706', '#f59e0b', '#94a3b8', '#64748b']
      : kind === 'priority'
        ? ['#f97316', '#6366f1', '#16a34a']
        : ['#0d9488', '#6366f1', '#f97316', '#94a3b8', '#d9469b']
  const dataWithColor = rows.map((row, index) => ({
    ...row,
    color: palette[index % palette.length],
  }))
  const nonZeroRows = dataWithColor.filter((row) => row.count > 0)
  const total = rows.reduce((sum, row) => sum + row.count, 0)

  return (
    <Card className="min-h-[360px] p-5">
      <h3 className="text-base font-bold text-ink">{title}</h3>
      <p className="mt-0.5 text-xs text-ink-muted">{subtitle}</p>
      {!total ? (
        <p className="grid min-h-[270px] place-items-center text-sm text-ink-faint">{empty}</p>
      ) : kind === 'priority' ? (
        <div className="mt-6 h-[270px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={dataWithColor} margin={{ top: 10, right: 12, left: -18, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="label"
                axisLine={{ stroke: '#cbd5e1' }}
                tickLine={false}
                tick={{ fill: '#64748b', fontSize: 12 }}
              />
              <YAxis
                allowDecimals={false}
                axisLine={false}
                tickLine={false}
                tick={{ fill: '#64748b', fontSize: 11 }}
              />
              <Tooltip
                cursor={{ fill: 'rgba(148, 163, 184, 0.18)' }}
                contentStyle={{
                  backgroundColor: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderRadius: '8px',
                  boxShadow: '0 8px 24px rgba(15, 23, 42, 0.12)',
                  fontSize: '12.5px',
                  color: '#172b4d',
                }}
                formatter={(value: unknown) => [String(value), 'Tasks']}
              />
              <Bar
                dataKey="count"
                name="Tasks"
                radius={[6, 6, 0, 0]}
                isAnimationActive
                animationDuration={650}
              >
                {dataWithColor.map((entry) => (
                  <Cell key={entry.label} fill={entry.color} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="flex min-h-[270px] flex-col items-center justify-center">
          <div className="h-[200px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={nonZeroRows}
                  dataKey="count"
                  nameKey="label"
                  cx="50%"
                  cy="50%"
                  innerRadius={52}
                  outerRadius={80}
                  paddingAngle={nonZeroRows.length > 1 ? 2 : 0}
                  stroke="#ffffff"
                  strokeWidth={2}
                  isAnimationActive
                  animationDuration={700}
                >
                  {nonZeroRows.map((entry) => (
                    <Cell key={entry.label} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    border: '1px solid #e2e8f0',
                    borderRadius: '8px',
                    boxShadow: '0 8px 24px rgba(15, 23, 42, 0.12)',
                    fontSize: '12.5px',
                    color: '#172b4d',
                  }}
                  formatter={(value: unknown, name: unknown) => [`${String(name)} : ${String(value)}`, '']}
                  labelFormatter={() => ''}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-3 flex flex-wrap justify-center gap-x-4 gap-y-2">
            {nonZeroRows.map((row) => (
              <span key={row.label} className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
                <i
                  className="h-2.5 w-2.5 rounded-sm"
                  style={{ backgroundColor: row.color }}
                />
                {row.label}
              </span>
            ))}
          </div>
        </div>
      )}
    </Card>
  )
}

export function buildSummaryFromTasks(tasks: Task[]): ProjectSummary {
  const total = tasks.length
  const backlog = tasks.filter((t) => ['NOT_STARTED', 'ON_HOLD'].includes(t.status)).length
  const completed = tasks.filter((t) => t.status === 'COMPLETED').length
  const in_review = tasks.filter((t) => ['SUBMITTED', 'RESUBMITTED'].includes(t.status)).length
  const cancelled = tasks.filter((t) => t.status === 'CANCELLED').length
  const active = tasks.filter((t) =>
    ['IN_PROGRESS', 'PAUSED', 'REWORK_NEEDED'].includes(t.status),
  ).length
  const total_hours = tasks.reduce((sum, t) => sum + Number(t.total_time_taken || 0), 0)
  const allotted_hours = tasks.reduce((sum, t) => sum + Number(t.allotted_time || 0), 0)
  const statusMap = new Map<TaskStatus, number>()
  const prioMap = new Map<TaskPriority, number>()
  const qualMap = new Map<TaskQuality, number>()
  for (const t of tasks) {
    statusMap.set(t.status, (statusMap.get(t.status) ?? 0) + 1)
    prioMap.set(t.priority, (prioMap.get(t.priority) ?? 0) + 1)
    if (t.quality_of_task) {
      qualMap.set(t.quality_of_task, (qualMap.get(t.quality_of_task) ?? 0) + 1)
    }
  }
  return {
    total,
    backlog,
    active,
    in_review,
    completed,
    cancelled,
    completion_percentage: total ? Math.round((completed / total) * 100) : 0,
    total_hours,
    allotted_hours,
    by_status: Array.from(statusMap, ([status, count]) => ({ status, count })),
    by_priority: Array.from(prioMap, ([priority, count]) => ({ priority, count })),
    by_quality: Array.from(qualMap, ([quality, count]) => ({ quality, count })),
  }
}

export function BoardSummarySection({
  summary,
  heading,
  subtitle,
}: {
  summary: ProjectSummary
  heading?: string
  subtitle?: string
}) {
  return (
    <div className="space-y-6">
      {heading && (
        <div>
          <h2 className="text-base font-bold text-[#172b4d]">{heading}</h2>
          {subtitle && <p className="text-xs text-[#626f86]">{subtitle}</p>}
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <BoardStatCard label="Total Work Items" value={String(summary.total)} tone="slate" />
        <BoardStatCard label="Completed Items" value={String(summary.completed)} tone="green" />
        <BoardStatCard label="Active In-Flight" value={String(summary.active)} tone="blue" />
        <BoardStatCard label="Completion Percentage" value={`${summary.completion_percentage}%`} tone="purple" />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <SummaryChartCard
          title="Status breakdown"
          subtitle="Current work item status across the team."
          kind="status"
          rows={summary.by_status.map((r) => ({ label: TASK_STATUS_LABELS[r.status], count: r.count }))}
          empty="No tasks to summarize yet."
        />
        <SummaryChartCard
          title="Priority distribution"
          subtitle="Task count by priority for the same scope."
          kind="priority"
          rows={PRIORITY_ORDER.map((p) => ({
            label: TASK_PRIORITY_LABELS[p],
            count: summary.by_priority.find((r) => r.priority === p)?.count ?? 0,
          }))}
          empty="No tasks to summarize yet."
        />
        <SummaryChartCard
          title="Quality rating distribution"
          subtitle="Admin review ratings for the same scope."
          kind="quality"
          rows={summary.by_quality.map((r) => ({ label: QUALITY_LABELS[r.quality], count: r.count }))}
          empty="No rated tasks in this scope yet."
        />
      </div>
    </div>
  )
}

export function BoardKanbanView({
  items,
  onOpen,
  emptyDescription = 'Assign tasks to populate the board.',
}: {
  items: Task[]
  onOpen: (id: string) => void
  emptyDescription?: string
}) {
  return (
    <>
    {items.length === 0 && <p className="mb-3 text-sm text-[#64748b]">{emptyDescription}</p>}
    <div className="task-form-typography flex gap-4 overflow-x-auto pb-4">
      {BOARD_KANBAN_COLUMNS.map((col) => {
        const cards = items.filter((task) => col.statuses.includes(task.status))
        return (
          <div
            key={col.label}
            className="min-h-[470px] w-[288px] shrink-0 rounded-xl border-t-[3px] bg-[#f3f4f6] p-3"
            style={{ borderTopColor: col.color }}
          >
            <div className="mb-3 flex items-center justify-between px-1.5 py-1">
              <span className="text-[13px] font-bold text-[#64748b]">{col.label}</span>
              <span className="rounded-full bg-[#e2e8f0] px-2.5 py-0.5 text-xs font-bold text-[#475569]">
                {cards.length}
              </span>
            </div>
            <div className="space-y-2.5">
              {cards.map((task) => (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => onOpen(task.id)}
                  className="w-full rounded-lg border border-[#dbe1e8] bg-white p-3 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
                >
                  <p className="line-clamp-3 min-h-[3.5rem] text-[13px] font-medium leading-[18px] text-[#172b4d]">
                    {task.task_name}
                  </p>
                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-medium">
                      <Zap size={13} className="text-orange-500" aria-hidden />
                      <span className="text-blue-600">{taskCodeLabel(task)}</span>
                      <span
                        className={cn(
                          'inline-flex items-center gap-1',
                          task.priority === 'HIGH'
                            ? 'text-red-600'
                            : task.priority === 'MEDIUM'
                              ? 'text-amber-600'
                              : 'text-blue-600',
                        )}
                      >
                        {task.priority === 'HIGH' ? (
                          <ArrowUp size={13} />
                        ) : task.priority === 'LOW' ? (
                          <ArrowDown size={13} />
                        ) : (
                          <Minus size={13} />
                        )}{' '}
                        {TASK_PRIORITY_LABELS[task.priority]}
                      </span>
                    </div>
                    {task.assignee_name && (
                      <span
                        title={task.assignee_name}
                        style={{ backgroundColor: avatarColorFor(task.assignee_name) }}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white"
                      >
                        {avatarInitials(task.assignee_name)}
                      </span>
                    )}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )
      })}
    </div>
    </>
  )
}

export function BoardCalendarView({
  items,
  monthCursor,
  onChangeMonth,
  onOpen,
}: {
  items: Task[]
  monthCursor: Date
  onChangeMonth: (next: Date) => void
  onOpen: (id: string) => void
}) {
  const year = monthCursor.getFullYear()
  const month = monthCursor.getMonth()
  const firstDow = new Date(year, month, 1).getDay()
  const days = new Date(year, month + 1, 0).getDate()
  const byDay = useMemo(() => {
    const map = new Map<number, Task[]>()
    for (const t of items) {
      if (!t.due_date) continue
      const d = new Date(`${t.due_date}T12:00:00`)
      if (d.getFullYear() === year && d.getMonth() === month) {
        const k = d.getDate()
        map.set(k, [...(map.get(k) ?? []), t])
      }
    }
    return map
  }, [items, year, month])
  const cells: (number | null)[] = [
    ...Array<null>(firstDow).fill(null),
    ...Array.from({ length: days }, (_, i) => i + 1),
  ]
  const monthName = monthCursor.toLocaleString('default', { month: 'long', year: 'numeric' })

  return (
    <Card className="p-5">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-base font-semibold text-ink">{monthName}</h3>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Previous month"
            onClick={() => onChangeMonth(new Date(year, month - 1, 1))}
            className="rounded-lg p-1.5 text-ink-muted hover:bg-slate-100"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            aria-label="Next month"
            onClick={() => onChangeMonth(new Date(year, month + 1, 1))}
            className="rounded-lg p-1.5 text-ink-muted hover:bg-slate-100"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs font-medium text-ink-faint">
        {WEEKDAYS.map((d) => (
          <div key={d} className="py-1">
            {d}
          </div>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {cells.map((day, i) => (
          <div
            key={i}
            className={cn(
              'min-h-[84px] rounded-lg border border-line/70 p-1.5',
              day ? 'bg-white' : 'bg-slate-50/50',
            )}
          >
            {day && <p className="text-xs font-medium text-ink-muted">{day}</p>}
            <div className="mt-1 space-y-1">
              {(byDay.get(day ?? -1) ?? []).slice(0, 3).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onOpen(t.id)}
                  className="block w-full truncate rounded bg-brand-50 px-1.5 py-0.5 text-left text-[11px] text-brand-700 hover:bg-brand-100"
                >
                  {t.task_name}
                </button>
              ))}
              {(byDay.get(day ?? -1)?.length ?? 0) > 3 && (
                <p className="px-1 text-[11px] text-ink-faint">+{byDay.get(day ?? -1)!.length - 3} more</p>
              )}
            </div>
          </div>
        ))}
      </div>
    </Card>
  )
}

export function BoardToolbar({
  query,
  onQueryChange,
  assignees,
  assignee,
  onAssigneeChange,
  showAssigneeChips = true,
  reporters,
  filterReporter,
  onFilterReporterChange,
  filterPriority,
  onFilterPriorityChange,
  filterStatus,
  onFilterStatusChange,
  groupBy,
  onGroupByChange,
  showCreateButton = false,
  onCreateClick,
  showSummaryScope = false,
  refreshing = false,
  onRefresh,
  myDisplayName = 'Admin',
  hasCurrentUser = false,
  showReporterFilter = true,
}: {
  query: string
  onQueryChange: (value: string) => void
  assignees: { id: string; name: string }[]
  assignee: string
  onAssigneeChange: (id: string) => void
  showAssigneeChips?: boolean
  reporters: ReporterOption[]
  filterReporter: string
  onFilterReporterChange: (value: string) => void
  filterPriority: TaskPriority | 'ALL'
  onFilterPriorityChange: (value: TaskPriority | 'ALL') => void
  filterStatus: TaskStatus | 'ALL'
  onFilterStatusChange: (value: TaskStatus | 'ALL') => void
  groupBy: HrmsGroupBy
  onGroupByChange: (value: HrmsGroupBy) => void
  showCreateButton?: boolean
  onCreateClick?: () => void
  showSummaryScope?: boolean
  refreshing?: boolean
  onRefresh: () => void
  myDisplayName?: string
  hasCurrentUser?: boolean
  showReporterFilter?: boolean
}) {
  const [filterOpen, setFilterOpen] = useState(false)
  const [groupOpen, setGroupOpen] = useState(false)
  const filterPopoverRef = useRef<HTMLDivElement | null>(null)
  const groupPopoverRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!filterOpen && !groupOpen) return
    const onPointerDown = (e: MouseEvent) => {
      if (filterPopoverRef.current && !filterPopoverRef.current.contains(e.target as Node)) setFilterOpen(false)
      if (groupPopoverRef.current && !groupPopoverRef.current.contains(e.target as Node)) setGroupOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFilterOpen(false)
        setGroupOpen(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [filterOpen, groupOpen])

  const activeReporterLabel = useMemo(() => {
    if (filterReporter === 'ALL') return null
    if (filterReporter === 'MINE') {
      const me = reporters.find((r) => r.isMe)
      return `Reported by ${me?.name ?? myDisplayName} (me)`
    }
    const found = reporters.find((r) => r.id === filterReporter)
    return found ? `Reported by ${found.name}${found.isMe ? ' (me)' : ''}` : 'Filtered'
  }, [filterReporter, reporters, myDisplayName])

  const hasActiveFilters = filterReporter !== 'ALL' || filterPriority !== 'ALL' || filterStatus !== 'ALL'

  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5">
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative w-64 sm:w-72">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint" aria-hidden />
          <input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Search task, ID, assignee, reporter..."
            className="w-full rounded-full border border-[#dfe1e6] bg-white py-1.5 pl-9 pr-3 text-sm text-ink placeholder:text-ink-faint focus:border-[#0c66e4] focus:outline-none"
          />
        </div>

        {showAssigneeChips && assignees.length > 0 && (
          <div className="flex items-center gap-1.5" aria-label="Filter by team member">
            {assignees.map(({ id, name }) => {
              const active = assignee === id
              return (
                <button
                  key={id}
                  type="button"
                  title={name}
                  aria-label={`Filter tasks for ${name}`}
                  onClick={() => onAssigneeChange(assignee === id ? 'ALL' : id)}
                  style={{ backgroundColor: avatarColorFor(name) }}
                  className={cn(
                    'flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold text-white transition',
                    active ? 'ring-2 ring-[#D14E9A] ring-offset-2' : 'opacity-90 hover:opacity-100',
                  )}
                >
                  {avatarInitials(name)}
                </button>
              )
            })}
            {assignee !== 'ALL' && (
              <button
                type="button"
                title="Show all assignees"
                aria-label="Clear assignee filter"
                onClick={() => onAssigneeChange('ALL')}
                className="flex h-7 w-7 items-center justify-center rounded-full border border-[#dfe1e6] bg-white text-[#626f86] hover:bg-slate-100"
              >
                <X size={13} aria-hidden />
              </button>
            )}
          </div>
        )}

        <div ref={filterPopoverRef} className="relative">
          <button
            type="button"
            onClick={() => setFilterOpen((open) => !open)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-[13px] font-medium transition',
              hasActiveFilters
                ? 'border-[#0284c7] bg-[#e0f2fe] text-[#0284c7]'
                : 'border-[#dfe1e6] bg-white text-[#44546f] hover:bg-slate-50',
            )}
          >
            <Filter size={13} aria-hidden />
            <span>{activeReporterLabel || 'Filter'}</span>
          </button>
          {filterOpen && (
            <div className="absolute left-0 top-10 z-30 w-64 space-y-3 rounded-xl border border-[#dfe1e6] bg-white p-4 shadow-[0_12px_32px_rgba(9,30,66,0.16)]">
              <p className="text-sm font-bold text-[#172b4d]">Filter Tasks</p>
              {showReporterFilter && (
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-[#626f86]">
                  Reporter
                  <select
                    aria-label="Filter by reporter"
                    value={filterReporter}
                    onChange={(e) => onFilterReporterChange(e.target.value)}
                    className="mt-1 block w-full rounded-lg border border-[#F3C5E0] bg-white px-2.5 py-1.5 text-sm font-normal normal-case text-[#172b4d]"
                  >
                    <option value="ALL">All Reporters</option>
                    {hasCurrentUser && <option value="MINE">Reported by me ({myDisplayName})</option>}
                    {Array.from(
                      new Map(
                        reporters
                          .filter((rep) => !rep.isMe)
                          .map((rep) => [rep.id, rep]),
                      ).values(),
                    ).map((rep) => (
                      <option key={rep.id} value={rep.id}>
                        {rep.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-[#626f86]">
                Priority
                <select
                  aria-label="Filter by priority"
                  value={filterPriority}
                  onChange={(e) => onFilterPriorityChange(e.target.value as TaskPriority | 'ALL')}
                  className="mt-1 block w-full rounded-lg border border-[#F3C5E0] bg-white px-2.5 py-1.5 text-sm font-normal normal-case text-[#172b4d]"
                >
                  <option value="ALL">All Priorities</option>
                  {PRIORITY_ORDER.map((value) => (
                    <option key={value} value={value}>
                      {TASK_PRIORITY_LABELS[value]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-[#626f86]">
                Status
                <select
                  aria-label="Filter by status"
                  value={filterStatus}
                  onChange={(e) => onFilterStatusChange(e.target.value as TaskStatus | 'ALL')}
                  className="mt-1 block w-full rounded-lg border border-[#F3C5E0] bg-white px-2.5 py-1.5 text-sm font-normal normal-case text-[#172b4d]"
                >
                  <option value="ALL">All Statuses</option>
                  {Object.entries(TASK_STATUS_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                onClick={() => {
                  onFilterReporterChange('ALL')
                  onFilterPriorityChange('ALL')
                  onFilterStatusChange('ALL')
                  onAssigneeChange('ALL')
                }}
                className="text-xs font-medium text-[#0c66e4] hover:underline"
              >
                Reset filters
              </button>
            </div>
          )}
        </div>

        <div ref={groupPopoverRef} className="relative">
          <button
            type="button"
            aria-label="Group tasks"
            onClick={() => setGroupOpen((open) => !open)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-[13px] font-medium transition',
              groupBy !== 'none'
                ? 'border-[#7c3aed] bg-[#f5f3ff] text-[#7c3aed]'
                : 'border-[#dfe1e6] bg-white text-[#44546f] hover:bg-slate-50',
            )}
          >
            <ListFilter size={13} aria-hidden />
            <span>Group{groupBy !== 'none' ? `: ${groupBy}` : ''}</span>
          </button>
          {groupOpen && (
            <div className="absolute left-0 top-10 z-30 w-44 rounded-lg border border-[#dfe1e6] bg-white py-1 shadow-[0_10px_28px_rgba(9,30,66,0.14)]">
              {(
                [
                  { key: 'none', label: 'None' },
                  { key: 'status', label: 'Group by Status' },
                  { key: 'assignee', label: 'Group by Assignee' },
                  { key: 'priority', label: 'Group by Priority' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => {
                    onGroupByChange(opt.key)
                    setGroupOpen(false)
                  }}
                  className={cn(
                    'block w-full px-3 py-1.5 text-left text-[13px] text-[#172b4d] hover:bg-[#f1f5f9]',
                    groupBy === opt.key && 'bg-[#f5f3ff] font-semibold text-[#7c3aed]',
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        {showSummaryScope && (
          <select
            aria-label="Summary team scope"
            value={assignee}
            onChange={(e) => onAssigneeChange(e.target.value)}
            className="rounded-lg border border-[#F3C5E0] bg-white px-3 py-1.5 text-sm text-ink outline-none"
          >
            <option value="ALL">All team members</option>
            {assignees.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        )}
        {showCreateButton && onCreateClick && (
          <Button variant="primary" className="bg-[#D14E9A] hover:bg-[#b83681]" onClick={onCreateClick}>
            <Plus size={15} aria-hidden /> Create Task
          </Button>
        )}
        <Button variant="secondary" onClick={onRefresh} aria-label="Refresh tasks">
          <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} aria-hidden />
        </Button>
      </div>
    </div>
  )
}
