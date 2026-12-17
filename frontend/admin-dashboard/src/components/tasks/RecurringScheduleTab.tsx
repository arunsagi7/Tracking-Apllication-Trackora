import { useMemo, useState } from 'react'
import { CalendarDays, Pencil, Square, X } from 'lucide-react'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { useAuthStore } from '@/stores/authStore'
import { toUserMessage } from '@/utils/apiError'
import { cn } from '@/utils/cn'
import type { RecurringTaskDefinition, WorkspaceScope } from '@/types/task'

// Backend weekdays: 0 = Monday ... 6 = Sunday (Python date.weekday()).
const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const UPCOMING_DAYS = 14

function isoDay(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** Python weekday (Mon=0) of a local date. */
function pyWeekday(d: Date): number {
  return (d.getDay() + 6) % 7
}

/** The next scheduled dates of a rule, including dates that were skipped (shown struck through). */
function upcomingDates(rule: RecurringTaskDefinition, from: Date): { day: string; skipped: boolean }[] {
  const out: { day: string; skipped: boolean }[] = []
  const excluded = new Set(rule.excluded_dates)
  for (let i = 0; i < UPCOMING_DAYS; i++) {
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i)
    const day = isoDay(d)
    if (day < rule.start_date) continue
    if (rule.end_date && day > rule.end_date) break
    if (!rule.weekdays.includes(pyWeekday(d))) continue
    out.push({ day, skipped: excluded.has(day) })
  }
  return out
}

function shortDate(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
}

interface EditState {
  rule: RecurringTaskDefinition
  task_name: string
  allotted_time: string
  end_date: string
  weekdays: number[]
}

/**
 * HRMS "Schedule" tab of recurring mode: every repeating task in this workspace with its upcoming dates.
 * The rule's creator can skip or restore a date, edit the rule, or stop it.
 */
export function RecurringScheduleTab({
  scope,
  departmentId,
  projectName,
  onChanged,
}: {
  scope: WorkspaceScope
  departmentId?: string
  projectName?: string
  onChanged?: () => void
}) {
  const user = useAuthStore((s) => s.user)
  const rules = useRemote(`recurring-schedule-${scope}-${departmentId ?? ''}-${projectName ?? ''}`, () =>
    taskService.listRecurring({ scope, department_id: departmentId, project_name: projectName }),
  )
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [edit, setEdit] = useState<EditState | null>(null)
  const today = useMemo(() => new Date(), [])

  const isCreator = (rule: RecurringTaskDefinition) =>
    Boolean(user && (rule.created_by_user_id === user.id || user.role === 'SUPER_ADMIN'))

  const run = async (key: string, action: () => Promise<unknown>) => {
    setBusy(key)
    setError(null)
    try {
      await action()
      rules.reload()
      onChanged?.()
    } catch (err) {
      setError(toUserMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const saveEdit = async () => {
    if (!edit) return
    const hours = Number(edit.allotted_time)
    if (!edit.task_name.trim() || edit.weekdays.length === 0 || Number.isNaN(hours) || hours < 0) {
      setError('Enter a task name, at least one weekday and a valid number of hours.')
      return
    }
    await run(`edit-${edit.rule.id}`, () =>
      taskService.updateRecurring(edit.rule.id, {
        task_name: edit.task_name.trim(),
        allotted_time: hours,
        end_date: edit.end_date || null,
        weekdays: [...edit.weekdays].sort(),
      }),
    )
    setEdit(null)
  }

  const items = (rules.data ?? []).filter((rule) => rule.is_active)

  if (rules.loading && !rules.data) return <p className="px-6 py-10 text-center text-sm text-ink-muted">Loading schedule…</p>
  if (rules.error) return <p role="alert" className="px-6 py-10 text-center text-sm text-rose-600">{rules.error}</p>

  return (
    <div className="space-y-4">
      {error && <p role="alert" className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
      {items.length === 0 && (
        <p className="rounded-xl border border-dashed border-[#e2e8f0] px-6 py-12 text-center text-sm text-[#64748b]">
          No recurring tasks are scheduled here.
        </p>
      )}
      {items.map((rule) => {
        const dates = upcomingDates(rule, today)
        const mine = isCreator(rule)
        return (
          <section key={rule.id} className="rounded-xl border border-[#e2e8f0] bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="truncate text-[15px] font-bold text-[#172b4d]">{rule.task_name}</h3>
                <p className="mt-0.5 text-xs text-[#64748b]">
                  {rule.project_name || 'General Tasks'} · {Number(rule.allotted_time ?? 0).toFixed(2)}h · from {shortDate(rule.start_date)}
                  {rule.end_date ? ` to ${shortDate(rule.end_date)}` : ''}
                </p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {WEEKDAY_LABELS.map((label, index) => (
                    <span
                      key={label}
                      className={cn(
                        'rounded px-1.5 py-0.5 text-[10.5px] font-bold',
                        rule.weekdays.includes(index) ? 'bg-[#FDF2F8] text-[#D14E9A]' : 'bg-slate-50 text-slate-300',
                      )}
                    >
                      {label}
                    </span>
                  ))}
                </div>
              </div>
              {mine && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setEdit({
                        rule,
                        task_name: rule.task_name,
                        allotted_time: String(rule.allotted_time ?? 0),
                        end_date: rule.end_date ?? '',
                        weekdays: [...rule.weekdays],
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-[#f2c9e0] px-2.5 py-1.5 text-xs font-semibold text-[#D14E9A] hover:bg-[#FDF2F8]"
                  >
                    <Pencil size={13} aria-hidden /> Edit
                  </button>
                  <button
                    type="button"
                    disabled={busy === `stop-${rule.id}`}
                    onClick={() => {
                      if (window.confirm('Stop this recurring task? No new occurrences will be created.')) {
                        void run(`stop-${rule.id}`, () => taskService.stopRecurring(rule.id))
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-rose-200 px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                  >
                    <Square size={12} aria-hidden /> Stop
                  </button>
                </div>
              )}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {dates.length === 0 && <span className="text-xs text-[#94a3b8]">Nothing scheduled in the next {UPCOMING_DAYS} days.</span>}
              {dates.map(({ day, skipped }) => (
                <button
                  key={day}
                  type="button"
                  disabled={!mine || busy === `${rule.id}-${day}`}
                  title={mine ? (skipped ? 'Restore this date' : 'Skip this date') : undefined}
                  aria-label={`${shortDate(day)}${skipped ? ' (skipped)' : ''}${mine ? (skipped ? ', restore this date' : ', skip this date') : ''}`}
                  onClick={() => void run(`${rule.id}-${day}`, () => taskService.toggleRecurringDate(rule.id, day))}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors',
                    skipped
                      ? 'border-slate-200 bg-slate-50 text-slate-400 line-through'
                      : 'border-[#bbf7d0] bg-[#f0fdf4] text-[#15803d]',
                    mine ? 'cursor-pointer hover:border-[#D14E9A]' : 'cursor-default',
                  )}
                >
                  <CalendarDays size={12} aria-hidden /> {shortDate(day)}
                </button>
              ))}
            </div>
          </section>
        )
      })}

      {edit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4" role="dialog" aria-modal="true" aria-label="Edit recurring task">
          <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-bold text-[#172b4d]">Edit recurring task</h2>
              <button type="button" aria-label="Close" onClick={() => setEdit(null)} className="rounded p-1 text-[#64748b] hover:bg-slate-100">
                <X size={16} />
              </button>
            </div>
            <label className="mb-1 block text-xs font-semibold text-[#44546f]" htmlFor="rec-name">Task name</label>
            <input id="rec-name" value={edit.task_name} onChange={(e) => setEdit({ ...edit, task_name: e.target.value })} className="mb-3 h-9 w-full rounded-lg border border-[#dfe1e6] px-3 text-sm outline-none focus:border-[#D14E9A]" />
            <div className="mb-3 grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#44546f]" htmlFor="rec-hours">Allotted hours</label>
                <input id="rec-hours" type="number" min={0} step={0.25} value={edit.allotted_time} onChange={(e) => setEdit({ ...edit, allotted_time: e.target.value })} className="h-9 w-full rounded-lg border border-[#dfe1e6] px-3 text-sm outline-none focus:border-[#D14E9A]" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#44546f]" htmlFor="rec-end">End date</label>
                <input id="rec-end" type="date" value={edit.end_date} min={edit.rule.start_date} onChange={(e) => setEdit({ ...edit, end_date: e.target.value })} className="h-9 w-full rounded-lg border border-[#dfe1e6] px-3 text-sm outline-none focus:border-[#D14E9A]" />
              </div>
            </div>
            <p className="mb-1 text-xs font-semibold text-[#44546f]">Repeat on</p>
            <div className="mb-4 flex flex-wrap gap-1.5">
              {WEEKDAY_LABELS.map((label, index) => {
                const on = edit.weekdays.includes(index)
                return (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      setEdit({ ...edit, weekdays: on ? edit.weekdays.filter((d) => d !== index) : [...edit.weekdays, index] })
                    }
                    className={cn('rounded-md px-2.5 py-1 text-xs font-semibold', on ? 'bg-[#D14E9A] text-white' : 'bg-slate-100 text-[#44546f]')}
                  >
                    {label}
                  </button>
                )
              })}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEdit(null)} className="rounded-lg px-3 py-2 text-sm font-semibold text-[#44546f] hover:bg-slate-100">Cancel</button>
              <button type="button" disabled={busy === `edit-${edit.rule.id}`} onClick={() => void saveEdit()} className="rounded-lg bg-[#D14E9A] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Save</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
