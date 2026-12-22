import { Navigate, Outlet } from 'react-router-dom'
import { useAuthStore } from '@/stores/authStore'

/** The staff area (admin / manager / super-admin). Employees and Team Leads use self-service navigation. */
export function StaffRoute() {
  const role = useAuthStore((s) => s.user?.role)
  if (role === 'EMPLOYEE' || role === 'CONSULTANT' || role === 'TEAM_LEAD') return <Navigate to="/me" replace />
  return <Outlet />
}
