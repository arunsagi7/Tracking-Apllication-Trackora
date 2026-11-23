import { Navigate, Outlet } from 'react-router-dom'
import { FullScreenLoader } from '@/components/auth/FullScreenLoader'
import { useAuthStore } from '@/stores/authStore'

/** Pages for signed-out visitors (login). Signed-in users are sent on to the dashboard. */
export function PublicRoute() {
  const status = useAuthStore((s) => s.status)

  if (status === 'checking') return <FullScreenLoader />
  if (status === 'authenticated') return <Navigate to="/dashboard" replace />
  return <Outlet />
}
