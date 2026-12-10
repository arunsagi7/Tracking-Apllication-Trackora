import { Outlet, useLocation } from 'react-router-dom'
import { LiveViewSession } from '@/components/liveMonitoring/LiveViewSession'
import { Header } from '@/layouts/Header'
import { Sidebar } from '@/layouts/Sidebar'
import { cn } from '@/utils/cn'

export function AdminLayout() {
  const { pathname } = useLocation()
  const isFullBleed =
    pathname === '/dashboard' ||
    pathname === '/' ||
    pathname === '/tasks' ||
    pathname.startsWith('/tasks/') ||
    pathname === '/rooms' ||
    pathname === '/rooms/' ||
    pathname.startsWith('/rooms/meet/')

  return (
    <div className="min-h-screen bg-canvas">
      <Sidebar />
      <div className="lg:pl-64">
        <Header />
        <main className={cn('w-full', !isFullBleed && 'mx-auto max-w-[1400px] space-y-6 px-4 py-6 sm:px-6')}>
          <Outlet />
        </main>
      </div>
      {/* The open live view (if any) floats above every page and survives navigation. */}
      <LiveViewSession />
    </div>
  )
}
