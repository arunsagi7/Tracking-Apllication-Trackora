import { AlertCircle, Building2, CheckCircle2, ChevronLeft, ChevronRight, Pencil, Plus, RefreshCw, Search, Trash2, Users } from 'lucide-react'
import { type FormEvent, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AccessRestricted } from '@/components/common/AccessRestricted'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { PageHeader } from '@/components/common/PageHeader'
import { DeleteDepartmentDialog } from '@/components/departments/DeleteDepartmentDialog'
import { DepartmentFormModal } from '@/components/departments/DepartmentFormModal'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { departmentService, organizationStructureService } from '@/services/employeeService'
import { useRemote } from '@/hooks/useRemote'
import { useAuthStore } from '@/stores/authStore'
import type { Department, OrganizationStructureCategory, OrganizationStructureOption, Page } from '@/types/employee'
import { toUserMessage } from '@/utils/apiError'
import { departmentPermissions, formatDate } from '@/utils/employee'
import { useLiveTick } from '@/hooks/useLive'

const PAGE_SIZE = 10
const HEADERS = ['Department', 'Description', 'Employees', 'Created', 'Actions']

function Directory() {
  const user = useAuthStore((s) => s.user)
  const { canManage } = departmentPermissions(user)
  const [activeTab, setActiveTab] = useState<'DEPARTMENTS' | OrganizationStructureCategory>('DEPARTMENTS')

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
        title="Organization Structure"
        description="Manage departments and the dropdown categories used across employee profiles."
        actions={canManage && activeTab === 'DEPARTMENTS' ? <Button variant="primary" onClick={() => setFormTarget('new')}><Plus size={16} aria-hidden /> Add Department</Button> : undefined}
      />
      <nav aria-label="Organization structure categories" className="flex flex-wrap gap-2 rounded-xl border border-line bg-white p-2 shadow-sm">
        {([['DEPARTMENTS', 'Departments'], ['ROLE', 'Role'], ['BUSINESS_UNIT', 'Business Unit'], ['FUNCTION', 'Function']] as const).map(([key, label]) => <button key={key} type="button" onClick={() => setActiveTab(key)} aria-current={activeTab === key ? 'page' : undefined} className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${activeTab === key ? 'bg-brand-600 text-white shadow-sm' : 'text-ink-muted hover:bg-slate-50 hover:text-ink'}`}>{label}</button>)}
      </nav>

      {activeTab === 'DEPARTMENTS' ? <>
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
      </> : <OrganizationStructureOptions category={activeTab} canManage={canManage} />}
    </>
  )
}

function OrganizationStructureOptions({ category, canManage }: { category: OrganizationStructureCategory; canManage: boolean }) {
  const labels: Record<OrganizationStructureCategory, string> = { ROLE: 'roles', BUSINESS_UNIT: 'business units', FUNCTION: 'functions' }
  const title = labels[category]
  const options = useRemote(`organization-structure-${category}`, () => organizationStructureService.list(category))
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [editing, setEditing] = useState<OrganizationStructureOption | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function addOption(event: FormEvent) {
    event.preventDefault()
    if (!name.trim() || busy) return
    setBusy(true); setError(null)
    try {
      await organizationStructureService.create(category, { name: name.trim(), description: description.trim() || null })
      setName(''); setDescription(''); options.reload()
    } catch (e) { setError(toUserMessage(e)) } finally { setBusy(false) }
  }
  async function saveOption(event: FormEvent) {
    event.preventDefault()
    if (!editing || !editing.name.trim() || busy) return
    setBusy(true); setError(null)
    try {
      await organizationStructureService.update(category, editing.id, { name: editing.name.trim(), description: editing.description?.trim() || null })
      setEditing(null); options.reload()
    } catch (e) { setError(toUserMessage(e)) } finally { setBusy(false) }
  }
  async function deleteOption(option: OrganizationStructureOption) {
    if (busy || !window.confirm(`Delete ${option.name} from ${title}? Employee profiles that already use it will keep their saved value.`)) return
    setBusy(true); setError(null)
    try { await organizationStructureService.remove(category, option.id); options.reload() }
    catch (e) { setError(toUserMessage(e)) } finally { setBusy(false) }
  }

  return <div className="space-y-4">
    <div><h2 className="text-lg font-semibold capitalize text-ink">Organization {title}</h2><p className="mt-1 text-sm text-ink-muted">Values added here are available in the employee profile dropdown.</p></div>
    {canManage && <Card className="p-4"><form onSubmit={editing ? saveOption : addOption} className="grid gap-3 md:grid-cols-[1fr_1.4fr_auto] md:items-end">
      <label className="block text-sm font-medium text-ink">{editing ? 'Edit value' : `New ${title.replace(/s$/, '')}`}<input value={editing ? editing.name : name} onChange={(e) => editing ? setEditing({ ...editing, name: e.target.value }) : setName(e.target.value)} maxLength={120} required placeholder={category === 'BUSINESS_UNIT' ? 'e.g. Superbae' : category === 'FUNCTION' ? 'e.g. Revenue' : 'e.g. Designer'} className="mt-1.5 w-full rounded-lg border border-line px-3 py-2.5 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100" /></label>
      <label className="block text-sm font-medium text-ink">Description <span className="font-normal text-ink-faint">(optional)</span><input value={editing ? editing.description ?? '' : description} onChange={(e) => editing ? setEditing({ ...editing, description: e.target.value }) : setDescription(e.target.value)} maxLength={500} className="mt-1.5 w-full rounded-lg border border-line px-3 py-2.5 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100" /></label>
      <div className="flex gap-2"><Button variant="primary" type="submit" disabled={busy || !(editing ? editing.name.trim() : name.trim())}><Plus size={15} aria-hidden />{editing ? 'Save' : 'Add'}</Button>{editing && <Button type="button" variant="secondary" onClick={() => setEditing(null)} disabled={busy}>Cancel</Button>}</div>
    </form></Card>}
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
    <Card className="overflow-hidden">
      {options.loading && !options.data ? <p className="p-6 text-sm text-ink-muted">Loading {title}…</p> : options.error ? <div role="alert" className="p-6 text-sm text-red-700">{options.error} <button type="button" onClick={options.reload} className="ml-2 font-semibold underline">Try again</button></div> : (options.data ?? []).length === 0 ? <EmptyState icon={Building2} title={`No ${title} yet`} description={canManage ? `Add a value above to make it available in employee forms.` : 'An administrator has not added any values yet.'} /> : <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase tracking-wide text-ink-muted"><tr><th className="px-4 py-3">Name</th><th className="px-4 py-3">Description</th><th className="px-4 py-3">Actions</th></tr></thead><tbody className="divide-y divide-line">{(options.data ?? []).map((option) => <tr key={option.id} className="hover:bg-slate-50/60"><td className="px-4 py-3.5 font-medium text-ink">{option.name}</td><td className="px-4 py-3.5 text-ink-muted">{option.description || '—'}</td><td className="px-2 py-2.5">{canManage ? <div className="flex"><button type="button" disabled={busy} onClick={() => setEditing(option)} aria-label={`Edit ${option.name}`} className="rounded-lg p-1.5 text-ink-muted hover:bg-slate-100 hover:text-ink disabled:opacity-50"><Pencil size={16} /></button><button type="button" disabled={busy} onClick={() => void deleteOption(option)} aria-label={`Delete ${option.name}`} className="rounded-lg p-1.5 text-ink-muted hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"><Trash2 size={16} /></button></div> : <span className="px-2 text-xs text-ink-faint">Read only</span>}</td></tr>)}</tbody></table></div>}
    </Card>
  </div>
}

export default function DepartmentsPage() {
  const user = useAuthStore((s) => s.user)
  if (!departmentPermissions(user).canView) {
    return (
      <>
        <PageHeader title="Organization Structure" description="Manage departments and employee dropdown categories." />
        <AccessRestricted description="Your role does not include department management." />
      </>
    )
  }
  return <Directory />
}
