import { Navigate, Outlet } from 'react-router-dom'
import { useAuthStore } from '@/stores/authStore'

/** Employee and Team Lead self-service area (/me/*). Other staff go to the staff dashboard. */
export function EmployeeRoute() {
  const role = useAuthStore((s) => s.user?.role)
  if (role !== 'EMPLOYEE' && role !== 'CONSULTANT' && role !== 'TEAM_LEAD') return <Navigate to="/dashboard" replace />
  return <Outlet />
}
