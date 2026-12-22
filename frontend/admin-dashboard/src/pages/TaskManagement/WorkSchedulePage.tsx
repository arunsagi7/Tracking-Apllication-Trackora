import { useState, type FormEvent } from 'react'
import { Clock3, Info, Pencil, Plus, Save, Trash2 } from 'lucide-react'
import { HrmsSpinner } from '@/components/taskManagement/HrmsSpinner'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { toUserMessage } from '@/utils/apiError'
import { clockMinutes, formatClock, WEEKDAYS } from '@/utils/workSchedule'
import type { WorkSchedule } from '@/types/task'

interface ScheduleForm {
  daily_target_hours: string
  shift_start: string
  shift_end: string
  working_days: number[]
  breaks: { name: string; start: string; end: string }[]
}

const toForm = (schedule: WorkSchedule): ScheduleForm => ({
  daily_target_hours: String(schedule.daily_target_hours),
  shift_start: schedule.shift_start,
  shift_end: schedule.shift_end,
  working_days: schedule.working_days,
  breaks: schedule.breaks.map(({ name, start, end }) => ({ name, start, end })),
})

const minutesBetween = (start: string, end: string) => Math.max(0, clockMinutes(end) - clockMinutes(start)) || 0

const inputCls = 'h-9 w-full rounded-lg border border-[#dfe1e6] bg-white px-3 text-sm text-[#1F2937] outline-none focus:border-[#D14E9A] disabled:bg-[#F8FAFC] disabled:text-[#6B7280]'
const labelCls = 'mb-1 block text-xs font-semibold text-[#374151]'

/** HRMS "Company Work Schedule": one schedule behind every capacity chart and KPI target. */
export default function WorkSchedulePage() {
  const state = useRemote('company-work-schedule', () => taskService.workSchedule(), true, { live: false })
  const [saved, setSaved] = useState<WorkSchedule | null>(null)
  /** The values being edited; null while the page only shows the schedule. */
  const [draft, setDraft] = useState<ScheduleForm | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const schedule = saved ?? state.data
  if (!schedule) {
    return state.error
      ? <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{state.error}</p>
      : <div className="flex h-64 items-center justify-center"><HrmsSpinner tip="Loading work schedule..." /></div>
  }

  const editing = draft !== null
  const form = draft ?? toForm(schedule)
  const patch = (values: Partial<ScheduleForm>) => setDraft({ ...form, ...values })
  const patchBreak = (index: number, values: Partial<ScheduleForm['breaks'][number]>) =>
    patch({ breaks: form.breaks.map((item, i) => (i === index ? { ...item, ...values } : item)) })

  const save = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    if (form.working_days.length === 0) return setError('Select at least one working day.')
    setSaving(true)
    try {
      setSaved(await taskService.saveWorkSchedule({ ...form, daily_target_hours: Number(form.daily_target_hours) }))
      setDraft(null)
      setNotice('Work schedule saved. Dashboard capacity and KPI targets will use this schedule.')
    } catch (err) {
      setError(toUserMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const shiftMinutes = minutesBetween(form.shift_start, form.shift_end)
  const breakMinutes = form.breaks.reduce((total, item) => total + minutesBetween(item.start, item.end), 0)
  const timedBreaks = form.breaks.filter((item) => item.start && item.end)

  return (
    <div className="task-form-typography mx-auto max-w-[1100px]">
      <section className="rounded-[14px] border border-[#EAECEF] bg-white p-6 shadow-[0_2px_10px_rgba(209,78,154,0.04)]">
        <div className="mb-5 flex flex-wrap items-start gap-3">
          <Clock3 size={24} className="mt-1 text-[#D14E9A]" aria-hidden />
          <div className="min-w-0 flex-1">
            <h2 className="text-xl font-bold text-[#1F2937]">Company Work Schedule</h2>
            <p className="text-sm text-[#6B7280]">One schedule drives work capacity charts and monthly KPI targets for admin, team leads, and employees.</p>
          </div>
          {!editing && (
            <button type="button" onClick={() => { setNotice(null); setDraft(toForm(schedule)) }} className="inline-flex items-center gap-1.5 rounded-lg border border-[#F3C4DF] bg-white px-3 py-2 text-sm font-semibold text-[#1F2937] hover:border-[#D14E9A] hover:text-[#D14E9A]">
              <Pencil size={14} aria-hidden /> Edit schedule
            </button>
          )}
        </div>

        <p className="mb-5 flex items-start gap-2 rounded-lg border border-[#bfdbfe] bg-[#eff6ff] px-3.5 py-2.5 text-sm text-[#1e3a8a]">
          <Info size={16} className="mt-0.5 shrink-0" aria-hidden />
          KPI capacity target = daily target hours × configured working days in each month. Break periods are used to draw the daily timeline and calculate its break allowance.
        </p>
        {notice && <p role="status" className="mb-4 rounded-lg bg-emerald-50 px-3.5 py-2.5 text-sm font-semibold text-emerald-700">{notice}</p>}

        <form onSubmit={(event) => void save(event)}>
          <fieldset disabled={!editing || saving} className="min-w-0">
            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <label htmlFor="ws-target" className={labelCls}>Daily target work hours</label>
                <input id="ws-target" type="number" required min={0.25} max={24} step={0.25} value={form.daily_target_hours} onChange={(e) => patch({ daily_target_hours: e.target.value })} className={inputCls} />
              </div>
              <div>
                <label htmlFor="ws-start" className={labelCls}>Shift starts</label>
                <input id="ws-start" type="time" required value={form.shift_start} onChange={(e) => patch({ shift_start: e.target.value })} className={inputCls} />
              </div>
              <div>
                <label htmlFor="ws-end" className={labelCls}>Shift ends</label>
                <input id="ws-end" type="time" required value={form.shift_end} onChange={(e) => patch({ shift_end: e.target.value })} className={inputCls} />
              </div>
            </div>

            <div role="group" aria-label="Working days" className="mt-4">
              <span className={labelCls}>Working days</span>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {WEEKDAYS.map((label, day) => (
                  <label key={label} className="inline-flex items-center gap-2 text-sm text-[#1F2937]">
                    <input
                      type="checkbox"
                      checked={form.working_days.includes(day)}
                      onChange={(e) => patch({
                        working_days: e.target.checked
                          ? [...form.working_days, day].sort((a, b) => a - b)
                          : form.working_days.filter((item) => item !== day),
                      })}
                      className="h-4 w-4 accent-[#D14E9A]"
                    />
                    {label}
                  </label>
                ))}
              </div>
            </div>

            <div className="mt-5 rounded-[10px] border border-[#EAECEF] p-4">
              <h3 className="text-sm font-bold text-[#1F2937]">Break schedule</h3>
              <p className="mb-3 mt-1 text-sm text-[#6B7280]">Breaks must fit inside the shift and cannot overlap. Their total is the daily break allowance shown in the timeline.</p>
              <div className="space-y-3">
                {form.breaks.map((item, index) => (
                  <div key={index} role="group" aria-label={`Break ${index + 1}`} className="grid grid-cols-2 items-end gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
                    <label className="col-span-2 md:col-span-1">
                      <span className={labelCls}>Break name</span>
                      <input required maxLength={100} placeholder="e.g. Tea break" value={item.name} onChange={(e) => patchBreak(index, { name: e.target.value })} className={inputCls} />
                    </label>
                    <label>
                      <span className={labelCls}>Starts</span>
                      <input type="time" required value={item.start} onChange={(e) => patchBreak(index, { start: e.target.value })} className={inputCls} />
                    </label>
                    <label>
                      <span className={labelCls}>Ends</span>
                      <input type="time" required value={item.end} onChange={(e) => patchBreak(index, { end: e.target.value })} className={inputCls} />
                    </label>
                    <button type="button" aria-label={`Remove break ${index + 1}`} onClick={() => patch({ breaks: form.breaks.filter((_, i) => i !== index) })} className="flex h-9 w-9 items-center justify-center rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 disabled:opacity-40">
                      <Trash2 size={15} aria-hidden />
                    </button>
                  </div>
                ))}
              </div>
              <button type="button" onClick={() => patch({ breaks: [...form.breaks, { name: '', start: '', end: '' }] })} className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-dashed border-[#cbd5e1] px-3 py-2 text-sm font-semibold text-[#475569] hover:border-[#D14E9A] hover:text-[#D14E9A] disabled:opacity-40">
                <Plus size={14} aria-hidden /> Add break
              </button>
            </div>
          </fieldset>

          <div className="mt-4 rounded-[10px] border border-[#EAECEF] bg-[#f8fafc] p-4 text-sm text-[#475569]">
            <h3 className="font-bold text-[#1F2937]">Schedule preview</h3>
            <p className="mt-1.5">
              Shift: {formatClock(form.shift_start)} – {formatClock(form.shift_end)} ({(shiftMinutes / 60).toFixed(2)} hours) · Daily target: {form.daily_target_hours || 0} hours · Break allowance: {breakMinutes} minutes · Net shift time after breaks: {Math.max(0, shiftMinutes - breakMinutes)} minutes
            </p>
            {timedBreaks.length > 0 && (
              <p className="mt-1.5 text-[#64748b]">
                {timedBreaks.map((item) => `${item.name || 'Break'}: ${formatClock(item.start)}–${formatClock(item.end)}`).join(' · ')}
              </p>
            )}
          </div>

          {error && <p role="alert" className="mt-4 rounded-lg bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">{error}</p>}
          {editing && (
            <div className="mt-4 flex gap-2">
              <button type="button" disabled={saving} onClick={() => { setDraft(null); setError(null) }} className="rounded-lg border border-[#dfe1e6] bg-white px-4 py-2 text-sm font-semibold text-[#44546f] hover:bg-slate-50">Cancel</button>
              <button type="submit" disabled={saving} className="inline-flex items-center gap-1.5 rounded-lg bg-[#D14E9A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#b93f86] disabled:opacity-50">
                <Save size={14} aria-hidden /> {saving ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          )}
        </form>
      </section>
    </div>
  )
}
