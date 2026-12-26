import type { AuthUser } from '@/types/auth'
import type { EmployeeRecord, EmploymentStatus } from '@/types/employee'

export const STATUS_LABELS: Record<EmploymentStatus, string> = {
  ACTIVE: 'Active',
  INACTIVE: 'Inactive',
  ON_LEAVE: 'On leave',
}

export const STATUS_OPTIONS: EmploymentStatus[] = ['ACTIVE', 'ON_LEAVE', 'INACTIVE']

export function fullName(e: Pick<EmployeeRecord, 'first_name' | 'last_name'>): string {
  return [e.first_name, e.last_name].filter(Boolean).join(' ')
}

/** "2025-03-01" -> "1 Mar 2025" (date-only strings are parsed as local dates, avoiding timezone shifts). */
export function formatDate(value: string | null): string {
  if (!value) return '—'
  const [y, m, d] = value.split('-').map(Number)
  if (!y || !m || !d) return value
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** What the signed-in user may do with employees. The backend enforces the same rules; this only hides buttons. */
export function employeePermissions(user: AuthUser | null) {
  const role = user?.role
  const admin = role === 'ADMIN' || role === 'SUPER_ADMIN'
  const accountant = role === 'ACCOUNTANT'
  const manager = role === 'MANAGER'
  return {
    canCreate: admin || accountant,
    canDelete: admin,
    canResetPassword: admin,
    canEdit: admin || manager,
    /** Managers may only change designation, phone and employment status. */
    limitedEdit: manager,
  }
}

/** Department and organization-settings permissions. The backend enforces the same rules. */
export function departmentPermissions(user: AuthUser | null) {
  const role = user?.role
  const admin = role === 'ADMIN' || role === 'SUPER_ADMIN'
  return {
    canView: admin || role === 'MANAGER',
    canManage: admin,
    canEditOrganization: admin,
    canViewOrganization: admin || role === 'MANAGER',
  }
}
