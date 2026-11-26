import { Outlet } from 'react-router-dom'
import { EmployeeHeader } from '@/layouts/EmployeeHeader'
import { EmployeeSidebar } from '@/layouts/EmployeeSidebar'

export function EmployeeLayout() {
  return (
    <div className="min-h-screen bg-canvas">
      <EmployeeSidebar />
      <div className="lg:pl-64">
        <EmployeeHeader />
        <main className="mx-auto w-full max-w-[1400px] space-y-6 px-4 py-6 sm:px-6">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
