import { useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { EmployeeHeader } from '@/layouts/EmployeeHeader'
import { AccountantSidebar, EmployeeSidebar } from '@/layouts/EmployeeSidebar'
import { EmployeeTaskNavigation } from '@/layouts/EmployeeTaskNavigation'
import { cn } from '@/utils/cn'
import { useAuthStore } from '@/stores/authStore'

export function EmployeeLayout() {
  const role = useAuthStore((s) => s.user?.role)
  const { pathname } = useLocation()
  const [isTaskFullView, setIsTaskFullView] = useState(false)
  const isFullBleed =
    pathname === '/me/rooms' || pathname === '/me/rooms/' || pathname.startsWith('/me/rooms/meet/')
  const isTaskArea = ['/me/task-dashboard', '/me/tasks', '/me/team-tasks', '/me/departments', '/me/departments/board', '/me/task-requests', '/me/kpi', '/me/audit-history'].includes(pathname)
  const fullViewActive = isTaskArea && isTaskFullView
  const tableScalePage = pathname === '/me/audit-history'

  return (
    <div className="min-h-screen bg-canvas">
      {role === 'ACCOUNTANT' ? <AccountantSidebar /> : <EmployeeSidebar />}
      <div className="lg:pl-64">
        <EmployeeHeader />
        <div
          className={cn(
            fullViewActive && 'fixed inset-0 z-50 overflow-y-auto overflow-x-hidden bg-[#F8F9FA]',
          )}
        >
          {isTaskArea && (
            <EmployeeTaskNavigation
              isFullView={fullViewActive}
              onToggleFullView={() => setIsTaskFullView((prev) => !prev)}
            />
          )}
          <main
            className={cn(
              'w-full',
              isTaskArea
                ? 'overflow-x-hidden p-5 lg:p-7'
                : !isFullBleed && 'mx-auto max-w-[1400px] space-y-6 px-4 py-6 sm:px-6',
            )}
          >
            {isTaskArea ? (
              <div className="task-management-page-scale" style={{ zoom: tableScalePage ? 1 : 0.9, width: '100%' }}>
                <Outlet />
              </div>
            ) : (
              <Outlet />
            )}
          </main>
        </div>
      </div>
    </div>
  )
}
