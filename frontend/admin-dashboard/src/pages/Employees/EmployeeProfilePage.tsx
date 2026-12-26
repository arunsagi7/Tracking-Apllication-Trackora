import { AlertCircle, ArrowLeft, KeyRound, Pencil, RefreshCw } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { PageHeader } from '@/components/common/PageHeader'
import { EmployeeFormModal } from '@/components/employees/EmployeeFormModal'
import { ResetPasswordModal } from '@/components/employees/ResetPasswordModal'
import { EmploymentBadge } from '@/components/employees/EmploymentBadge'
import { useDepartments } from '@/hooks/useDepartments'
import { employeeService } from '@/services/employeeService'
import { useAuthStore } from '@/stores/authStore'
import type { EmployeeRecord } from '@/types/employee'
import { toUserMessage } from '@/utils/apiError'
import { employeePermissions, formatDate, fullName } from '@/utils/employee'
import { ROLE_LABELS } from '@/utils/roles'
import { isAxiosError } from 'axios'
import { useLiveTick } from '@/hooks/useLive'

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-ink-faint">{label}</dt>
      <dd className="mt-1 text-sm text-ink">{children}</dd>
    </div>
  )
}

export default function EmployeeProfilePage() {
  const { id = '' } = useParams()
  const user = useAuthStore((s) => s.user)
  const { canEdit, limitedEdit, canResetPassword } = employeePermissions(user)
  const employeePath = user?.role === 'ACCOUNTANT' ? '/me/employees' : '/employees'
  const { departments, loading: departmentsLoading } = useDepartments(canEdit)

  const [result, setResult] = useState<{ key: string; employee: EmployeeRecord | null; error: { message: string; notFound: boolean } | null } | null>(null)
  const [tick, setTick] = useState(0)
  const liveTick = useLiveTick()
  const [editing, setEditing] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const key = `${id}:${tick}`
  const loading = result?.key !== key
  const employee = result?.key === key ? result.employee : null
  const error = result?.key === key ? result.error : null

  useEffect(() => {
    let cancelled = false
    const k = `${id}:${tick}`
    employeeService
      .get(id)
      .then((e) => { if (!cancelled) setResult({ key: k, employee: e, error: null }) })
      .catch((e: unknown) => {
        if (cancelled) return
        const notFound = isAxiosError(e) && (e.response?.status === 404 || e.response?.status === 422)
        setResult({ key: k, employee: null, error: { message: toUserMessage(e), notFound } })
      })
    return () => { cancelled = true }
  }, [id, tick, liveTick])

  const back = (
    <Link to={employeePath} className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline">
      <ArrowLeft size={16} aria-hidden /> Back to employees
    </Link>
  )

  if (loading) {
    return (
      <>
        {back}
        <Card className="space-y-4 p-6" aria-busy="true">
          <div className="h-6 w-56 animate-pulse rounded bg-slate-100" />
          <div className="grid gap-4 sm:grid-cols-2">{Array.from({ length: 8 }, (_, i) => <div key={i} className="h-10 animate-pulse rounded bg-slate-100" />)}</div>
        </Card>
      </>
    )
  }

  if (error || !employee) {
    return (
      <>
        {back}
        <Card className="flex flex-col items-center px-6 py-14 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-red-50 text-red-500"><AlertCircle size={22} aria-hidden /></div>
          <p role="alert" className="mt-4 text-sm font-semibold text-ink">{error?.notFound ? 'Employee not found' : 'Employee could not be loaded'}</p>
          <p className="mt-1 max-w-sm text-sm text-ink-muted">{error?.notFound ? 'This employee does not exist or you do not have access to it.' : error?.message}</p>
          {!error?.notFound && <Button className="mt-4" onClick={() => setTick((t) => t + 1)}><RefreshCw size={16} aria-hidden /> Try again</Button>}
        </Card>
      </>
    )
  }

  return (
    <>
      {back}
      <PageHeader
        title={fullName(employee)}
        description={employee.designation ?? 'Employee profile'}
        actions={
          canEdit || canResetPassword ? (
            <div className="flex flex-wrap gap-2">
              {canResetPassword && (
                <Button variant="secondary" onClick={() => setResetting(true)}><KeyRound size={16} aria-hidden /> Reset password</Button>
              )}
              {canEdit && (
                <Button variant="primary" onClick={() => setEditing(true)}><Pencil size={16} aria-hidden /> Edit</Button>
              )}
            </div>
          ) : undefined
        }
      />
      {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}
      <Card className="p-6">
        <dl className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          <Detail label="Employee name">{fullName(employee)}</Detail>
          <Detail label="Employee code"><span className="font-mono text-xs">{employee.employee_code}</span></Detail>
          <Detail label="Email">{employee.user.email}</Detail>
          <Detail label="Department">{employee.department?.name ?? '—'}</Detail>
          <Detail label="Designation">{employee.designation ?? '—'}</Detail>
          <Detail label="Joining date">{formatDate(employee.date_of_joining)}</Detail>
          <Detail label="Employment status"><EmploymentBadge status={employee.employment_status} /></Detail>
          <Detail label="Phone number">{employee.phone ?? '—'}</Detail>
          <Detail label="Account role">{ROLE_LABELS[employee.user.role]}{employee.user.is_active ? '' : ' (login disabled)'}</Detail>
        </dl>
      </Card>
      {editing && (
        <EmployeeFormModal
          employee={employee}
          departments={departments}
          departmentsLoading={departmentsLoading}
          limitedEdit={limitedEdit}
          onClose={() => setEditing(false)}
          onSaved={(saved) => { setResult({ key, employee: saved, error: null }); setEditing(false); setNotice('Changes saved.') }}
        />
      )}
      {resetting && (
        <ResetPasswordModal
          employee={employee}
          onClose={() => setResetting(false)}
          onDone={() => { setResetting(false); setNotice('Password updated. The employee has been signed out of all their sessions.') }}
        />
      )}
    </>
  )
}
