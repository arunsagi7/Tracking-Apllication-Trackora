import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Plus, Trash2, X } from 'lucide-react'
import { useRemote } from '@/hooks/useRemote'
import { departmentService, employeeService } from '@/services/employeeService'
import { taskService } from '@/services/taskService'
import { toUserMessage } from '@/utils/apiError'
import type { TaskPriority, WorkspaceScope } from '@/types/task'

const MAX_SERIES = 20

interface SeriesDraft {
  task_name: string
  task_details: string
  assigned_to_employee_id: string
  priority: TaskPriority
  allotted_hours: string
  allotted_minutes: string
  start_date: string
  due_date: string
  due_time: string
}

const emptySeries = (): SeriesDraft => ({
  task_name: '',
  task_details: '',
  assigned_to_employee_id: '',
  priority: 'MEDIUM',
  allotted_hours: '0',
  allotted_minutes: '0',
  start_date: '',
  due_date: '',
  due_time: '',
})

const inputCls = 'h-9 w-full rounded-lg border border-[#dfe1e6] bg-white px-3 text-sm outline-none focus:border-[#D14E9A]'
const labelCls = 'mb-1 block text-[11px] font-semibold text-[#44546f]'

/**
 * HRMS "Create Inter-Team Workflow": an ordered list of series, each assigned to one person (any
 * department). Only series 1 starts active; submitting a series unlocks the next one.
 */
export function InterTeamCreateModal({
  departmentId,
  scope = 'mine',
  teamLead = null,
  peopleDepartmentId,
  onClose,
  onCreated,
}: {
  /** The workflow's home department; when missing (an admin without a department) the form asks for one. */
  departmentId?: string | null
  scope?: WorkspaceScope
  /** HRMS: a team lead's own/team workflow may only use themselves and their direct reports. */
  teamLead?: { userId: string; employeeId: string | null } | null
  /** Department board: a team lead may pick anyone in that department (HRMS department scope). */
  peopleDepartmentId?: string
  onClose: () => void
  onCreated: (message: string) => void
}) {
  const [projectName, setProjectName] = useState('')
  const [chosenDepartment, setChosenDepartment] = useState('')
  const departments = useRemote('inter-team-departments', () => departmentService.listAll().catch(() => taskService.departmentOptions()), !departmentId)
  const [series, setSeries] = useState<SeriesDraft[]>([emptySeries()])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const people = useRemote(`inter-team-people-${teamLead?.userId ?? 'all'}-${peopleDepartmentId ?? 'any'}`, async () => {
    const first = await employeeService.list({ page: 1, page_size: 100 })
    const records = [...first.items]
    for (let page = 2; page <= first.pages; page += 1) records.push(...(await employeeService.list({ page, page_size: 100 })).items)
    return records.filter(
      (employee) =>
        employee.employment_status === 'ACTIVE' &&
        (!teamLead || employee.id === teamLead.employeeId || employee.reports_to_user_id === teamLead.userId) &&
        (!peopleDepartmentId || employee.department_id === peopleDepartmentId),
    )
  })

  const patch = (index: number, values: Partial<SeriesDraft>) =>
    setSeries((current) => current.map((step, i) => (i === index ? { ...step, ...values } : step)))

  const submit = async () => {
    setError(null)
    const homeDepartment = departmentId || chosenDepartment
    if (!homeDepartment) return setError('Choose the department this workflow belongs to.')
    if (!projectName.trim()) return setError('Enter a project name and complete every series.')
    const steps = series.map((step) => ({
      task_name: step.task_name.trim(),
      task_details: step.task_details.trim(),
      assigned_to_employee_id: step.assigned_to_employee_id,
      priority: step.priority,
      allotted_hours: Number(step.allotted_hours || 0),
      allotted_minutes: Number(step.allotted_minutes || 0),
      start_date: step.start_date || null,
      due_date: step.due_date || null,
      due_time: step.due_time ? `${step.due_time}:00` : null,
    }))
    if (steps.some((s) => !s.task_name || !s.assigned_to_employee_id || s.allotted_hours * 60 + s.allotted_minutes <= 0)) {
      return setError('Each series needs a task name, assignee, and allotted time greater than zero.')
    }
    if (steps.some((s) => s.allotted_minutes < 0 || s.allotted_minutes > 59 || s.allotted_hours < 0)) {
      return setError('Minutes must be between 0 and 59.')
    }
    setSaving(true)
    try {
      const result = await taskService.createInterTeam({
        project_name: projectName.trim(),
        department_id: homeDepartment,
        workspace_scope: scope,
        series: steps,
      })
      onCreated(`${result.inter_team_code} created with ${result.total_steps} sequential series.`)
    } catch (err) {
      setError(toUserMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 sm:p-5"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div role="dialog" aria-modal="true" aria-label="Create Inter-Team Workflow" className="flex max-h-[92vh] w-full max-w-3xl flex-col rounded-xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-[#e2e8f0] px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-[#172b4d]">Create Inter-Team Workflow</h2>
            <p className="mt-0.5 text-xs text-[#64748b]">Series run in order. Submitting one series activates the next.</p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="rounded p-1 text-[#64748b] hover:bg-slate-100">
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error && <p role="alert" className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
          {!departmentId && (
            <div>
              <label className={labelCls} htmlFor="it-department"><span className="text-rose-500">*</span> Department</label>
              <select id="it-department" value={chosenDepartment} onChange={(e) => setChosenDepartment(e.target.value)} className={inputCls}>
                <option value="">{departments.loading ? 'Loading…' : 'Select a department'}</option>
                {(departments.data ?? []).map((department) => (
                  <option key={department.id} value={department.id}>{department.name}</option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className={labelCls} htmlFor="it-project"><span className="text-rose-500">*</span> Project name</label>
            <input id="it-project" value={projectName} onChange={(e) => setProjectName(e.target.value)} className={inputCls} />
          </div>

          {series.map((step, index) => (
            <fieldset key={index} className="rounded-xl border border-[#c7d2fe] bg-[#fafaff] p-4">
              <legend className="px-1 text-xs font-bold text-[#4338ca]">Series {index + 1}</legend>
              <div className="mb-3 flex justify-end">
                {series.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setSeries((current) => current.filter((_, i) => i !== index))}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-rose-600 hover:underline"
                  >
                    <Trash2 size={12} aria-hidden /> Remove series
                  </button>
                )}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className={labelCls} htmlFor={`it-name-${index}`}><span className="text-rose-500">*</span> Task name</label>
                  <input id={`it-name-${index}`} value={step.task_name} onChange={(e) => patch(index, { task_name: e.target.value })} className={inputCls} />
                </div>
                <div className="sm:col-span-2">
                  <label className={labelCls} htmlFor={`it-details-${index}`}>Details</label>
                  <textarea id={`it-details-${index}`} rows={2} value={step.task_details} onChange={(e) => patch(index, { task_details: e.target.value })} className="w-full rounded-lg border border-[#dfe1e6] px-3 py-2 text-sm outline-none focus:border-[#D14E9A]" />
                </div>
                <div>
                  <label className={labelCls} htmlFor={`it-assignee-${index}`}><span className="text-rose-500">*</span> Assignee</label>
                  <select id={`it-assignee-${index}`} value={step.assigned_to_employee_id} onChange={(e) => patch(index, { assigned_to_employee_id: e.target.value })} className={inputCls}>
                    <option value="">{people.loading ? 'Loading…' : 'Select a person'}</option>
                    {(people.data ?? []).map((employee) => (
                      <option key={employee.id} value={employee.id}>
                        {[employee.first_name, employee.last_name].filter(Boolean).join(' ')}
                        {employee.department ? ` (${employee.department.name})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls} htmlFor={`it-priority-${index}`}>Priority</label>
                  <select id={`it-priority-${index}`} value={step.priority} onChange={(e) => patch(index, { priority: e.target.value as TaskPriority })} className={inputCls}>
                    <option value="HIGH">High</option>
                    <option value="MEDIUM">Medium</option>
                    <option value="LOW">Low</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls} htmlFor={`it-hours-${index}`}><span className="text-rose-500">*</span> Allotted time</label>
                  <div className="flex items-center gap-2">
                    <input id={`it-hours-${index}`} aria-label="Hours" type="number" min={0} value={step.allotted_hours} onChange={(e) => patch(index, { allotted_hours: e.target.value })} className={inputCls} />
                    <span className="text-xs text-[#64748b]">h</span>
                    <input aria-label="Minutes" type="number" min={0} max={59} value={step.allotted_minutes} onChange={(e) => patch(index, { allotted_minutes: e.target.value })} className={inputCls} />
                    <span className="text-xs text-[#64748b]">m</span>
                  </div>
                </div>
                <div>
                  <label className={labelCls} htmlFor={`it-start-${index}`}>Start date</label>
                  <input id={`it-start-${index}`} type="date" value={step.start_date} onChange={(e) => patch(index, { start_date: e.target.value })} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls} htmlFor={`it-due-${index}`}>Due date</label>
                  <input id={`it-due-${index}`} type="date" value={step.due_date} onChange={(e) => patch(index, { due_date: e.target.value })} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls} htmlFor={`it-time-${index}`}>Due time</label>
                  <input id={`it-time-${index}`} type="time" value={step.due_time} onChange={(e) => patch(index, { due_time: e.target.value })} className={inputCls} />
                </div>
              </div>
            </fieldset>
          ))}

          {series.length < MAX_SERIES && (
            <button
              type="button"
              onClick={() => setSeries((current) => [...current, emptySeries()])}
              className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-[#c7d2fe] px-3 py-2 text-sm font-semibold text-[#4338ca] hover:bg-[#f5f3ff]"
            >
              <Plus size={14} aria-hidden /> Add series
            </button>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-[#e2e8f0] px-5 py-3">
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-2 text-sm font-semibold text-[#44546f] hover:bg-slate-100">Cancel</button>
          <button type="button" disabled={saving} onClick={() => void submit()} className="rounded-lg bg-[#D14E9A] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            {saving ? 'Creating…' : 'Create workflow'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
