import { AlertCircle, CheckCircle2, ChevronLeft, ChevronRight, Lock, RefreshCw, Search, UserPlus, UserRound, Users } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { PageHeader } from '@/components/common/PageHeader'
import { ConfirmDialog } from '@/components/employees/ConfirmDialog'
import { EmployeeDirectoryTable, EmployeeTableSkeleton } from '@/components/employees/EmployeeDirectoryTable'
import { EmployeeFormModal } from '@/components/employees/EmployeeFormModal'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { useDepartments } from '@/hooks/useDepartments'
import { employeeService } from '@/services/employeeService'
import { useAuthStore } from '@/stores/authStore'
import type { EmployeeRecord, EmploymentStatus, Page } from '@/types/employee'
import { toUserMessage } from '@/utils/apiError'
import { employeePermissions, fullName, STATUS_LABELS, STATUS_OPTIONS } from '@/utils/employee'
import { useLiveTick } from '@/hooks/useLive'

const PAGE_SIZE = 10

interface Counts {
  total: number
  active: number
  inactive: number
  onLeave: number
}

const selectClass = 'rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink focus:border-brand-500 focus:outline-none'

function EmployeeDirectory() {
  const user = useAuthStore((s) => s.user)
  const { canCreate, canEdit, canDelete, canResetPassword, limitedEdit } = employeePermissions(user)
  const { departments, loading: departmentsLoading, error: departmentsError, reload: reloadDepartments } = useDepartments()

  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search.trim())
  // /employees?department=<id> (linked from the Departments page) pre-selects the department filter.
  const [searchParams] = useSearchParams()
  const [departmentId, setDepartmentId] = useState(searchParams.get('department') ?? '')
  const [status, setStatus] = useState<EmploymentStatus | ''>('')
  const [pageNumber, setPageNumber] = useState(1)

  const [result, setResult] = useState<{ key: string; data: Page<EmployeeRecord> | null; error: string | null } | null>(null)
  const [reloadTick, setReloadTick] = useState(0)
  const liveTick = useLiveTick()
  const [counts, setCounts] = useState<Counts | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [formTarget, setFormTarget] = useState<EmployeeRecord | 'new' | null>(null)
  const [deactivateTarget, setDeactivateTarget] = useState<EmployeeRecord | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<EmployeeRecord | null>(null)
  const [actionBusy, setActionBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  // The "loading" state is derived: it is true whenever the last result belongs to a different request.
  const requestKey = JSON.stringify([pageNumber, debouncedSearch, departmentId, status, reloadTick])
  const data = result?.data ?? null
  const loading = result?.key !== requestKey
  const error = result && result.key === requestKey ? result.error : null

  useEffect(() => {
    let cancelled = false
    employeeService
      .list({
        page: pageNumber,
        page_size: PAGE_SIZE,
        search: debouncedSearch,
        department_id: departmentId || undefined,
        employment_status: status || undefined,
      })
      .then((page) => {
        if (cancelled) return
        // Deleting the last row of the last page leaves an empty page: step back.
        if (page.items.length === 0 && pageNumber > 1 && page.pages > 0) {
          setPageNumber(page.pages)
          return
        }
        setResult({ key: requestKey, data: page, error: null })
      })
      .catch((e: unknown) => {
        if (!cancelled) setResult({ key: requestKey, data: null, error: toUserMessage(e) })
      })
    return () => { cancelled = true }
  }, [pageNumber, debouncedSearch, departmentId, status, requestKey, liveTick])

  useEffect(() => {
    let cancelled = false
    Promise.all([
      employeeService.countByStatus(),
      employeeService.countByStatus('ACTIVE'),
      employeeService.countByStatus('INACTIVE'),
      employeeService.countByStatus('ON_LEAVE'),
    ])
      .then(([total, active, inactive, onLeave]) => { if (!cancelled) setCounts({ total, active, inactive, onLeave }) })
      .catch(() => { if (!cancelled) setCounts(null) })
    return () => { cancelled = true }
  }, [reloadTick, liveTick])

  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => setNotice(null), 5000)
    return () => clearTimeout(id)
  }, [notice])

  const refreshAll = () => setReloadTick((t) => t + 1)
  const resetPage = () => setPageNumber(1)

  async function confirmDeactivate() {
    if (!deactivateTarget) return
    setActionBusy(true)
    setActionError(null)
    try {
      await employeeService.update(deactivateTarget.id, { employment_status: 'INACTIVE' })
      setNotice(`${fullName(deactivateTarget)} was marked inactive.`)
      setDeactivateTarget(null)
      refreshAll()
    } catch (e) {
      setActionError(toUserMessage(e))
    } finally {
      setActionBusy(false)
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return
    setActionBusy(true)
    setActionError(null)
    try {
      await employeeService.remove(deleteTarget.id)
      setNotice(`${fullName(deleteTarget)} was deleted.`)
      setDeleteTarget(null)
      refreshAll()
    } catch (e) {
      setActionError(toUserMessage(e))
    } finally {
      setActionBusy(false)
    }
  }

  const filtersActive = !!(debouncedSearch || departmentId || status)
  const items = data?.items ?? []
  const from = data && data.total > 0 ? (data.page - 1) * data.page_size + 1 : 0
  const to = data ? (data.page - 1) * data.page_size + items.length : 0

  const stats: Array<{ label: string; value: number | undefined }> = [
    { label: 'Total employees', value: counts?.total },
    { label: 'Active', value: counts?.active },
    { label: 'Inactive', value: counts?.inactive },
    { label: 'On leave', value: counts?.onLeave },
  ]

  return (
    <>
      <PageHeader
        title="Employee Management"
        description="Add, review and update the people in your organization."
        actions={canCreate ? (
          <Button variant="primary" onClick={() => { setActionError(null); reloadDepartments(); setFormTarget('new') }}>
            <UserPlus size={16} aria-hidden /> Add Employee
          </Button>
        ) : undefined}
      />

      {notice && (
        <div role="status" className="flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 size={18} aria-hidden /> {notice}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map((s) => (
          <Card key={s.label} className="px-5 py-4">
            <p className="text-sm text-ink-muted">{s.label}</p>
            <p className="mt-1 text-2xl font-semibold text-ink" data-testid={`stat-${s.label.toLowerCase().replace(/\s+/g, '-')}`}>
              {s.value === undefined ? <span className="inline-block h-7 w-10 animate-pulse rounded bg-slate-100 align-middle" /> : s.value}
            </p>
          </Card>
        ))}
      </div>

      <div className="flex flex-col gap-3 lg:flex-row">
        <div className="relative flex-1 lg:max-w-sm">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint" aria-hidden />
          <input
            value={search}
            onChange={(e) => { setSearch(e.target.value); resetPage() }}
            placeholder="Search by name or employee code"
            aria-label="Search employees"
            maxLength={100}
            className="w-full rounded-lg border border-line bg-white py-2 pl-9 pr-3 text-sm placeholder:text-ink-faint focus:border-brand-500 focus:outline-none"
          />
        </div>
        <select value={departmentId} onChange={(e) => { setDepartmentId(e.target.value); resetPage() }} aria-label="Filter by department" disabled={departmentsLoading} className={selectClass}>
          <option value="">All departments</option>
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <select value={status} onChange={(e) => { setStatus(e.target.value as EmploymentStatus | ''); resetPage() }} aria-label="Filter by employment status" className={selectClass}>
          <option value="">All statuses</option>
          {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
        </select>
        {filtersActive && (
          <button type="button" onClick={() => { setSearch(''); setDepartmentId(''); setStatus(''); resetPage() }} className="rounded-lg px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50">
            Clear filters
          </button>
        )}
      </div>

      {departmentsError && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span>Departments could not be loaded: {departmentsError}</span>
          <button type="button" onClick={reloadDepartments} className="font-medium underline">Retry</button>
        </div>
      )}

      <Card className="overflow-hidden">
        {loading && !data ? (
          <EmployeeTableSkeleton />
        ) : error ? (
          <div role="alert" className="flex flex-col items-center px-6 py-14 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-red-50 text-red-500"><AlertCircle size={22} aria-hidden /></div>
            <p className="mt-4 text-sm font-semibold text-ink">Employees could not be loaded</p>
            <p className="mt-1 max-w-sm text-sm text-ink-muted">{error}</p>
            <Button className="mt-4" onClick={refreshAll}><RefreshCw size={16} aria-hidden /> Try again</Button>
          </div>
        ) : items.length === 0 ? (
          <div>
            <EmptyState
              icon={Users}
              title={filtersActive ? 'No employees match your filters' : 'No employees yet'}
              description={filtersActive ? 'Try a different search or clear the filters.' : canCreate ? 'Add your first employee to get started.' : 'Employees added by an administrator will appear here.'}
            />
            {!filtersActive && canCreate && (
              <div className="flex justify-center pb-10">
                <Button variant="primary" onClick={() => setFormTarget('new')}><UserPlus size={16} aria-hidden /> Add Employee</Button>
              </div>
            )}
          </div>
        ) : (
          <div className={loading ? 'opacity-60 transition-opacity' : undefined}>
            <EmployeeDirectoryTable
              employees={items}
              canEdit={canEdit}
              canDelete={canDelete}
              canResetPassword={canResetPassword}
              detailBasePath={user?.role === 'ACCOUNTANT' ? '/me/employees' : '/employees'}
              canManageCtc={user?.role === 'ACCOUNTANT' || user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN'}
              onEdit={(e) => { setActionError(null); reloadDepartments(); setFormTarget(e) }}
              onDeactivate={(e) => { setActionError(null); setDeactivateTarget(e) }}
              onDelete={(e) => { setActionError(null); setDeleteTarget(e) }}
            />
            <div className="flex flex-col items-center justify-between gap-3 border-t border-line px-5 py-3 text-sm text-ink-muted sm:flex-row">
              <p data-testid="range">Showing {from}–{to} of {data?.total ?? 0}</p>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setPageNumber((p) => Math.max(1, p - 1))} disabled={!data || data.page <= 1 || loading} className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-3 py-1.5 font-medium text-ink hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50">
                  <ChevronLeft size={16} aria-hidden /> Previous
                </button>
                <span data-testid="page-indicator">Page {data?.page ?? 1} of {Math.max(data?.pages ?? 1, 1)}</span>
                <button type="button" onClick={() => setPageNumber((p) => p + 1)} disabled={!data || data.page >= data.pages || loading} className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-3 py-1.5 font-medium text-ink hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50">
                  Next <ChevronRight size={16} aria-hidden />
                </button>
              </div>
            </div>
          </div>
        )}
      </Card>

      {formTarget && (
        <EmployeeFormModal
          employee={formTarget === 'new' ? undefined : formTarget}
          departments={departments}
          departmentsLoading={departmentsLoading}
          limitedEdit={limitedEdit}
          onClose={() => setFormTarget(null)}
          onSaved={(saved) => {
            setNotice(formTarget === 'new' ? `${fullName(saved)} was added.` : `${fullName(saved)} was updated.`)
            setFormTarget(null)
            refreshAll()
          }}
        />
      )}

      {deactivateTarget && (
        <ConfirmDialog
          title="Mark employee inactive?"
          message={`${fullName(deactivateTarget)} will be marked Inactive. Their record and login are kept, and you can set them back to Active at any time.`}
          confirmLabel="Mark inactive"
          busy={actionBusy}
          error={actionError}
          onConfirm={() => void confirmDeactivate()}
          onClose={() => setDeactivateTarget(null)}
        />
      )}

      {deleteTarget && (
        <ConfirmDialog
          title="Delete employee permanently?"
          message={`${fullName(deleteTarget)} (${deleteTarget.employee_code}) and their login account will be permanently deleted. This cannot be undone. To keep the record, use "Mark inactive" instead.`}
          confirmLabel="Delete permanently"
          tone="danger"
          busy={actionBusy}
          error={actionError}
          onConfirm={() => void confirmDelete()}
          onClose={() => setDeleteTarget(null)}
        />
      )}
    </>
  )
}

/** Plain EMPLOYEE accounts cannot list colleagues (the API returns 403), so they get their own profile instead. */
function RestrictedView({ employeeId }: { employeeId: string | null }) {
  return (
    <>
      <PageHeader title="Employee Management" description="Employee records are managed by administrators and managers." />
      <Card>
        <EmptyState
          icon={Lock}
          title="Access restricted"
          description="Your role does not include the employee directory. You can still view your own profile."
        />
        {employeeId && (
          <div className="flex justify-center pb-10">
            <Link to={`/employees/${employeeId}`} className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-brand-700">
              <UserRound size={16} aria-hidden /> View my profile
            </Link>
          </div>
        )}
      </Card>
    </>
  )
}

export default function EmployeesPage() {
  const user = useAuthStore((s) => s.user)
  if (user?.role === 'EMPLOYEE' || user?.role === 'CONSULTANT') return <RestrictedView employeeId={user.employee_id} />
  return <EmployeeDirectory />
}
