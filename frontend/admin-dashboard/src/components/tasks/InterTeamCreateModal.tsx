import { useEffect, useId, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useRemote } from '@/hooks/useRemote'
import { departmentService, employeeService } from '@/services/employeeService'
import { taskService } from '@/services/taskService'
import { toUserMessage } from '@/utils/apiError'
import { reporterLabel } from '@/utils/taskReporters'
import type { InterTeamStepInput, TaskPriority, WorkspaceScope } from '@/types/task'

const MAX_COUNT = 20

interface StepDraft {
  task_name: string
  task_details: string
  assigned_to_employee_id: string
  reporter_user_id: string
  priority: TaskPriority
  allotted_hours: string
  allotted_minutes: string
  start_date: string
  due_date: string
  due_time: string
}

/** A list with a visible length; steps past it are kept, so lowering the count by mistake loses nothing. */
interface SeriesDraft {
  count: number
  steps: StepDraft[]
}

interface ProjectDraft extends SeriesDraft {
  project_name: string
}

interface Option {
  value: string
  label: string
}

/** A problem with what was typed, as opposed to a failed request. */
class FormError extends Error {}

const emptyStep = (): StepDraft => ({
  task_name: '',
  task_details: '',
  assigned_to_employee_id: '',
  reporter_user_id: '',
  priority: 'MEDIUM',
  allotted_hours: '0',
  allotted_minutes: '0',
  start_date: '',
  due_date: '',
  due_time: '',
})
const emptyProject = (): ProjectDraft => ({ project_name: '', count: 1, steps: [emptyStep()] })

function resized<T>(items: T[], count: number, create: () => T): T[] {
  return items.length >= count ? items : [...items, ...Array.from({ length: count - items.length }, create)]
}

const withCount = (project: ProjectDraft, count: number): ProjectDraft =>
  ({ ...project, count, steps: resized(project.steps, count, emptyStep) })
const withStep = (project: ProjectDraft, index: number, values: Partial<StepDraft>): ProjectDraft =>
  ({ ...project, steps: project.steps.map((step, i) => (i === index ? { ...step, ...values } : step)) })
const visibleSteps = (series: SeriesDraft) => series.steps.slice(0, series.count)

function toStepInput(step: StepDraft): InterTeamStepInput {
  return {
    task_name: step.task_name.trim(),
    task_details: step.task_details.trim(),
    assigned_to_employee_id: step.assigned_to_employee_id,
    reporter_user_id: step.reporter_user_id || null,
    priority: step.priority,
    allotted_hours: Number(step.allotted_hours || 0),
    allotted_minutes: Number(step.allotted_minutes || 0),
    start_date: step.start_date || null,
    due_date: step.due_date || null,
    due_time: step.due_time ? `${step.due_time}:00` : null,
  }
}

function checkSteps(steps: InterTeamStepInput[], incomplete: string) {
  for (const step of steps) {
    if (!step.task_name || !step.assigned_to_employee_id || step.allotted_hours * 60 + step.allotted_minutes <= 0) {
      throw new FormError(incomplete)
    }
    if (step.allotted_hours < 0 || step.allotted_minutes < 0 || step.allotted_minutes > 59) {
      throw new FormError('Minutes must be between 0 and 59.')
    }
  }
}

const inputCls = 'h-9 w-full min-w-0 rounded-md border border-[#dfe1e6] bg-white px-2.5 text-[13px] text-[#1e293b] outline-none focus:border-[#D14E9A]'

function Field({ label, required, children }: { label: string; required?: boolean; children: (id: string) => ReactNode }) {
  const id = useId()
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-[11px] font-bold uppercase tracking-[0.03em] text-[#1e293b]">
        {required && <span className="text-rose-500" aria-hidden>* </span>}{label}
      </label>
      {children(id)}
    </div>
  )
}

function SelectInput({ id, value, placeholder, options, onChange }: {
  id: string
  value: string
  placeholder?: string
  options: Option[]
  onChange: (value: string) => void
}) {
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  )
}

function CountInput({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  const id = useId()
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])

  return (
    <span className="flex items-center gap-2.5">
      <label htmlFor={id} className="text-[11.5px] font-bold uppercase text-[#1e293b]">{label}</label>
      <span className="w-20">
        <input
          id={id}
          type="text"
          inputMode="numeric"
          min={1}
          max={MAX_COUNT}
          value={draft}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const next = e.target.value
            if (!/^\d*$/.test(next)) return
            setDraft(next)
            if (next) {
              const count = Number(next)
              if (count > 0) onChange(Math.min(MAX_COUNT, count))
            }
          }}
          onBlur={() => {
            const count = Math.max(1, Math.min(MAX_COUNT, Math.trunc(Number(draft)) || 1))
            setDraft(String(count))
            if (count !== value) onChange(count)
          }}
          className={inputCls}
        />
      </span>
    </span>
  )
}

const PRIORITIES: Option[] = [
  { value: 'HIGH', label: 'High' },
  { value: 'MEDIUM', label: 'Medium' },
  { value: 'LOW', label: 'Low' },
]

/** The fields of one step. The final Adops task has a wide layout and no reporter, as in HRMS. */
function StepFields({ step, people, reporters, final = false, onChange }: {
  step: StepDraft
  people: Option[]
  reporters: Option[]
  final?: boolean
  onChange: (values: Partial<StepDraft>) => void
}) {
  const input = (key: keyof StepDraft, props: InputHTMLAttributes<HTMLInputElement>) => (id: string) => (
    <input id={id} value={step[key]} onChange={(e) => onChange({ [key]: e.target.value })} className={inputCls} {...props} />
  )
  const name = (
    <Field label={final ? 'Final task name' : 'Task name'} required>
      {input('task_name', { maxLength: 255, placeholder: final ? 'What happens after all projects finish?' : 'What needs to be done?' })}
    </Field>
  )
  const assignee = (
    <Field label={final ? 'Final assignee' : 'Assignee'} required>
      {(id) => (
        <SelectInput id={id} value={step.assigned_to_employee_id} placeholder={final ? 'Select one person' : 'Select assignee'} options={people} onChange={(value) => onChange({ assigned_to_employee_id: value })} />
      )}
    </Field>
  )
  const priority = (
    <Field label="Priority">
      {(id) => <SelectInput id={id} value={step.priority} options={PRIORITIES} onChange={(value) => onChange({ priority: value as TaskPriority })} />}
    </Field>
  )
  const details = (
    <Field label="Task details / description">
      {(id) => (
        <textarea
          id={id}
          rows={3}
          value={step.task_details}
          placeholder={final ? 'Add instructions or context for the final task...' : 'Add instructions or context...'}
          onChange={(e) => onChange({ task_details: e.target.value })}
          className="w-full rounded-md border border-[#dfe1e6] bg-white px-2.5 py-2 text-[13px] outline-none focus:border-[#D14E9A]"
        />
      )}
    </Field>
  )
  return (
    <div className="space-y-3">
      {final ? (
        <>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,0.7fr)]">{name}{assignee}{priority}</div>
          {details}
        </>
      ) : (
        <>
          {name}
          {details}
          {assignee}
          {priority}
          <Field label="Reporter">
            {(id) => <SelectInput id={id} value={step.reporter_user_id} placeholder="Select reporter" options={reporters} onChange={(value) => onChange({ reporter_user_id: value })} />}
          </Field>
        </>
      )}
      <div className="grid grid-cols-2 gap-2.5">
        <Field label={final ? 'Allotted hours' : 'Hours'}>{input('allotted_hours', { type: 'number', min: 0 })}</Field>
        <Field label={final ? 'Allotted minutes' : 'Minutes'}>{input('allotted_minutes', { type: 'number', min: 0, max: 59 })}</Field>
      </div>
      <div className={final ? 'grid gap-2.5 sm:grid-cols-3' : 'grid grid-cols-2 gap-2.5'}>
        <Field label={final ? 'Start date' : 'Start'}>{input('start_date', { type: 'date' })}</Field>
        <Field label={final ? 'End / due date' : 'Due date'}>{input('due_date', { type: 'date', min: step.start_date || undefined })}</Field>
        <Field label={final ? 'Deadline time' : 'Deadline'}>{input('due_time', { type: 'time' })}</Field>
      </div>
    </div>
  )
}

function SeriesCards({ series, people, reporters, onStep }: {
  series: SeriesDraft
  people: Option[]
  reporters: Option[]
  onStep: (index: number, values: Partial<StepDraft>) => void
}) {
  return (
    <div className="flex gap-3 overflow-x-auto pb-2">
      {visibleSteps(series).map((step, index) => (
        <div key={index} role="group" aria-label={`Series ${index + 1}`} className="w-[340px] shrink-0 rounded-[10px] border border-[#e5d4fa] bg-[#fcfaff] p-3">
          <div className="mb-3 flex items-center gap-2 text-sm font-bold text-[#6d28d9]">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#ede9fe] text-xs" aria-hidden>{index + 1}</span>
            Series {index + 1}
          </div>
          <StepFields step={step} people={people} reporters={reporters} onChange={(values) => onStep(index, values)} />
        </div>
      ))}
    </div>
  )
}

/**
 * HRMS "Create Inter-Team Workflow": sequential series, each assigned to one person. "Adops Team Flow" runs
 * several such projects side by side and holds one final task back until all of them are approved.
 */
export function InterTeamCreateModal({
  departmentId,
  scope = 'mine',
  peopleDepartmentId,
  onClose,
  onCreated,
}: {
  /** The workflow's home department; when missing (an admin without a department) the form asks for one. */
  departmentId?: string | null
  scope?: WorkspaceScope
  /** A team lead may only pick people of this department. */
  peopleDepartmentId?: string
  onClose: () => void
  onCreated: (message: string) => void
}) {
  const [chosenDepartment, setChosenDepartment] = useState('')
  const [adops, setAdops] = useState(false)
  const [project, setProject] = useState<ProjectDraft>(emptyProject)
  const [projectCount, setProjectCount] = useState(1)
  const [projects, setProjects] = useState<ProjectDraft[]>(() => [emptyProject()])
  const [finalTask, setFinalTask] = useState<StepDraft>(emptyStep)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const homeDepartment = departmentId || chosenDepartment
  const departments = useRemote('inter-team-departments', () => departmentService.listAll().catch(() => taskService.departmentOptions()), !departmentId)
  const peopleState = useRemote(`inter-team-people-${peopleDepartmentId ?? 'any'}`, async () => {
    const first = await employeeService.list({ page: 1, page_size: 100 })
    const records = [...first.items]
    for (let page = 2; page <= first.pages; page += 1) records.push(...(await employeeService.list({ page, page_size: 100 })).items)
    return records.filter((employee) =>
      employee.employment_status === 'ACTIVE' && (!peopleDepartmentId || employee.department_id === peopleDepartmentId))
  }, true, { live: false })
  const reportersState = useRemote(
    `inter-team-reporters-${homeDepartment || 'none'}`,
    () => taskService.reporterOptions({ department_id: homeDepartment || undefined }),
    true,
    { live: false },
  )
  const people = (peopleState.data ?? []).map((employee) => ({
    value: employee.id,
    label: [employee.first_name, employee.last_name].filter(Boolean).join(' ') + (employee.department ? ` (${employee.department.name})` : ''),
  }))
  const reporters = (reportersState.data ?? []).map((reporter) => ({ value: reporter.user_id, label: reporterLabel(reporter) }))

  const visibleProjects = projects.slice(0, projectCount)
  const patchProject = (index: number, change: (current: ProjectDraft) => ProjectDraft) =>
    setProjects((current) => current.map((item, i) => (i === index ? change(item) : item)))

  const createWorkflow = async () => {
    const series = visibleSteps(project).map(toStepInput)
    if (!project.project_name.trim()) throw new FormError('Enter a project name and complete every series.')
    checkSteps(series, 'Each series needs a task name, assignee, and allotted time greater than zero.')
    const result = await taskService.createInterTeam({
      project_name: project.project_name.trim(), department_id: homeDepartment, workspace_scope: scope, series,
    })
    return `${result.inter_team_code} created with ${result.total_steps} sequential series.`
  }

  const createAdopsFlow = async () => {
    const flowProjects = visibleProjects.map((item) => ({
      project_name: item.project_name.trim(), series: visibleSteps(item).map(toStepInput),
    }))
    const final = toStepInput(finalTask)
    const incomplete = 'Complete every project and series, including assignee and allotted time.'
    if (flowProjects.some((item) => !item.project_name)) throw new FormError(incomplete)
    checkSteps(flowProjects.flatMap((item) => item.series), incomplete)
    checkSteps([final], 'Complete the final task, choose one assignee, and enter allotted time.')
    const result = await taskService.createAdopsFlow({
      department_id: homeDepartment, workspace_scope: scope, projects: flowProjects, final_task: final,
    })
    return `${result.adops_code} created with ${flowProjects.length} project${flowProjects.length === 1 ? '' : 's'} and a gated final task.`
  }

  const submit = async () => {
    setError(null)
    if (!homeDepartment) return setError('Choose the department this workflow belongs to.')
    setSaving(true)
    try {
      onCreated(await (adops ? createAdopsFlow() : createWorkflow()))
    } catch (err) {
      setError(err instanceof FormError ? err.message : toUserMessage(err))
    } finally {
      setSaving(false)
    }
  }
  const shownError = error ?? peopleState.error

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 sm:p-5"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div role="dialog" aria-modal="true" aria-label="Create Inter-Team Workflow" className="flex max-h-[92vh] w-full max-w-[1180px] flex-col rounded-xl bg-white shadow-xl">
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
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-[#1e293b]">
            <input type="checkbox" checked={adops} onChange={(e) => setAdops(e.target.checked)} className="h-4 w-4 accent-[#D14E9A]" />
            Adops Team Flow
          </label>

          {!departmentId && (
            <Field label="Department" required>
              {(id) => (
                <SelectInput
                  id={id}
                  value={chosenDepartment}
                  placeholder={departments.loading ? 'Loading…' : 'Select a department'}
                  options={(departments.data ?? []).map((department) => ({ value: department.id, label: department.name }))}
                  onChange={setChosenDepartment}
                />
              )}
            </Field>
          )}

          {adops ? (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <CountInput
                  label="Number of projects"
                  value={projectCount}
                  onChange={(count) => {
                    setProjectCount(count)
                    setProjects((current) => resized(current, count, emptyProject))
                  }}
                />
                <span className="text-xs text-[#64748b]">Each project has its own sequential series.</span>
                <span className="ml-auto text-xs font-bold text-[#a21caf]">
                  TOTAL SUBTASKS INCLUDING FINAL: {visibleProjects.reduce((total, item) => total + item.count, 0) + 1}
                </span>
              </div>
              {visibleProjects.map((item, index) => {
                const title = `Project ${String.fromCharCode(65 + index)}`
                return (
                  <section key={index} aria-label={title} className="min-w-0 space-y-3 rounded-[10px] border border-[#c7d2fe] bg-[#f8faff] p-3.5">
                    <h3 className="font-bold text-[#3730a3]">{title}</h3>
                    <Field label="Project name" required>
                      {(id) => (
                        <input id={id} value={item.project_name} maxLength={255} placeholder="e.g. Superbae" onChange={(e) => patchProject(index, (current) => ({ ...current, project_name: e.target.value }))} className={inputCls} />
                      )}
                    </Field>
                    <CountInput label="Number of series" value={item.count} onChange={(count) => patchProject(index, (current) => withCount(current, count))} />
                    <SeriesCards series={item} people={people} reporters={reporters} onStep={(step, values) => patchProject(index, (current) => withStep(current, step, values))} />
                  </section>
                )
              })}
              <section aria-label="Final task" className="rounded-[10px] border border-[#f0b6d7] bg-[#fff8fc] p-4">
                <h3 className="mb-3 text-[15px] font-bold text-[#a21caf]">Final Task — released after all projects are complete</h3>
                <StepFields final step={finalTask} people={people} reporters={reporters} onChange={(values) => setFinalTask((current) => ({ ...current, ...values }))} />
              </section>
            </>
          ) : (
            <>
              <Field label="Project name" required>
                {(id) => (
                  <input id={id} value={project.project_name} maxLength={255} placeholder="e.g. Superbae" onChange={(e) => setProject((current) => ({ ...current, project_name: e.target.value }))} className={inputCls} />
                )}
              </Field>
              <div className="flex flex-wrap items-center gap-3">
                <CountInput label="Number of series" value={project.count} onChange={(count) => setProject((current) => withCount(current, count))} />
                <span className="text-xs text-[#64748b]">Each series is one sequential task step.</span>
              </div>
              <SeriesCards series={project} people={people} reporters={reporters} onStep={(step, values) => setProject((current) => withStep(current, step, values))} />
            </>
          )}
        </div>

        <div className="border-t border-[#e2e8f0] px-5 py-3">
          {shownError && <p role="alert" className="mb-2 rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">{shownError}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="rounded-lg px-3 py-2 text-sm font-semibold text-[#44546f] hover:bg-slate-100">Cancel</button>
            <button type="button" disabled={saving} onClick={() => void submit()} className="rounded-lg bg-[#D14E9A] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
              {saving ? 'Creating…' : 'Create workflow'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
