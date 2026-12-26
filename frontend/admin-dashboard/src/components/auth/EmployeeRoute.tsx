import { Navigate, Outlet } from 'react-router-dom'
import { useAuthStore } from '@/stores/authStore'

/** Employee, Accountant and Team Lead self-service area (/me/*). */
export function EmployeeRoute() {
  const role = useAuthStore((s) => s.user?.role)
  if (role !== 'EMPLOYEE' && role !== 'CONSULTANT' && role !== 'ACCOUNTANT' && role !== 'TEAM_LEAD') return <Navigate to="/dashboard" replace />
  return <Outlet />
}
