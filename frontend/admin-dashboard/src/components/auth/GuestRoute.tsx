import { Navigate, Outlet } from 'react-router-dom'
import { useAuthStore } from '@/stores/authStore'

/** Minimal Virtual-Office-only area (/guest/rooms) for Option A GUEST visitors. */
export function GuestRoute() {
  const role = useAuthStore((s) => s.user?.role)
  if (role === 'EMPLOYEE' || role === 'CONSULTANT') return <Navigate to="/me" replace />
  if (role !== 'GUEST') return <Navigate to="/dashboard" replace />
  return <Outlet />
}
