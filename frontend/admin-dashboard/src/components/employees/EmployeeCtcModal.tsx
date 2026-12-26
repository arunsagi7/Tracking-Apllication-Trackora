import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { AlertCircle, Calculator, CirclePlus, Loader2, Pencil } from 'lucide-react'
import { Modal } from '@/components/common/Modal'
import { useRemote } from '@/hooks/useRemote'
import { employeeCtcService } from '@/services/employeeService'
import type { EmployeeCtcCalculation, EmployeeCtcInputs, EmployeeCtcRecord, EmployeeRecord, MoneySplit } from '@/types/employee'
import { toUserMessage } from '@/utils/apiError'

const blankInputs: EmployeeCtcInputs = {
  current_package: '', expected_package: '', offer_hike_percent: '', fixed_gross_annual: '',
  annual_performance_bonus: 0, professional_tax_monthly: 208.33,
  employee_epf_enabled: true, employer_epf_enabled: true, employee_esi_enabled: true, employer_esi_enabled: true,
  include_bonus_in_ctc: true, statutory_bonus_percent: 8.33, include_gratuity_in_ctc: true,
  include_income_tax: false, eligible_for_rebate: true, round_off_annual: 0,
}

function normalizedInputs(inputs: EmployeeCtcInputs): EmployeeCtcInputs {
  const number = (value: string | number) => value === '' ? 0 : Number(value)
  return {
    ...inputs,
    current_package: number(inputs.current_package),
    expected_package: number(inputs.expected_package),
    offer_hike_percent: number(inputs.offer_hike_percent),
    fixed_gross_annual: number(inputs.fixed_gross_annual),
    annual_performance_bonus: number(inputs.annual_performance_bonus),
    professional_tax_monthly: number(inputs.professional_tax_monthly),
    statutory_bonus_percent: number(inputs.statutory_bonus_percent),
    round_off_annual: number(inputs.round_off_annual),
  }
}

const money = (value: string | number | undefined) => new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', maximumFractionDigits: 2,
}).format(Number(value ?? 0))

export function EmployeeCtcShortcut({ employee, draftInputs, onDraftInputsChange }: {
  employee?: EmployeeRecord
  draftInputs?: EmployeeCtcInputs | null
  onDraftInputsChange?: (inputs: EmployeeCtcInputs) => void
}) {
  const [open, setOpen] = useState(false)
  const ctc = useRemote('employee-ctc-shortcut-' + (employee?.id ?? 'new'), () => employeeCtcService.get(employee!.id), !!employee, { live: false })
  const saved = ctc.data
  return <>
    {employee && ctc.loading ? <span className="inline-block h-8 w-24 animate-pulse rounded bg-slate-100" /> : employee && ctc.error ? (
      <button type="button" onClick={ctc.reload} className="text-xs font-medium text-red-700 hover:underline">Retry CTC</button>
    ) : saved ? (
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100" aria-label={'Edit CTC for ' + (employee?.first_name ?? 'employee')} title="Edit CTC">
        Added <Pencil size={13} aria-hidden />
      </button>
    ) : draftInputs ? (
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100" aria-label="Edit CTC setup" title="Edit CTC setup">
        CTC ready <Pencil size={13} aria-hidden />
      </button>
    ) : (
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1 rounded-lg border border-brand-200 px-2.5 py-2 text-xs font-semibold text-brand-700 hover:bg-brand-50"><CirclePlus size={14} aria-hidden />Add CTC</button>
    )}
    {open && <EmployeeCtcModal employee={employee} saved={saved} draftInputs={draftInputs} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); ctc.reload() }} onDraftSaved={(inputs) => { onDraftInputsChange?.(inputs); setOpen(false) }} />}
  </>
}

function NumberField({ label, value, onChange, hint, required = false, min = 0, max, step = '0.01' }: {
  label: string; value: string | number; onChange: (value: string) => void; hint?: string
  required?: boolean; min?: number; max?: number; step?: string
}) {
  return <label className="block min-w-0 text-sm font-medium text-ink">
    <span className="block">{label}</span>
    <input type="number" value={value} onChange={(event) => onChange(event.target.value)} required={required} min={min} max={max} step={step} className="mt-1.5 block w-full min-w-0 rounded-lg border border-line px-3 py-2.5 font-normal focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100" />
    {hint && <span className="mt-1 block text-xs font-normal text-ink-faint">{hint}</span>}
  </label>
}

function Toggle({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (value: boolean) => void; hint?: string }) {
  return <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-line bg-white p-3">
    <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="mt-0.5 h-4 w-4 accent-brand-600" />
    <span className="text-sm font-medium text-ink">{label}{hint && <span className="mt-0.5 block text-xs font-normal text-ink-muted">{hint}</span>}</span>
  </label>
}

function Breakdown({ title, rows }: { title: string; rows: Record<string, MoneySplit> }) {
  const labels: Record<string, string> = {
    basic: 'Basic earned', hra: 'HRA', flexi_allowance: 'Flexi allowance', fixed_gross: 'Fixed gross',
    performance_linked_allowance: 'Performance linked allowance', total_gross_earnings: 'Total gross earnings',
    annual_performance_bonus: 'Annual performance bonus', epf: 'EPF', esi: 'ESI', professional_tax: 'Professional tax',
    income_tax: 'Income tax / TDS', statutory_bonus: 'Statutory bonus', gratuity: 'Gratuity', round_off: 'Round off', total: 'Total',
  }
  return <section className="rounded-xl border border-line bg-white p-4">
    <h3 className="mb-3 font-semibold text-ink">{title}</h3>
    <div className="space-y-2">
      {Object.entries(rows).map(([key, value]) => <div key={key} className={`flex justify-between gap-4 text-sm ${key === 'total' || key === 'total_gross_earnings' ? 'border-t border-line pt-2 font-semibold text-ink' : 'text-ink-muted'}`}>
        <span>{labels[key] ?? key.replaceAll('_', ' ')}</span>
        <span className="whitespace-nowrap text-right">
          <span>{money(value.annual)} <span className="text-xs text-ink-faint">annual</span></span>
          <span className="ml-2">{money(value.monthly)} <span className="text-xs text-ink-faint">/mo</span></span>
        </span>
      </div>)}
    </div>
  </section>
}

export function EmployeeCtcModal({ employee, saved, draftInputs, onClose, onSaved, onDraftSaved }: {
  employee?: EmployeeRecord; saved: EmployeeCtcRecord | null; draftInputs?: EmployeeCtcInputs | null
  onClose: () => void; onSaved: (record: EmployeeCtcRecord) => void; onDraftSaved: (inputs: EmployeeCtcInputs) => void
}) {
  const [inputs, setInputs] = useState<EmployeeCtcInputs>(saved?.inputs ?? draftInputs ?? blankInputs)
  const [preview, setPreview] = useState<EmployeeCtcCalculation | null>(saved?.calculation ?? null)
  const [previewBusy, setPreviewBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const coreReady = useMemo(() => [inputs.current_package, inputs.expected_package, inputs.offer_hike_percent, inputs.fixed_gross_annual]
    .every((value) => value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0), [inputs])

  const setNumber = (key: keyof EmployeeCtcInputs, value: string) => setInputs((current) => ({ ...current, [key]: value }))
  const setToggle = (key: keyof EmployeeCtcInputs, value: boolean) => setInputs((current) => ({ ...current, [key]: value }))

  useEffect(() => {
    if (!coreReady) { setPreview(null); return }
    let active = true
    setError(null)
    const timer = setTimeout(() => {
      setPreviewBusy(true)
      const request = normalizedInputs(inputs)
      void (employee ? employeeCtcService.preview(employee.id, request) : employeeCtcService.previewDraft(request))
        .then((result) => { if (active) setPreview(result) })
        .catch((reason: unknown) => { if (active) setError(toUserMessage(reason)) })
        .finally(() => { if (active) setPreviewBusy(false) })
    }, 250)
    return () => { active = false; clearTimeout(timer) }
  }, [employee?.id, inputs, coreReady])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!coreReady || saving) return
    setSaving(true); setError(null)
    try {
      const request = normalizedInputs(inputs)
      if (!employee) { onDraftSaved(request); return }
      onSaved(await employeeCtcService.save(employee.id, request))
    }
    catch (reason) { setError(toUserMessage(reason)) }
    finally { setSaving(false) }
  }

  const summary = preview?.summary
  return <Modal title={saved || draftInputs ? 'Edit employee CTC' : 'Add employee CTC'} description={employee ? `${employee.first_name} ${employee.last_name ?? ''} · Employee payroll setup` : 'Employee payroll setup · This will be saved with the new employee'} onClose={onClose} busy={saving} panelClassName="max-h-[calc(100vh-2rem)] w-full max-w-6xl overflow-hidden flex flex-col">
    <form onSubmit={(event) => void submit(event)} className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto bg-slate-50/60 p-5 sm:p-6">
        {error && <div role="alert" className="flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"><AlertCircle size={17} />{error}</div>}
        <section className="rounded-xl border border-line bg-white p-4 sm:p-5">
          <div className="mb-4 flex items-center gap-3"><span className="rounded-lg bg-brand-50 p-2 text-brand-700"><Calculator size={19} /></span><div><h3 className="font-semibold text-ink">Offer inputs</h3><p className="text-xs text-ink-muted">Annual package figures from the Employee Input calculator.</p></div></div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <NumberField label="Current package" value={inputs.current_package} onChange={(v) => setNumber('current_package', v)} required />
            <NumberField label="Expected package" value={inputs.expected_package} onChange={(v) => setNumber('expected_package', v)} required />
            <NumberField label="Offer hike (%)" value={inputs.offer_hike_percent} onChange={(v) => setNumber('offer_hike_percent', v)} required max={300} />
            <NumberField label="Fixed gross (annual)" value={inputs.fixed_gross_annual} onChange={(v) => setNumber('fixed_gross_annual', v)} required />
            <NumberField label="Annual performance bonus" value={inputs.annual_performance_bonus} onChange={(v) => setNumber('annual_performance_bonus', v)} />
            <NumberField label="Professional tax (monthly)" value={inputs.professional_tax_monthly} onChange={(v) => setNumber('professional_tax_monthly', v)} />
            <NumberField label="Statutory bonus (%)" value={inputs.statutory_bonus_percent} onChange={(v) => setNumber('statutory_bonus_percent', v)} max={16.67} />
            <NumberField label="Annual round off" value={inputs.round_off_annual} onChange={(v) => setNumber('round_off_annual', v)} />
          </div>
        </section>

        <section className="rounded-xl border border-line bg-white p-4 sm:p-5">
          <h3 className="mb-3 font-semibold text-ink">Statutory and tax settings</h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Toggle label="Employee EPF" checked={inputs.employee_epf_enabled} onChange={(v) => setToggle('employee_epf_enabled', v)} hint="12% of basic · max ₹3,000/month" />
            <Toggle label="Employer EPF" checked={inputs.employer_epf_enabled} onChange={(v) => setToggle('employer_epf_enabled', v)} hint="13% of basic · max ₹3,250/month" />
            <Toggle label="Employee ESI" checked={inputs.employee_esi_enabled} onChange={(v) => setToggle('employee_esi_enabled', v)} hint="0.75% when gross is within ₹21,000/month" />
            <Toggle label="Employer ESI" checked={inputs.employer_esi_enabled} onChange={(v) => setToggle('employer_esi_enabled', v)} hint="3.25% when gross is within ₹21,000/month" />
            <Toggle label="Include statutory bonus in CTC" checked={inputs.include_bonus_in_ctc} onChange={(v) => setToggle('include_bonus_in_ctc', v)} />
            <Toggle label="Include gratuity in CTC" checked={inputs.include_gratuity_in_ctc} onChange={(v) => setToggle('include_gratuity_in_ctc', v)} hint="4.81% of annual basic" />
            <Toggle label="Deduct income tax / TDS" checked={inputs.include_income_tax} onChange={(v) => setToggle('include_income_tax', v)} hint="New tax regime · Tax Year 2026–27" />
            <Toggle label="Eligible for resident rebate" checked={inputs.eligible_for_rebate} onChange={(v) => setToggle('eligible_for_rebate', v)} hint="₹60,000 cap with marginal relief above ₹12 lakh taxable income" />
          </div>
        </section>

        <section className="rounded-xl bg-brand-700 p-5 text-white sm:p-6">
          <div className="flex items-center justify-between gap-3"><h3 className="font-semibold">Live offer summary</h3>{previewBusy && <Loader2 size={17} className="animate-spin" />}</div>
          {summary ? <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ['Offered package', summary.offered_package], ['Performance linked allowance', summary.performance_linked_allowance],
              ['Final offered package', summary.final_offered_package], ['Annual CTC', summary.annual_ctc],
              ['Monthly CTC', summary.monthly_ctc], ['Monthly take home', summary.monthly_take_home],
            ].map(([label, amount]) => <div key={String(label)} className="rounded-lg bg-white/10 p-3"><p className="text-xs text-blue-100">{label}</p><p className="mt-1 text-lg font-semibold">{money(amount)}</p></div>)}
          </div> : <p className="mt-3 text-sm text-blue-100">Enter the four offer inputs to preview the calculation.</p>}
        </section>

        {preview && <div className="grid gap-4 lg:grid-cols-2">
          <Breakdown title="Earnings · annual / monthly" rows={preview.earnings} />
          <Breakdown title="Employee deductions · annual / monthly" rows={preview.employee_deductions} />
          <Breakdown title="Employer contributions · annual / monthly" rows={preview.employer_contributions} />
          <section className="rounded-xl border border-line bg-white p-4"><h3 className="mb-3 font-semibold text-ink">Income tax workings</h3><div className="space-y-2 text-sm">{[['Taxable income', preview.tax.taxable_income], ['Tax before rebate', preview.tax.tax_before_rebate], ['Rebate', preview.tax.rebate], ['Annual tax with cess', preview.tax.annual_tax_with_cess], ['Monthly TDS', preview.tax.monthly_tds]].map(([label, amount]) => <div key={String(label)} className="flex justify-between text-ink-muted"><span>{label}</span><span>{money(amount)}</span></div>)}</div><p className="mt-3 border-t border-line pt-3 text-xs text-ink-faint">ESI {preview.checks.esi_applicable ? 'applies at the configured gross' : 'does not apply at the configured gross'}. CTC reconciliation: {money(preview.checks.annual_ctc_reconciliation)}.</p></section>
        </div>}
      </div>
      <div className="flex justify-end gap-2 border-t border-line bg-white px-5 py-4">
        <button type="button" onClick={onClose} disabled={saving} className="rounded-lg border border-line px-4 py-2 text-sm font-medium text-ink">Cancel</button>
        <button type="submit" disabled={saving || !coreReady || previewBusy} className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{saving && <Loader2 size={16} className="animate-spin" />}{employee ? (saved ? 'Save changes' : 'Add CTC') : (draftInputs ? 'Use CTC' : 'Continue')}</button>
      </div>
    </form>
  </Modal>
}
