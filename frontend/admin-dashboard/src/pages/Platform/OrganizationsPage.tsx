import { useCallback, useEffect, useState } from 'react'
import { useLiveTick } from '@/hooks/useLive'
import {
  AlertCircle,
  Building2,
  Clock,
  Eye,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'

import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { PageHeader } from '@/components/common/PageHeader'
import { StatCard } from '@/components/common/StatCard'
import { OrganizationStatusBadge } from '@/pages/Platform/components/OrganizationStatusBadge'
import { SuspendConfirmModal } from '@/pages/Platform/components/SuspendConfirmModal'
import { platformService } from '@/services/platformService'
import type { PlatformOrganizationItem, PlatformOrganizationListResponse } from '@/types/platform'
import { toUserMessage } from '@/utils/apiError'
import { cn } from '@/utils/cn'

export default function OrganizationsPage() {
  const navigate = useNavigate()
  const [data, setData] = useState<PlatformOrganizationListResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<string>('ALL')
  const [page, setPage] = useState(1)
  const pageSize = 10

  const [suspendingOrg, setSuspendingOrg] = useState<PlatformOrganizationItem | null>(null)
  const [actionBusy, setActionBusy] = useState(false)
  const liveTick = useLiveTick()
  const [actionNotice, setActionNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  const runList = useCallback(
    () =>
      platformService.list({
        search: search.trim() || undefined,
        status: statusFilter === 'ALL' ? undefined : statusFilter,
        page,
        page_size: pageSize,
      }),
    [search, statusFilter, page],
  )

  // Manual refetch from event handlers (refresh button, activate/suspend). Setting loading here is
  // fine because it runs from an event, not synchronously inside an effect.
  const fetchData = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setData(await runList())
    } catch (err) {
      setError(toUserMessage(err))
    } finally {
      setLoading(false)
    }
  }, [runList])

  // Fetch when the query (search/status/page) changes. State is only set inside the promise
  // callbacks, never synchronously in the effect body (react-hooks/set-state-in-effect).
  useEffect(() => {
    let cancelled = false
    runList()
      .then((res) => {
        if (!cancelled) {
          setData(res)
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
  }, [runList, liveTick])

  const handleActivate = async (org: PlatformOrganizationItem) => {
    setActionBusy(true)
    setActionNotice(null)
    try {
      await platformService.updateStatus(org.id, { status: 'ACTIVE' })
      setActionNotice({ type: 'success', message: `Organization "${org.name}" has been activated.` })
      await fetchData()
    } catch (err) {
      setActionNotice({ type: 'error', message: toUserMessage(err) })
    } finally {
      setActionBusy(false)
    }
  }

  const handleConfirmSuspend = async (reason: string) => {
    if (!suspendingOrg) return
    setActionBusy(true)
    setActionNotice(null)
    try {
      await platformService.updateStatus(suspendingOrg.id, { status: 'SUSPENDED', reason })
      setActionNotice({
        type: 'success',
        message: `Organization "${suspendingOrg.name}" has been suspended. Member sessions have been invalidated.`,
      })
      setSuspendingOrg(null)
      await fetchData()
    } catch (err) {
      setActionNotice({ type: 'error', message: toUserMessage(err) })
    } finally {
      setActionBusy(false)
    }
  }

  const summary = data?.summary || {
    total_organizations: 0,
    active_organizations: 0,
    suspended_organizations: 0,
    pending_organizations: 0,
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.total / pageSize)) : 1

  return (
    <div className="space-y-6">
      <PageHeader
        title="Organizations"
        description="Manage organizations, accounts and platform access."
        actions={
          <Button
            variant="primary"
            onClick={() => navigate('/platform/organizations/new')}
            className="flex items-center gap-2"
          >
            <Plus size={16} />
            <span>Add Organization</span>
          </Button>
        }
      />

      {actionNotice && (
        <div
          role="status"
          className={cn(
            'flex items-center justify-between rounded-xl border p-4 text-sm',
            actionNotice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800',
          )}
        >
          <span>{actionNotice.message}</span>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            className="text-xs font-semibold hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          demo={false}
          label="Total Organizations"
          value={String(summary.total_organizations)}
          icon={Building2}
          hint="All registered tenants on platform"
        />
        <StatCard
          demo={false}
          label="Active Organizations"
          value={String(summary.active_organizations)}
          icon={ShieldCheck}
          hint="Operational with active access"
        />
        <StatCard
          demo={false}
          label="Suspended Organizations"
          value={String(summary.suspended_organizations)}
          icon={ShieldAlert}
          hint="Access blocked or revoked"
        />
        <StatCard
          demo={false}
          label="Pending Organizations"
          value={String(summary.pending_organizations)}
          icon={Clock}
          hint="Awaiting initial activation"
        />
      </div>

      {/* Search and Filters */}
      <Card className="p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-md">
            <Search
              size={18}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-muted pointer-events-none"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPage(1)
                setLoading(true)
              }}
              placeholder="Search by organization name, slug, or email…"
              className="w-full rounded-xl border border-line bg-slate-50/50 py-2 pl-10 pr-4 text-sm text-ink placeholder:text-ink-muted focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-500"
            />
          </div>

          <div className="flex items-center gap-3">
            <label htmlFor="status-filter" className="text-xs font-medium text-ink-muted">
              Status:
            </label>
            <select
              id="status-filter"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value)
                setPage(1)
                setLoading(true)
              }}
              className="rounded-xl border border-line bg-white px-3 py-2 text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
            >
              <option value="ALL">All Statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="SUSPENDED">Suspended</option>
              <option value="PENDING">Pending</option>
            </select>

            <Button
              variant="secondary"
              onClick={() => void fetchData()}
              disabled={loading}
              title="Refresh list"
              className="p-2"
            >
              <RefreshCw size={16} className={cn(loading && 'animate-spin')} />
            </Button>
          </div>
        </div>
      </Card>

      {/* Table Section */}
      <Card className="overflow-hidden">
        {loading && !data ? (
          <div className="p-8 text-center">
            <RefreshCw className="mx-auto h-8 w-8 animate-spin text-brand-600" />
            <p className="mt-2 text-sm text-ink-muted">Loading organizations…</p>
          </div>
        ) : error ? (
          <div className="p-8 text-center space-y-3">
            <AlertCircle className="mx-auto h-8 w-8 text-rose-500" />
            <p className="text-sm font-medium text-rose-600">{error}</p>
            <Button variant="secondary" onClick={() => void fetchData()}>
              Try again
            </Button>
          </div>
        ) : !data || data.items.length === 0 ? (
          <EmptyState
            icon={Building2}
            title="No organizations found"
            description={
              search || statusFilter !== 'ALL'
                ? 'No organizations match your current search or status filter.'
                : 'There are no customer organizations registered on the platform yet.'
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-slate-50/70 text-xs font-semibold text-ink-muted uppercase tracking-wider">
                <tr>
                  <th scope="col" className="px-5 py-3.5">
                    Organization Name
                  </th>
                  <th scope="col" className="px-5 py-3.5">
                    Slug
                  </th>
                  <th scope="col" className="px-5 py-3.5">
                    Email
                  </th>
                  <th scope="col" className="px-5 py-3.5">
                    Admin
                  </th>
                  <th scope="col" className="px-5 py-3.5 text-center">
                    Employees
                  </th>
                  <th scope="col" className="px-5 py-3.5">
                    Created Date
                  </th>
                  <th scope="col" className="px-5 py-3.5">
                    Status
                  </th>
                  <th scope="col" className="px-5 py-3.5 text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-ink">
                {data.items.map((org) => (
                  <tr key={org.id} className="hover:bg-slate-50/60 transition-colors">
                    <td className="px-5 py-4">
                      <Link
                        to={`/platform/organizations/${org.id}`}
                        className="font-medium text-brand-600 hover:text-brand-700 hover:underline"
                      >
                        {org.name}
                      </Link>
                      {org.country && (
                        <p className="text-xs text-ink-muted">{org.country}</p>
                      )}
                    </td>
                    <td className="px-5 py-4 font-mono text-xs text-ink-muted">
                      {org.slug}
                    </td>
                    <td className="px-5 py-4 text-ink-muted">
                      {org.email || '—'}
                    </td>
                    <td className="px-5 py-4">
                      {org.admin ? (
                        <div>
                          <p className="font-medium text-xs text-ink">{org.admin.name || 'Admin'}</p>
                          <p className="text-xs text-ink-muted">{org.admin.email}</p>
                        </div>
                      ) : (
                        <span className="text-xs text-ink-faint">None</span>
                      )}
                    </td>
                    <td className="px-5 py-4 text-center">
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-ink">
                        <Users size={12} className="text-ink-muted" />
                        {org.employee_count}
                      </span>
                    </td>
                    <td className="px-5 py-4 text-xs text-ink-muted">
                      {new Date(org.created_at).toLocaleDateString(undefined, {
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric',
                      })}
                    </td>
                    <td className="px-5 py-4">
                      <OrganizationStatusBadge status={org.status} />
                    </td>
                    <td className="px-5 py-4 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => navigate(`/platform/organizations/${org.id}`)}
                          className="rounded-lg p-1.5 text-ink-muted hover:bg-slate-100 hover:text-ink"
                          title="View Details"
                          aria-label="View Details"
                        >
                          <Eye size={16} />
                        </button>

                        {org.slug === 'platform' ? (
                          <span className="rounded-lg px-2.5 py-1 text-xs font-medium text-slate-400">
                            Platform Root
                          </span>
                        ) : org.status === 'ACTIVE' ? (
                          <button
                            type="button"
                            onClick={() => setSuspendingOrg(org)}
                            disabled={actionBusy}
                            className="rounded-lg px-2.5 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50"
                          >
                            Suspend
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleActivate(org)}
                            disabled={actionBusy}
                            className="rounded-lg px-2.5 py-1 text-xs font-medium text-emerald-600 hover:bg-emerald-50"
                          >
                            Activate
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination footer */}
        {data && data.total > 0 && (
          <div className="flex flex-col items-center justify-between gap-3 border-t border-line px-5 py-3.5 sm:flex-row text-xs text-ink-muted">
            <p>
              Showing <span className="font-medium text-ink">{(page - 1) * pageSize + 1}</span> to{' '}
              <span className="font-medium text-ink">{Math.min(page * pageSize, data.total)}</span> of{' '}
              <span className="font-medium text-ink">{data.total}</span> organizations
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                disabled={page <= 1 || loading}
                onClick={() => { setPage((p) => Math.max(1, p - 1)); setLoading(true) }}
                className="px-2.5 py-1 text-xs"
              >
                Previous
              </Button>
              <span className="px-2 text-ink-muted">
                Page {page} of {totalPages}
              </span>
              <Button
                variant="secondary"
                disabled={page >= totalPages || loading}
                onClick={() => { setPage((p) => Math.min(totalPages, p + 1)); setLoading(true) }}
                className="px-2.5 py-1 text-xs"
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* Confirmation Modal */}
      {suspendingOrg && (
        <SuspendConfirmModal
          organization={suspendingOrg}
          onClose={() => setSuspendingOrg(null)}
          onConfirm={handleConfirmSuspend}
          busy={actionBusy}
        />
      )}
    </div>
  )
}
