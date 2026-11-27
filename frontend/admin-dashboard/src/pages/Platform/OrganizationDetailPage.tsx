import { useCallback, useEffect, useState } from 'react'
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Edit2,
  Globe,
  Mail,
  Phone,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  User,
  Users,
} from 'lucide-react'
import { useNavigate, useParams } from 'react-router-dom'

import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { Modal } from '@/components/common/Modal'
import { PageHeader } from '@/components/common/PageHeader'
import { StatCard } from '@/components/common/StatCard'
import { OrganizationStatusBadge } from '@/pages/Platform/components/OrganizationStatusBadge'
import { SuspendConfirmModal } from '@/pages/Platform/components/SuspendConfirmModal'
import { platformService } from '@/services/platformService'
import type { PlatformOrganizationDetail, UpdateOrganizationInput } from '@/types/platform'
import { toUserMessage } from '@/utils/apiError'
import { cn } from '@/utils/cn'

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

export default function OrganizationDetailPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()

  const [org, setOrg] = useState<PlatformOrganizationDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [editModalOpen, setEditModalOpen] = useState(false)
  const [editForm, setEditForm] = useState<UpdateOrganizationInput>({})
  const [editBusy, setEditBusy] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)

  const [suspending, setSuspending] = useState(false)
  const [actionBusy, setActionBusy] = useState(false)
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  const applyOrg = useCallback((data: PlatformOrganizationDetail) => {
    setOrg(data)
    setEditForm({
      name: data.name,
      email: data.email || '',
      phone: data.phone || '',
      country: data.country || '',
      timezone: data.timezone || 'UTC',
    })
  }, [])

  // Manual refetch from event handlers (activate/suspend/edit save). Setting loading here is fine
  // because it runs from an event, not synchronously inside an effect.
  const fetchDetail = useCallback(async () => {
    if (!id) return
    setLoading(true)
    setError(null)
    try {
      applyOrg(await platformService.get(id))
    } catch (err) {
      setError(toUserMessage(err))
    } finally {
      setLoading(false)
    }
  }, [id, applyOrg])

  // Load when the :id route param changes. State is only set inside the promise callbacks, never
  // synchronously in the effect body (react-hooks/set-state-in-effect).
  useEffect(() => {
    if (!id) return
    let cancelled = false
    platformService
      .get(id)
      .then((data) => {
        if (!cancelled) {
          applyOrg(data)
          setError(null)
        }
      })
      .catch((err) => {
        if (!cancelled) setError(toUserMessage(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [id, applyOrg])

  const handleActivate = async () => {
    if (!org) return
    setActionBusy(true)
    setNotice(null)
    try {
      await platformService.updateStatus(org.id, { status: 'ACTIVE' })
      setNotice({ type: 'success', message: `Organization "${org.name}" has been activated.` })
      await fetchDetail()
    } catch (err) {
      setNotice({ type: 'error', message: toUserMessage(err) })
    } finally {
      setActionBusy(false)
    }
  }

  const handleConfirmSuspend = async (reason: string) => {
    if (!org) return
    setActionBusy(true)
    setNotice(null)
    try {
      await platformService.updateStatus(org.id, { status: 'SUSPENDED', reason })
      setNotice({
        type: 'success',
        message: `Organization "${org.name}" has been suspended. Member sessions have been invalidated.`,
      })
      setSuspending(false)
      await fetchDetail()
    } catch (err) {
      setNotice({ type: 'error', message: toUserMessage(err) })
    } finally {
      setActionBusy(false)
    }
  }

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!org) return
    setEditBusy(true)
    setEditError(null)
    try {
      await platformService.update(org.id, editForm)
      setEditModalOpen(false)
      setNotice({ type: 'success', message: 'Organization details updated successfully.' })
      await fetchDetail()
    } catch (err) {
      setEditError(toUserMessage(err))
    } finally {
      setEditBusy(false)
    }
  }

  if (loading && !org) {
    return (
      <div className="p-12 text-center">
        <RefreshCw className="mx-auto h-8 w-8 animate-spin text-brand-600" />
        <p className="mt-2 text-sm text-ink-muted">Loading organization details…</p>
      </div>
    )
  }

  if (error || !org) {
    return (
      <div className="mx-auto max-w-xl p-8 text-center space-y-4">
        <AlertCircle className="mx-auto h-10 w-10 text-rose-500" />
        <h2 className="text-lg font-semibold text-ink">Could not load organization</h2>
        <p className="text-sm text-ink-muted">{error || 'Organization not found'}</p>
        <Button variant="secondary" onClick={() => navigate('/platform/organizations')}>
          Back to Organizations
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-6">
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
        title={org.name}
        description={`Slug: ${org.slug} • Tenant ID: ${org.id}`}
        actions={
          <div className="flex items-center gap-2.5">
            <Button
              variant="secondary"
              onClick={() => setEditModalOpen(true)}
              className="flex items-center gap-1.5"
            >
              <Edit2 size={15} />
              <span>Edit Details</span>
            </Button>

            {org.slug !== 'platform' && (
              org.status === 'ACTIVE' ? (
                <button
                  type="button"
                  onClick={() => setSuspending(true)}
                  disabled={actionBusy}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3.5 py-2 text-sm font-medium text-rose-600 hover:bg-rose-50 shadow-card transition-colors disabled:opacity-50"
                >
                  <ShieldAlert size={16} />
                  <span>Suspend</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleActivate()}
                  disabled={actionBusy}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-700 shadow-card transition-colors disabled:opacity-50"
                >
                  <ShieldCheck size={16} />
                  <span>Activate</span>
                </button>
              )
            )}
          </div>
        }
      />

      {notice && (
        <div
          role="status"
          className={cn(
            'flex items-center justify-between rounded-xl border p-4 text-sm',
            notice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800',
          )}
        >
          <span>{notice.message}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-xs font-semibold hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Top Metric Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="p-5">
          <p className="text-xs font-semibold uppercase text-ink-muted">Account Status</p>
          <div className="mt-2 flex items-center gap-2">
            <OrganizationStatusBadge status={org.status} className="text-sm px-3 py-1" />
          </div>
          <p className="mt-2 text-xs text-ink-faint">
            {org.is_active ? 'Active login and tracking' : 'Access blocked'}
          </p>
        </Card>

        <StatCard
          demo={false}
          label="Total Employees"
          value={String(org.employee_count)}
          icon={Users}
          hint="Enrolled workforce profiles"
        />

        <StatCard
          demo={false}
          label="Total Departments"
          value={String(org.department_count)}
          icon={Building2}
          hint="Organizational units"
        />

        <Card className="p-5">
          <p className="text-xs font-semibold uppercase text-ink-muted">Last Activity</p>
          <div className="mt-2 flex items-center gap-1.5 text-ink font-semibold">
            <Activity size={18} className="text-brand-600" />
            <span className="text-sm">
              {org.last_activity_at
                ? new Date(org.last_activity_at).toLocaleString(undefined, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })
                : 'Never'}
            </span>
          </div>
          <p className="mt-2 text-xs text-ink-faint">Latest activity or attendance record</p>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Left Column: Organization & Admin info (2 spans) */}
        <div className="space-y-6 lg:col-span-2">
          {/* Organization Information */}
          <Card className="p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <h2 className="text-base font-semibold text-ink">Organization Information</h2>
              <span className="font-mono text-xs text-ink-muted">Slug: {org.slug}</span>
            </div>

            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 text-sm">
              <div>
                <dt className="text-xs font-semibold uppercase text-ink-muted">Organization Name</dt>
                <dd className="mt-1 font-medium text-ink">{org.name}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-ink-muted">Contact Email</dt>
                <dd className="mt-1 font-medium text-ink flex items-center gap-1.5">
                  <Mail size={14} className="text-ink-muted" />
                  {org.email || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-ink-muted">Phone Number</dt>
                <dd className="mt-1 font-medium text-ink flex items-center gap-1.5">
                  <Phone size={14} className="text-ink-muted" />
                  {org.phone || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-ink-muted">Country</dt>
                <dd className="mt-1 font-medium text-ink flex items-center gap-1.5">
                  <Globe size={14} className="text-ink-muted" />
                  {org.country || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-ink-muted">Time Zone</dt>
                <dd className="mt-1 font-medium text-ink flex items-center gap-1.5">
                  <Clock size={14} className="text-ink-muted" />
                  {org.timezone}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-ink-muted">Registered Date</dt>
                <dd className="mt-1 font-medium text-ink flex items-center gap-1.5">
                  <Calendar size={14} className="text-ink-muted" />
                  {new Date(org.created_at).toLocaleDateString(undefined, {
                    year: 'numeric',
                    month: 'long',
                    day: 'numeric',
                  })}
                </dd>
              </div>
            </dl>
          </Card>

          {/* Departments Breakdown */}
          <Card className="p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <h2 className="text-base font-semibold text-ink">Departments ({org.departments.length})</h2>
            </div>

            {org.departments.length === 0 ? (
              <p className="text-sm text-ink-muted">No departments created by this tenant yet.</p>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {org.departments.map((d) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between rounded-xl border border-line bg-slate-50/50 p-3.5"
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-white border border-line text-ink-muted">
                        <Building2 size={14} />
                      </div>
                      <span className="text-sm font-medium text-ink">{d.name}</span>
                    </div>
                    <span className="text-xs text-ink-muted">
                      {d.employee_count} {d.employee_count === 1 ? 'employee' : 'employees'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* Account History Timeline */}
          <Card className="p-6 space-y-4">
            <div className="border-b border-line pb-3">
              <h2 className="text-base font-semibold text-ink">Account History & Audit</h2>
              <p className="text-xs text-ink-muted">Lifecycle events and administrative status changes.</p>
            </div>

            <ol className="relative border-l border-line ml-3 space-y-6">
              {org.account_history.map((evt) => (
                <li key={evt.id} className="ml-6">
                  <span className="absolute -left-3 flex h-6 w-6 items-center justify-center rounded-full bg-brand-50 border border-brand-200 text-brand-600">
                    <CheckCircle2 size={14} />
                  </span>
                  <div className="flex flex-col gap-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-ink uppercase tracking-wide">
                        {evt.action}
                      </span>
                      <span className="text-xs text-ink-faint">
                        {new Date(evt.timestamp).toLocaleString(undefined, {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                      </span>
                    </div>
                    <p className="text-sm text-ink-muted">{evt.description}</p>
                    <p className="text-xs text-ink-faint">By: {evt.actor}</p>
                  </div>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        {/* Right Column: Organization Administrator (1 span) */}
        <div className="space-y-6">
          <Card className="p-6 space-y-4">
            <div className="flex items-center gap-2.5 border-b border-line pb-3">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
                <User size={18} />
              </div>
              <div>
                <h2 className="text-base font-semibold text-ink">Organization Admin</h2>
                <p className="text-xs text-ink-muted">Primary tenant administrator account.</p>
              </div>
            </div>

            {org.admin ? (
              <div className="space-y-3 text-sm">
                <div>
                  <p className="text-xs font-semibold uppercase text-ink-muted">Full Name</p>
                  <p className="mt-0.5 font-medium text-ink">{org.admin.name || 'Admin User'}</p>
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase text-ink-muted">Email Address</p>
                  <p className="mt-0.5 font-medium text-ink">{org.admin.email}</p>
                </div>
                {org.admin.phone && (
                  <div>
                    <p className="text-xs font-semibold uppercase text-ink-muted">Phone Number</p>
                    <p className="mt-0.5 font-medium text-ink">{org.admin.phone}</p>
                  </div>
                )}
                <div>
                  <p className="text-xs font-semibold uppercase text-ink-muted">User ID</p>
                  <p className="mt-0.5 font-mono text-xs text-ink-muted">{org.admin.id}</p>
                </div>
              </div>
            ) : (
              <p className="text-sm text-ink-muted">No administrator user assigned.</p>
            )}
          </Card>

          <Card className="p-6 space-y-3 bg-slate-50/60">
            <h3 className="text-sm font-semibold text-ink flex items-center gap-1.5">
              <Shield size={16} className="text-brand-600" />
              Multi-Tenant Isolation Notice
            </h3>
            <p className="text-xs text-ink-muted leading-relaxed">
              This organization operates in its own tenant space. Data records, employee telemetry, and attendance events are restricted to organization ID{' '}
              <code className="text-ink font-mono text-[11px]">{org.id}</code>.
            </p>
          </Card>
        </div>
      </div>

      {/* Edit Organization Modal */}
      {editModalOpen && (
        <Modal
          title="Edit Organization Details"
          description={`Update profile for ${org.name}`}
          onClose={() => setEditModalOpen(false)}
          busy={editBusy}
        >
          <form onSubmit={handleEditSubmit} className="space-y-4 p-6">
            {editError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
                {editError}
              </div>
            )}

            <div>
              <label htmlFor="edit-name" className="block text-xs font-semibold uppercase text-ink-muted">
                Organization Name
              </label>
              <input
                id="edit-name"
                type="text"
                required
                value={editForm.name || ''}
                onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                className="mt-1 w-full rounded-xl border border-line p-2.5 text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
            </div>

            <div>
              <label htmlFor="edit-email" className="block text-xs font-semibold uppercase text-ink-muted">
                Contact Email
              </label>
              <input
                id="edit-email"
                type="email"
                value={editForm.email || ''}
                onChange={(e) => setEditForm((f) => ({ ...f, email: e.target.value }))}
                className="mt-1 w-full rounded-xl border border-line p-2.5 text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="edit-phone" className="block text-xs font-semibold uppercase text-ink-muted">
                  Phone
                </label>
                <input
                  id="edit-phone"
                  type="tel"
                  value={editForm.phone || ''}
                  onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-line p-2.5 text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
                />
              </div>

              <div>
                <label htmlFor="edit-country" className="block text-xs font-semibold uppercase text-ink-muted">
                  Country
                </label>
                <input
                  id="edit-country"
                  type="text"
                  value={editForm.country || ''}
                  onChange={(e) => setEditForm((f) => ({ ...f, country: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-line p-2.5 text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
                />
              </div>
            </div>

            <div>
              <label htmlFor="edit-timezone" className="block text-xs font-semibold uppercase text-ink-muted">
                Time Zone
              </label>
              <select
                id="edit-timezone"
                value={editForm.timezone || 'UTC'}
                onChange={(e) => setEditForm((f) => ({ ...f, timezone: e.target.value }))}
                className="mt-1 w-full rounded-xl border border-line bg-white p-2.5 text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
              >
                {COMMON_TIMEZONES.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-end gap-3 pt-4">
              <Button
                variant="secondary"
                onClick={() => setEditModalOpen(false)}
                disabled={editBusy}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                type="submit"
                disabled={editBusy}
              >
                {editBusy ? 'Saving…' : 'Save Changes'}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {/* Suspension Confirmation Modal */}
      {suspending && (
        <SuspendConfirmModal
          organization={org}
          onClose={() => setSuspending(false)}
          onConfirm={handleConfirmSuspend}
          busy={actionBusy}
        />
      )}
    </div>
  )
}
