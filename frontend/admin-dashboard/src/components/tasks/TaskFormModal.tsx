import { type FormEvent, useState } from 'react'
import { Button } from '@/components/common/Button'
import { Modal } from '@/components/common/Modal'
import { useRemote } from '@/hooks/useRemote'
import { employeeService } from '@/services/employeeService'
import { taskService } from '@/services/taskService'
import { toUserMessage } from '@/utils/apiError'
import type { Task, TaskCreateInput, TaskPriority } from '@/types/task'

const INPUT =
  'w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100'
const LABEL = 'mb-1 block text-xs font-medium text-ink-muted'
const PRIORITIES: TaskPriority[] = ['LOW', 'MEDIUM', 'HIGH']

interface Props {
  task?: Task
  /** Pre-filled values for a new task (e.g. the project of the Trello column it was added from). */
  defaults?: { project_name?: string }
  onClose: () => void
  onSaved: (task: Task) => void
}

export function TaskFormModal({ task, defaults, onClose, onSaved }: Props) {
  const editing = Boolean(task)
  const employees = useRemote('task-assignees', () =>
    employeeService.list({ page: 1, page_size: 100 }),
    true,
    { live: false },
  )
  const [form, setForm] = useState({
    task_name: task?.task_name ?? '',
    assigned_to_employee_id: task?.assigned_to_employee_id ?? '',
    project_name: task?.project_name ?? defaults?.project_name ?? '',
    task_details: task?.task_details ?? '',
    priority: task?.priority ?? ('MEDIUM' as TaskPriority),
    start_date: task?.start_date ?? '',
    due_date: task?.due_date ?? '',
    due_time: task?.due_time ? task.due_time.slice(0, 5) : '',
    allotted_time: task?.allotted_time != null ? String(task.allotted_time) : '',
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!form.task_name.trim()) return setError('Please enter a task name.')
    if (!form.assigned_to_employee_id) return setError('Please choose an assignee.')
    if (form.start_date && form.due_date && form.due_date < form.start_date) return setError('The due date cannot be before the start date.')

    const payload: TaskCreateInput = {
      task_name: form.task_name,
      assigned_to_employee_id: form.assigned_to_employee_id,
      project_name: form.project_name,
      task_details: form.task_details,
      priority: form.priority,
      start_date: form.start_date || null,
      due_date: form.due_date || null,
      due_time: form.due_time || null,
      allotted_time: form.allotted_time ? Number(form.allotted_time) : null,
    }
    setBusy(true)
    try {
      const saved = editing
        ? await taskService.update(task!.id, payload)
        : await taskService.create(payload)
      onSaved(saved)
    } catch (err) {
      setError(toUserMessage(err))
      setBusy(false)
    }
  }

  const options = (employees.data?.items ?? []).filter((e) => e.employment_status !== 'INACTIVE')

  return (
    <Modal title={editing ? 'Edit task' : 'New task'} onClose={onClose} busy={busy}>
      <form className="space-y-4 px-6 py-5" onSubmit={(e) => void submit(e)}>
        <div>
          <label className={LABEL} htmlFor="t-name">Task name</label>
          <input id="t-name" className={INPUT} value={form.task_name} maxLength={255} onChange={(e) => set({ task_name: e.target.value })} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className={LABEL} htmlFor="t-assignee">Assignee</label>
            <select id="t-assignee" className={INPUT} value={form.assigned_to_employee_id} onChange={(e) => set({ assigned_to_employee_id: e.target.value })}>
              <option value="">Select an employee…</option>
              {options.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.first_name}{e.last_name ? ` ${e.last_name}` : ''} ({e.employee_code})
                </option>
              ))}
            </select>
            {employees.error && <p className="mt-1 text-xs text-rose-600">{employees.error}</p>}
          </div>
          <div>
            <label className={LABEL} htmlFor="t-project">Project (optional)</label>
            <input id="t-project" className={INPUT} value={form.project_name} maxLength={255} onChange={(e) => set({ project_name: e.target.value })} />
          </div>
        </div>
        <div>
          <label className={LABEL} htmlFor="t-details">Details (optional)</label>
          <textarea id="t-details" rows={3} className={INPUT} value={form.task_details} maxLength={5000} onChange={(e) => set({ task_details: e.target.value })} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className={LABEL} htmlFor="t-priority">Priority</label>
            <select id="t-priority" className={INPUT} value={form.priority} onChange={(e) => set({ priority: e.target.value as TaskPriority })}>
              {PRIORITIES.map((p) => <option key={p} value={p}>{p[0] + p.slice(1).toLowerCase()}</option>)}
            </select>
          </div>
          <div>
            <label className={LABEL} htmlFor="t-allotted">Allotted hours</label>
            <input id="t-allotted" type="number" min="0" step="0.25" className={INPUT} value={form.allotted_time} onChange={(e) => set({ allotted_time: e.target.value })} />
          </div>
          <div>
            <label className={LABEL} htmlFor="t-start">Start date</label>
            <input id="t-start" type="date" className={INPUT} value={form.start_date ?? ''} onChange={(e) => set({ start_date: e.target.value })} />
          </div>
          <div>
            <label className={LABEL} htmlFor="t-due">Due date</label>
            <input id="t-due" type="date" className={INPUT} value={form.due_date ?? ''} onChange={(e) => set({ due_date: e.target.value })} />
          </div>
          <div>
            <label className={LABEL} htmlFor="t-duetime">Due time</label>
            <input id="t-duetime" type="time" className={INPUT} value={form.due_time ?? ''} onChange={(e) => set({ due_time: e.target.value })} />
          </div>
        </div>
        {error && <p className="text-sm text-rose-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Create task'}</Button>
        </div>
      </form>
    </Modal>
  )
}
