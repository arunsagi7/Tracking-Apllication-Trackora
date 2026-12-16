import { AlertCircle, Building2, CheckCircle2, ChevronLeft, ChevronRight, Pencil, Plus, RefreshCw, Search, Trash2, Users } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AccessRestricted } from '@/components/common/AccessRestricted'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { PageHeader } from '@/components/common/PageHeader'
import { DeleteDepartmentDialog } from '@/components/departments/DeleteDepartmentDialog'
import { DepartmentFormModal } from '@/components/departments/DepartmentFormModal'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { departmentService } from '@/services/employeeService'
import { useAuthStore } from '@/stores/authStore'
import type { Department, Page } from '@/types/employee'
import { toUserMessage } from '@/utils/apiError'
import { departmentPermissions, formatDate } from '@/utils/employee'
import { useLiveTick } from '@/hooks/useLive'

const PAGE_SIZE = 10
const HEADERS = ['Department', 'Description', 'Employees', 'Created', 'Actions']

function Directory() {
  const user = useAuthStore((s) => s.user)
  const { canManage } = departmentPermissions(user)

  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search.trim())
  const [pageNumber, setPageNumber] = useState(1)
  const [reloadTick, setReloadTick] = useState(0)
  const liveTick = useLiveTick()
  const [result, setResult] = useState<{ key: string; data: Page<Department> | null; error: string | null } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [formTarget, setFormTarget] = useState<Department | 'new' | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Department | null>(null)

  const key = JSON.stringify([pageNumber, debouncedSearch, reloadTick])
  const data = result?.data ?? null
  const loading = result?.key !== key
  const error = result && result.key === key ? result.error : null

  useEffect(() => {
    let cancelled = false
    departmentService
      .list({ page: pageNumber, page_size: PAGE_SIZE, search: debouncedSearch })
      .then((page) => {
        if (cancelled) return
        if (page.items.length === 0 && pageNumber > 1 && page.pages > 0) { setPageNumber(page.pages); return }
        setResult({ key, data: page, error: null })
      })
      .catch((e: unknown) => { if (!cancelled) setResult({ key, data: null, error: toUserMessage(e) }) })
    return () => { cancelled = true }
  }, [pageNumber, debouncedSearch, key, liveTick])

  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => setNotice(null), 5000)
    return () => clearTimeout(id)
  }, [notice])

  const refresh = () => setReloadTick((t) => t + 1)
  const items = data?.items ?? []
  const from = data && data.total > 0 ? (data.page - 1) * data.page_size + 1 : 0
  const to = data ? (data.page - 1) * data.page_size + items.length : 0

  return (
    <>
      <PageHeader
        title="Department Management"
        description={canManage ? 'Organize your people into departments.' : 'The department you manage.'}
        actions={canManage ? <Button variant="primary" onClick={() => setFormTarget('new')}><Plus size={16} aria-hidden /> Add Department</Button> : undefined}
      />

      {notice && (
        <div role="status" className="flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 size={18} aria-hidden /> {notice}
        </div>
      )}

      {canManage && (
        <div className="relative max-w-sm">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint" aria-hidden />
          <input value={search} onChange={(e) => { setSearch(e.target.value); setPageNumber(1) }} placeholder="Search departments" aria-label="Search departments" maxLength={100} className="w-full rounded-lg border border-line bg-white py-2 pl-9 pr-3 text-sm placeholder:text-ink-faint focus:border-brand-500 focus:outline-none" />
        </div>
      )}

      <Card className="overflow-hidden">
        {loading && !data ? (
          <div className="overflow-x-auto" aria-busy="true" aria-label="Loading departments">
            <table className="w-full min-w-[700px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-ink-muted"><tr>{HEADERS.map((h) => <th key={h} scope="col" className="px-4 py-3 font-medium">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-line">
                {Array.from({ length: 5 }, (_, i) => <tr key={i} data-testid="skeleton-row">{HEADERS.map((h) => <td key={h} className="px-4 py-4"><div className="h-3.5 w-full max-w-[140px] animate-pulse rounded bg-slate-100" /></td>)}</tr>)}
              </tbody>
            </table>
          </div>
        ) : error ? (
          <div role="alert" className="flex flex-col items-center px-6 py-14 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-red-50 text-red-500"><AlertCircle size={22} aria-hidden /></div>
            <p className="mt-4 text-sm font-semibold text-ink">Departments could not be loaded</p>
            <p className="mt-1 max-w-sm text-sm text-ink-muted">{error}</p>
            <Button className="mt-4" onClick={refresh}><RefreshCw size={16} aria-hidden /> Try again</Button>
          </div>
        ) : items.length === 0 ? (
          <div>
            <EmptyState icon={Building2} title={debouncedSearch ? 'No departments match your search' : 'No departments yet'} description={debouncedSearch ? 'Try a different search term.' : canManage ? 'Create your first department to start organizing employees.' : 'You are not assigned to a department yet.'} />
            {!debouncedSearch && canManage && <div className="flex justify-center pb-10"><Button variant="primary" onClick={() => setFormTarget('new')}><Plus size={16} aria-hidden /> Add Department</Button></div>}
          </div>
        ) : (
          <div className={loading ? 'opacity-60 transition-opacity' : undefined}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wide text-ink-muted"><tr>{HEADERS.map((h) => <th key={h} scope="col" className="whitespace-nowrap px-4 py-3 font-medium">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-line">
                  {items.map((d) => (
                    <tr key={d.id} className="hover:bg-slate-50/60">
                      <td className="whitespace-nowrap px-4 py-3.5 font-medium text-ink">{d.name}</td>
                      <td className="max-w-[320px] truncate px-4 py-3.5 text-ink-muted" title={d.description ?? undefined}>{d.description ?? '—'}</td>
                      <td className="whitespace-nowrap px-4 py-3.5">
                        <Link to={`/employees?department=${d.id}`} className="inline-flex items-center gap-1.5 text-ink hover:text-brand-700 hover:underline" title="View employees in this department" data-testid="employee-count">
                          <Users size={14} className="text-ink-faint" aria-hidden /> {d.employee_count}
                        </Link>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-ink-muted">{formatDate(d.created_at.slice(0, 10))}</td>
                      <td className="whitespace-nowrap px-2 py-2.5">
                        {canManage ? (
                          <div className="flex items-center">
                            <button type="button" onClick={() => setFormTarget(d)} className="rounded-lg p-1.5 text-ink-muted hover:bg-slate-100 hover:text-ink" aria-label={`Edit ${d.name}`} title="Edit"><Pencil size={16} aria-hidden /></button>
                            <button type="button" onClick={() => setDeleteTarget(d)} className="rounded-lg p-1.5 text-ink-muted hover:bg-slate-100 hover:text-red-600" aria-label={`Delete ${d.name}`} title="Delete"><Trash2 size={16} aria-hidden /></button>
                          </div>
                        ) : <span className="px-2 text-xs text-ink-faint">Read only</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-col items-center justify-between gap-3 border-t border-line px-5 py-3 text-sm text-ink-muted sm:flex-row">
              <p data-testid="range">Showing {from}–{to} of {data?.total ?? 0}</p>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setPageNumber((p) => Math.max(1, p - 1))} disabled={!data || data.page <= 1 || loading} className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-3 py-1.5 font-medium text-ink hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"><ChevronLeft size={16} aria-hidden /> Previous</button>
                <span>Page {data?.page ?? 1} of {Math.max(data?.pages ?? 1, 1)}</span>
                <button type="button" onClick={() => setPageNumber((p) => p + 1)} disabled={!data || data.page >= data.pages || loading} className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-3 py-1.5 font-medium text-ink hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50">Next <ChevronRight size={16} aria-hidden /></button>
              </div>
            </div>
          </div>
        )}
      </Card>

      {formTarget && (
        <DepartmentFormModal
          department={formTarget === 'new' ? undefined : formTarget}
          onClose={() => setFormTarget(null)}
          onSaved={(saved) => { setNotice(formTarget === 'new' ? `${saved.name} was added.` : `${saved.name} was updated.`); setFormTarget(null); refresh() }}
        />
      )}
      {deleteTarget && (
        <DeleteDepartmentDialog
          department={deleteTarget}
          onClose={() => setDeleteTarget(null)}
          onDeleted={(name, unassigned) => { setNotice(unassigned > 0 ? `${name} was deleted. ${unassigned} employee${unassigned === 1 ? ' was' : 's were'} left without a department.` : `${name} was deleted.`); setDeleteTarget(null); refresh() }}
        />
      )}
    </>
  )
}

export default function DepartmentsPage() {
  const user = useAuthStore((s) => s.user)
  if (!departmentPermissions(user).canView) {
    return (
      <>
        <PageHeader title="Department Management" description="Departments are managed by administrators." />
        <AccessRestricted description="Your role does not include department management." />
      </>
    )
  }
  return <Directory />
}
