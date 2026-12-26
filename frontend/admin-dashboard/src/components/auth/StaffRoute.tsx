import { Navigate, Outlet } from 'react-router-dom'
import { useAuthStore } from '@/stores/authStore'

/** The staff area (admin / manager / super-admin). Employees, accountants and Team Leads use self-service navigation. */
export function StaffRoute() {
  const role = useAuthStore((s) => s.user?.role)
  if (role === 'EMPLOYEE' || role === 'CONSULTANT' || role === 'ACCOUNTANT' || role === 'TEAM_LEAD') return <Navigate to="/me" replace />
  return <Outlet />
}
