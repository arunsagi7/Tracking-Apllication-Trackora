import { Navigate, Outlet } from 'react-router-dom'
import { useAuthStore } from '@/stores/authStore'

/** The staff area (admin / manager / super-admin). Employees are redirected to their own dashboard. */
export function StaffRoute() {
  const role = useAuthStore((s) => s.user?.role)
  if (role === 'EMPLOYEE') return <Navigate to="/me" replace />
  return <Outlet />
}
