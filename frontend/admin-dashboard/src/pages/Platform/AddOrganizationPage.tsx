import { useState } from 'react'
import {
  ArrowLeft,
  Building2,
  Check,
  Copy,
  KeyRound,
  Shield,
  User,
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'

import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { Modal } from '@/components/common/Modal'
import { PageHeader } from '@/components/common/PageHeader'
import { platformService } from '@/services/platformService'
import type { CreateOrganizationResponse, PlatformOrganizationStatus } from '@/types/platform'
import { toUserMessage } from '@/utils/apiError'

const COMMON_TIMEZONES = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Europe/Paris',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
]

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 60)
}

export default function AddOrganizationPage() {
  const navigate = useNavigate()

  // Form state
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false)
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [country, setCountry] = useState('')
  const [timezone, setTimezone] = useState('UTC')

  const [adminFullName, setAdminFullName] = useState('')
  const [adminEmail, setAdminEmail] = useState('')
  const [adminPhone, setAdminPhone] = useState('')

  const [status, setStatus] = useState<PlatformOrganizationStatus>('PENDING')

  // Submission state
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [successResult, setSuccessResult] = useState<CreateOrganizationResponse | null>(null)
  const [copied, setCopied] = useState(false)

  const handleNameChange = (val: string) => {
    setName(val)
    if (!slugManuallyEdited) {
      setSlug(slugify(val))
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)

    if (!name.trim()) {
      setError('Organization Name is required.')
      return
    }
    if (!slug.trim()) {
      setError('Organization Slug is required.')
      return
    }
    if (!email.trim()) {
      setError('Organization Email is required.')
      return
    }
    if (!adminFullName.trim()) {
      setError('Admin Full Name is required.')
      return
    }
    if (!adminEmail.trim()) {
      setError('Admin Email is required.')
      return
    }

    setSubmitting(true)
    try {
      const res = await platformService.create({
        name: name.trim(),
        slug: slug.trim(),
        email: email.trim(),
        phone: phone.trim() || undefined,
        country: country.trim() || undefined,
        timezone,
        admin_full_name: adminFullName.trim(),
        admin_email: adminEmail.trim(),
        admin_phone: adminPhone.trim() || undefined,
        status,
      })
      setSuccessResult(res)
    } catch (err) {
      setError(toUserMessage(err))
    } finally {
      setSubmitting(false)
    }
  }

  const handleCopyCredentials = () => {
    if (!successResult) return
    const text = `Trackora Login Credentials:\nOrganization Slug: ${successResult.organization.slug}\nAdmin Email: ${successResult.organization.admin?.email}\nTemporary Password: ${successResult.temporary_password}`
    void navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2500)
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => navigate('/platform/organizations')}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted hover:text-ink"
        >
          <ArrowLeft size={14} />
          Back to Organizations
        </button>
      </div>

      <PageHeader
        title="Create New Organization"
        description="Register a new organization on the Trackora platform."
      />

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Section A: Organization Details */}
        <Card className="p-6 space-y-4">
          <div className="flex items-center gap-2.5 border-b border-line pb-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
              <Building2 size={18} />
            </div>
            <div>
              <h2 className="text-base font-semibold text-ink">Section A – Organization Details</h2>
              <p className="text-xs text-ink-muted">Core profile and operational settings of the tenant.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="org-name" className="block text-xs font-semibold uppercase text-ink-muted">
                Organization Name <span className="text-rose-500">*</span>
              </label>
              <input
                id="org-name"
                type="text"
                required
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder="e.g. Acme Corporation"
                className="mt-1 w-full rounded-xl border border-line p-2.5 text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
            </div>

            <div>
              <label htmlFor="org-slug" className="block text-xs font-semibold uppercase text-ink-muted">
                Organization Slug <span className="text-rose-500">*</span>
              </label>
              <input
                id="org-slug"
                type="text"
                required
                value={slug}
                onChange={(e) => {
                  setSlug(e.target.value)
                  setSlugManuallyEdited(true)
                }}
                placeholder="e.g. acme-corp"
                className="mt-1 w-full rounded-xl border border-line p-2.5 font-mono text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
              <p className="mt-1 text-xs text-ink-faint">Used as the unique login slug: [slug].trackora</p>
            </div>

            <div>
              <label htmlFor="org-email" className="block text-xs font-semibold uppercase text-ink-muted">
                Organization Contact Email <span className="text-rose-500">*</span>
              </label>
              <input
                id="org-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="contact@acme.com"
                className="mt-1 w-full rounded-xl border border-line p-2.5 text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
            </div>

            <div>
              <label htmlFor="org-phone" className="block text-xs font-semibold uppercase text-ink-muted">
                Organization Phone
              </label>
              <input
                id="org-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+1 (555) 000-0000"
                className="mt-1 w-full rounded-xl border border-line p-2.5 text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
            </div>

            <div>
              <label htmlFor="org-country" className="block text-xs font-semibold uppercase text-ink-muted">
                Country
              </label>
              <input
                id="org-country"
                type="text"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                placeholder="e.g. United States, India, Germany"
                className="mt-1 w-full rounded-xl border border-line p-2.5 text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
            </div>

            <div>
              <label htmlFor="org-timezone" className="block text-xs font-semibold uppercase text-ink-muted">
                Time Zone <span className="text-rose-500">*</span>
              </label>
              <select
                id="org-timezone"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="mt-1 w-full rounded-xl border border-line bg-white p-2.5 text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
              >
                {COMMON_TIMEZONES.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-ink-faint">Attendance cut-offs and daily resets use this time zone.</p>
            </div>
          </div>
        </Card>

        {/* Section B: Initial Organization Administrator */}
        <Card className="p-6 space-y-4">
          <div className="flex items-center gap-2.5 border-b border-line pb-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
              <User size={18} />
            </div>
            <div>
              <h2 className="text-base font-semibold text-ink">Section B – Initial Organization Administrator</h2>
              <p className="text-xs text-ink-muted">Creates the primary tenant administrator account securely.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="admin-name" className="block text-xs font-semibold uppercase text-ink-muted">
                Admin Full Name <span className="text-rose-500">*</span>
              </label>
              <input
                id="admin-name"
                type="text"
                required
                value={adminFullName}
                onChange={(e) => setAdminFullName(e.target.value)}
                placeholder="e.g. Alice Vance"
                className="mt-1 w-full rounded-xl border border-line p-2.5 text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
            </div>

            <div>
              <label htmlFor="admin-email" className="block text-xs font-semibold uppercase text-ink-muted">
                Admin Email <span className="text-rose-500">*</span>
              </label>
              <input
                id="admin-email"
                type="email"
                required
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
                placeholder="alice@acme.com"
                className="mt-1 w-full rounded-xl border border-line p-2.5 text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
            </div>

            <div>
              <label htmlFor="admin-phone" className="block text-xs font-semibold uppercase text-ink-muted">
                Admin Phone <span className="text-xs font-normal text-ink-muted">(optional)</span>
              </label>
              <input
                id="admin-phone"
                type="tel"
                value={adminPhone}
                onChange={(e) => setAdminPhone(e.target.value)}
                placeholder="+1 (555) 000-0001"
                className="mt-1 w-full rounded-xl border border-line p-2.5 text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-ink-muted flex items-center gap-2.5">
              <KeyRound size={20} className="shrink-0 text-brand-600" />
              <span>A secure, random 16-character temporary password will be cryptographically generated and presented once upon creation.</span>
            </div>
          </div>
        </Card>

        {/* Section C: Account Configuration */}
        <Card className="p-6 space-y-4">
          <div className="flex items-center gap-2.5 border-b border-line pb-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
              <Shield size={18} />
            </div>
            <div>
              <h2 className="text-base font-semibold text-ink">Section C – Account Configuration</h2>
              <p className="text-xs text-ink-muted">Initial platform lifecycle state for this tenant.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="account-status" className="block text-xs font-semibold uppercase text-ink-muted">
                Initial Account Status
              </label>
              <select
                id="account-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as PlatformOrganizationStatus)}
                className="mt-1 w-full rounded-xl border border-line bg-white p-2.5 text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
              >
                <option value="PENDING">Pending (Recommended until setup confirmed)</option>
                <option value="ACTIVE">Active (Immediate platform access)</option>
              </select>
              <p className="mt-1 text-xs text-ink-faint">
                Pending accounts cannot log in until explicitly activated by Platform SUPER_ADMIN.
              </p>
            </div>
          </div>
        </Card>

        {/* Actions */}
        <div className="flex items-center justify-end gap-3 pt-2">
          <Button
            variant="secondary"
            onClick={() => navigate('/platform/organizations')}
            disabled={submitting}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            disabled={submitting}
            className="min-w-32"
          >
            {submitting ? 'Creating…' : 'Create Organization'}
          </Button>
        </div>
      </form>

      {/* Post-Creation Success Credentials Modal */}
      {successResult && (
        <Modal
          title="Organization Created Successfully"
          description={`Organization "${successResult.organization.name}" has been registered.`}
          onClose={() => navigate('/platform/organizations')}
        >
          <div className="space-y-5 p-6">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-800 space-y-1">
              <p className="font-semibold text-emerald-900 text-sm">Initial Administrator Credentials</p>
              <p>These temporary credentials have been generated and will not be displayed again. Please copy and provide them securely to the organization administrator.</p>
            </div>

            <div className="space-y-3 rounded-xl border border-line bg-slate-50 p-4 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase text-ink-muted">Organization Slug</span>
                <span className="font-mono text-xs font-semibold text-ink">{successResult.organization.slug}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase text-ink-muted">Admin Email</span>
                <span className="font-medium text-ink">{successResult.organization.admin?.email}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase text-ink-muted">Temporary Password</span>
                <span className="font-mono text-xs font-bold text-brand-600 bg-white px-2 py-0.5 rounded border border-line">
                  {successResult.temporary_password}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <Button
                variant="secondary"
                onClick={handleCopyCredentials}
                className="flex items-center gap-2 text-xs"
              >
                {copied ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                <span>{copied ? 'Copied to Clipboard!' : 'Copy Credentials'}</span>
              </Button>

              <Button
                variant="primary"
                onClick={() => navigate('/platform/organizations')}
              >
                Go to Organizations
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
