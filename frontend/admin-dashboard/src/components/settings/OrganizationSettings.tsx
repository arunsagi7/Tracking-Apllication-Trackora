import { AlertCircle, CheckCircle2, Loader2, RefreshCw } from 'lucide-react'
import { type FormEvent, useEffect, useState } from 'react'
import { AccessRestricted } from '@/components/common/AccessRestricted'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { organizationService } from '@/services/employeeService'
import { useAuthStore } from '@/stores/authStore'
import type { Organization } from '@/types/employee'
import { toFieldErrors, toUserMessage } from '@/utils/apiError'
import { cn } from '@/utils/cn'
import { departmentPermissions, formatDate } from '@/utils/employee'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE_PATTERN = /^\+?[0-9 ()-]{6,32}$/

const inputClass = (invalid: boolean) =>
  cn(
    'mt-1.5 w-full rounded-lg border bg-white px-3 py-2 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-ink-muted',
    invalid ? 'border-red-400 focus:ring-red-200' : 'border-line focus:border-brand-500 focus:ring-brand-100',
  )

function Form({ organization, canEdit, saved, onSaved, onEdited }: { organization: Organization; canEdit: boolean; saved: boolean; onSaved: (o: Organization) => void; onEdited: () => void }) {
  const fetchCurrentUser = useAuthStore((s) => s.fetchCurrentUser)
  const [name, setName] = useState(organization.name)
  const [email, setEmail] = useState(organization.email ?? '')
  const [phone, setPhone] = useState(organization.phone ?? '')
  const [errors, setErrors] = useState<{ name?: string; email?: string; phone?: string }>({})
  const [apiError, setApiError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (saving || !canEdit) return
    const n = name.trim(), e = email.trim(), p = phone.trim()
    const found: typeof errors = {}
    if (!n) found.name = 'Organization name is required.'
    else if (n.length > 255) found.name = 'Use 255 characters or fewer.'
    if (e && !EMAIL_PATTERN.test(e)) found.email = 'Enter a valid email address.'
    if (p && !PHONE_PATTERN.test(p)) found.phone = 'Use 6–32 digits; spaces, brackets, dashes and a leading + are allowed.'
    setErrors(found); setApiError(null); onEdited()
    if (Object.keys(found).length > 0) return

    // Only these three fields can ever be sent; slug, id and status are not part of the request.
    const changes: { name?: string; email?: string | null; phone?: string | null } = {}
    if (n !== organization.name) changes.name = n
    if (e !== (organization.email ?? '')) changes.email = e || null
    if (p !== (organization.phone ?? '')) changes.phone = p || null
    if (Object.keys(changes).length === 0) { setApiError('Nothing was changed.'); return }

    setSaving(true)
    try {
      const updated = await organizationService.update(changes)
      onSaved(updated)
      // Keep the header/sidebar organization name in sync with what the server now says.
      await fetchCurrentUser().catch(() => undefined)
    } catch (error) {
      const fieldErrors = toFieldErrors(error)
      if (Object.keys(fieldErrors).length > 0) { setErrors(fieldErrors); setApiError('Please fix the highlighted fields.') }
      else setApiError(toUserMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      {apiError && <div role="alert" className="flex gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"><AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden /><p>{apiError}</p></div>}
      {saved && <div role="status" className="flex items-center gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-800"><CheckCircle2 size={18} aria-hidden /> Organization settings saved.</div>}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label htmlFor="org_name" className="text-sm font-medium text-ink">Organization name</label>
          <input id="org_name" value={name} onChange={(ev) => { setName(ev.target.value); onEdited() }} disabled={!canEdit} aria-invalid={!!errors.name} className={inputClass(!!errors.name)} />
          {errors.name && <p className="mt-1 text-xs text-red-600">{errors.name}</p>}
        </div>
        <div>
          <label htmlFor="org_slug" className="text-sm font-medium text-ink">Organization slug</label>
          <input id="org_slug" value={organization.slug} readOnly disabled className={cn(inputClass(false), 'font-mono')} aria-describedby="org_slug-hint" />
          <p id="org_slug-hint" className="mt-1 text-xs text-ink-faint">Used to sign in. It cannot be changed.</p>
        </div>
        <div>
          <span className="text-sm font-medium text-ink">Account status</span>
          <div className="mt-3">
            <span data-testid="org-status" className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium', organization.is_active ? 'border-emerald-100 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-slate-100 text-slate-600')}>
              <span className={cn('h-1.5 w-1.5 rounded-full', organization.is_active ? 'bg-emerald-500' : 'bg-slate-400')} aria-hidden />
              {organization.is_active ? 'Active' : 'Inactive'}
            </span>
          </div>
        </div>
        <div>
          <label htmlFor="org_email" className="text-sm font-medium text-ink">Organization email</label>
          <input id="org_email" type="email" value={email} onChange={(ev) => { setEmail(ev.target.value); onEdited() }} disabled={!canEdit} placeholder={canEdit ? 'contact@company.com' : '—'} aria-invalid={!!errors.email} className={inputClass(!!errors.email)} />
          {errors.email && <p className="mt-1 text-xs text-red-600">{errors.email}</p>}
        </div>
        <div>
          <label htmlFor="org_phone" className="text-sm font-medium text-ink">Organization phone</label>
          <input id="org_phone" type="tel" value={phone} onChange={(ev) => { setPhone(ev.target.value); onEdited() }} disabled={!canEdit} placeholder={canEdit ? '+91 98765 43210' : '—'} aria-invalid={!!errors.phone} className={inputClass(!!errors.phone)} />
          {errors.phone && <p className="mt-1 text-xs text-red-600">{errors.phone}</p>}
        </div>
        <div>
          <span className="text-sm font-medium text-ink">Created</span>
          <p className="mt-2.5 text-sm text-ink-muted">{formatDate(organization.created_at.slice(0, 10))}</p>
        </div>
      </div>

      {canEdit ? (
        <div className="flex justify-end border-t border-line pt-4">
          <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-70">
            {saving && <Loader2 size={16} className="animate-spin" aria-hidden />} Save changes
          </button>
        </div>
      ) : (
        <p className="border-t border-line pt-4 text-xs text-ink-faint">Only administrators can change organization settings.</p>
      )}
    </form>
  )
}

export function OrganizationSettings() {
  const user = useAuthStore((s) => s.user)
  const { canViewOrganization, canEditOrganization } = departmentPermissions(user)
  const [tick, setTick] = useState(0)
  const [result, setResult] = useState<{ tick: number; organization: Organization | null; error: string | null } | null>(null)
  // Lives here (not in the form) because the form is re-created with the server's saved values after a save.
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    if (!canViewOrganization) return
    let cancelled = false
    organizationService
      .get()
      .then((organization) => { if (!cancelled) setResult({ tick, organization, error: null }) })
      .catch((e: unknown) => { if (!cancelled) setResult({ tick, organization: null, error: toUserMessage(e) }) })
    return () => { cancelled = true }
  }, [tick, canViewOrganization])

  if (!canViewOrganization) {
    return <AccessRestricted description="Organization settings are available to administrators." />
  }

  const loading = result?.tick !== tick
  return (
    <Card className="p-5">
      <h2 className="text-base font-semibold text-ink">Organization</h2>
      <div className="mt-4">
        {loading ? (
          <div className="space-y-3" aria-busy="true" aria-label="Loading organization">{Array.from({ length: 4 }, (_, i) => <div key={i} className="h-10 animate-pulse rounded-lg bg-slate-100" />)}</div>
        ) : result?.error || !result?.organization ? (
          <div role="alert" className="flex flex-col items-center py-8 text-center">
            <p className="text-sm font-semibold text-ink">Organization settings could not be loaded</p>
            <p className="mt-1 text-sm text-ink-muted">{result?.error}</p>
            <Button className="mt-4" onClick={() => setTick((t) => t + 1)}><RefreshCw size={16} aria-hidden /> Try again</Button>
          </div>
        ) : (
          <Form key={result.organization.updated_at} organization={result.organization} canEdit={canEditOrganization} saved={saved} onEdited={() => setSaved(false)} onSaved={(o) => { setResult({ tick, organization: o, error: null }); setSaved(true) }} />
        )}
      </div>
    </Card>
  )
}
