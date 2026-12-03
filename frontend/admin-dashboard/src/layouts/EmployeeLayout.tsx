import { Outlet, useLocation } from 'react-router-dom'
import { EmployeeHeader } from '@/layouts/EmployeeHeader'
import { EmployeeSidebar } from '@/layouts/EmployeeSidebar'
import { cn } from '@/utils/cn'

export function EmployeeLayout() {
  const { pathname } = useLocation()
  const isFullBleed =
    pathname === '/me/rooms' || pathname === '/me/rooms/' || pathname.startsWith('/me/rooms/meet/')

  return (
    <div className="min-h-screen bg-canvas">
      <EmployeeSidebar />
      <div className="lg:pl-64">
        <EmployeeHeader />
        <main className={cn('w-full', !isFullBleed && 'mx-auto max-w-[1400px] space-y-6 px-4 py-6 sm:px-6')}>
          <Outlet />
        </main>
      </div>
    </div>
  )
}
