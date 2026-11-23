import { AlertCircle, CheckCircle2, Loader2, RefreshCw } from 'lucide-react'
import { type FormEvent, useEffect, useState } from 'react'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { attendanceService } from '@/services/attendanceService'
import { useAuthStore } from '@/stores/authStore'
import type { AttendanceSettings, AttendanceSettingsInput } from '@/types/attendance'
import { attendancePermissions, WEEKDAYS } from '@/utils/attendance'
import { toUserMessage } from '@/utils/apiError'
import { cn } from '@/utils/cn'

const inputClass = 'mt-1.5 w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-ink-muted'
const hhmm = (value: string) => value.slice(0, 5)

function zoneNames(): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] }
  try { return intl.supportedValuesOf?.('timeZone') ?? [] } catch { return [] }
}

function Form({ settings, canEdit, saved, onSaved, onEdited }: { settings: AttendanceSettings; canEdit: boolean; saved: boolean; onSaved: (s: AttendanceSettings) => void; onEdited: () => void }) {
  const [timezone, setTimezone] = useState(settings.timezone)
  const [days, setDays] = useState<number[]>(settings.working_days)
  const [start, setStart] = useState(hhmm(settings.expected_start_time))
  const [end, setEnd] = useState(hhmm(settings.expected_end_time))
  const [grace, setGrace] = useState(String(settings.grace_period_minutes))
  const [halfDay, setHalfDay] = useState(String(Number(settings.half_day_min_hours)))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const touch = () => { setError(null); onEdited() }
  const toggleDay = (d: number) => { setDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort())); touch() }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (saving || !canEdit) return
    const tz = timezone.trim()
    if (!tz) return setError('Enter a time zone, for example Asia/Kolkata.')
    if (days.length === 0) return setError('Choose at least one working day.')
    if (!start || !end || start >= end) return setError('The expected end time must be after the start time.')
    const graceNumber = Number(grace), halfNumber = Number(halfDay)
    if (!Number.isInteger(graceNumber) || graceNumber < 0 || graceNumber > 240) return setError('Grace period must be a whole number of minutes from 0 to 240.')
    if (!(halfNumber >= 0 && halfNumber <= 24)) return setError('Half-day hours must be between 0 and 24.')

    const changes: AttendanceSettingsInput = {}
    if (tz !== settings.timezone) changes.timezone = tz
    if (days.join() !== settings.working_days.join()) changes.working_days = days
    if (start !== hhmm(settings.expected_start_time)) changes.expected_start_time = `${start}:00`
    if (end !== hhmm(settings.expected_end_time)) changes.expected_end_time = `${end}:00`
    if (graceNumber !== settings.grace_period_minutes) changes.grace_period_minutes = graceNumber
    if (halfNumber !== Number(settings.half_day_min_hours)) changes.half_day_min_hours = String(halfNumber)
    if (Object.keys(changes).length === 0 && !settings.is_default) return setError('Nothing was changed.')

    setSaving(true); setError(null)
    try {
      onSaved(await attendanceService.updateSettings(changes))
    } catch (e) {
      setError(toUserMessage(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      {settings.is_default && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">
          These are the default rules (UTC, Monday–Friday). {canEdit ? 'Set your organization\'s time zone and hours so lateness and absence are judged correctly.' : 'An administrator has not set the organization\'s own rules yet.'}
        </p>
      )}
      {error && <div role="alert" className="flex gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"><AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden /><p>{error}</p></div>}
      {saved && <div role="status" className="flex items-center gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-800"><CheckCircle2 size={18} aria-hidden /> Attendance rules saved.</div>}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label htmlFor="att_tz" className="text-sm font-medium text-ink">Time zone</label>
          <input id="att_tz" list="att_tz_list" value={timezone} onChange={(e) => { setTimezone(e.target.value); touch() }} disabled={!canEdit} placeholder="Asia/Kolkata" className={inputClass} />
          <datalist id="att_tz_list">{zoneNames().map((z) => <option key={z} value={z} />)}</datalist>
          <p className="mt-1 text-xs text-ink-faint">IANA name. The attendance date and lateness follow this zone, not the browser's.</p>
        </div>
        <div className="sm:col-span-2">
          <span className="text-sm font-medium text-ink">Working days</span>
          <div className="mt-2 flex flex-wrap gap-2">
            {WEEKDAYS.map((label, index) => (
              <label key={label} className={cn('flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm', days.includes(index) ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-line bg-white text-ink-muted', !canEdit && 'cursor-not-allowed opacity-70')}>
                <input type="checkbox" checked={days.includes(index)} onChange={() => toggleDay(index)} disabled={!canEdit} className="sr-only" aria-label={label} />
                {label}
              </label>
            ))}
          </div>
        </div>
        <div>
          <label htmlFor="att_start" className="text-sm font-medium text-ink">Expected start time</label>
          <input id="att_start" type="time" value={start} onChange={(e) => { setStart(e.target.value); touch() }} disabled={!canEdit} className={inputClass} />
        </div>
        <div>
          <label htmlFor="att_end" className="text-sm font-medium text-ink">Expected end time (attendance cut-off)</label>
          <input id="att_end" type="time" value={end} onChange={(e) => { setEnd(e.target.value); touch() }} disabled={!canEdit} className={inputClass} />
          <p className="mt-1 text-xs text-ink-faint">Nobody is marked absent before this time has passed.</p>
        </div>
        <div>
          <label htmlFor="att_grace" className="text-sm font-medium text-ink">Grace period (minutes)</label>
          <input id="att_grace" type="number" min={0} max={240} value={grace} onChange={(e) => { setGrace(e.target.value); touch() }} disabled={!canEdit} className={inputClass} />
        </div>
        <div>
          <label htmlFor="att_half" className="text-sm font-medium text-ink">Minimum hours for a full day</label>
          <input id="att_half" type="number" min={0} max={24} step="0.25" value={halfDay} onChange={(e) => { setHalfDay(e.target.value); touch() }} disabled={!canEdit} className={inputClass} />
          <p className="mt-1 text-xs text-ink-faint">A finished day with less net work than this counts as a half day.</p>
        </div>
      </div>

      {canEdit ? (
        <div className="flex justify-end border-t border-line pt-4">
          <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-70">
            {saving && <Loader2 size={16} className="animate-spin" aria-hidden />} Save rules
          </button>
        </div>
      ) : (
        <p className="border-t border-line pt-4 text-xs text-ink-faint">Only administrators can change attendance rules.</p>
      )}
    </form>
  )
}

export function AttendanceRulesSettings() {
  const user = useAuthStore((s) => s.user)
  const { canViewOrganization, canEditRules } = attendancePermissions(user)
  const [tick, setTick] = useState(0)
  const [result, setResult] = useState<{ tick: number; settings: AttendanceSettings | null; error: string | null } | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    if (!canViewOrganization) return
    let cancelled = false
    attendanceService
      .getSettings()
      .then((settings) => { if (!cancelled) setResult({ tick, settings, error: null }) })
      .catch((e: unknown) => { if (!cancelled) setResult({ tick, settings: null, error: toUserMessage(e) }) })
    return () => { cancelled = true }
  }, [tick, canViewOrganization])

  if (!canViewOrganization) return null
  const loading = result?.tick !== tick
  return (
    <Card className="p-5" >
      <h2 className="text-base font-semibold text-ink">Attendance rules</h2>
      <div className="mt-4" data-testid="attendance-rules">
        {loading ? (
          <div className="space-y-3" aria-busy="true" aria-label="Loading attendance rules">{Array.from({ length: 3 }, (_, i) => <div key={i} className="h-10 animate-pulse rounded-lg bg-slate-100" />)}</div>
        ) : result?.error || !result?.settings ? (
          <div role="alert" className="flex flex-col items-center py-8 text-center">
            <p className="text-sm font-semibold text-ink">Attendance rules could not be loaded</p>
            <p className="mt-1 text-sm text-ink-muted">{result?.error}</p>
            <Button className="mt-4" onClick={() => setTick((t) => t + 1)}><RefreshCw size={16} aria-hidden /> Try again</Button>
          </div>
        ) : (
          <Form key={JSON.stringify(result.settings)} settings={result.settings} canEdit={canEditRules} saved={saved} onEdited={() => setSaved(false)} onSaved={(s) => { setResult({ tick, settings: s, error: null }); setSaved(true) }} />
        )}
      </div>
    </Card>
  )
}
