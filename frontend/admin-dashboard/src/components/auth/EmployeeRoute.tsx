import { Navigate, Outlet } from 'react-router-dom'
import { useAuthStore } from '@/stores/authStore'

/** The employee self-service area (/me/*). Staff accounts are redirected to their own dashboard. */
export function EmployeeRoute() {
  const role = useAuthStore((s) => s.user?.role)
  if (role !== 'EMPLOYEE') return <Navigate to="/dashboard" replace />
  return <Outlet />
}
