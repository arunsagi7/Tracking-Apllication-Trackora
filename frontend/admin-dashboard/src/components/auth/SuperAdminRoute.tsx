import { Outlet } from 'react-router-dom'
import { AccessRestricted } from '@/components/common/AccessRestricted'
import { PageHeader } from '@/components/common/PageHeader'
import { useAuthStore } from '@/stores/authStore'

export function SuperAdminRoute() {
  const user = useAuthStore((s) => s.user)

  if (user?.role !== 'SUPER_ADMIN') {
    return (
      <div className="space-y-6">
        <PageHeader title="Platform Administration" />
        <AccessRestricted description="This module is restricted to Platform SUPER_ADMIN accounts." />
      </div>
    )
  }

  return <Outlet />
}
