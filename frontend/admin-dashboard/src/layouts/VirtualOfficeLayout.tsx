import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { DoorOpen, LayoutGrid, Users } from 'lucide-react'
import { useOfficeBase } from '@/hooks/useOfficeBase'
import { cn } from '@/utils/cn'

export function VirtualOfficeLayout() {
  const base = useOfficeBase()
  const { pathname } = useLocation()
  const isOfficeFloor = pathname === base || pathname === `${base}/`

  if (isOfficeFloor) {
    return <Outlet />
  }

  const tabs = [
    { label: 'Office', path: base, end: true, icon: LayoutGrid },
    { label: 'Rooms', path: `${base}/list`, end: false, icon: DoorOpen },
    { label: 'Members', path: `${base}/members`, end: false, icon: Users },
  ]
  return (
    <div className="space-y-6">
      <nav className="flex flex-wrap items-center gap-1 border-b border-line" aria-label="Virtual Office">
        {tabs.map(({ label, path, end, icon: Icon }) => (
          <NavLink
            key={path}
            to={path}
            end={end}
            className={({ isActive }) =>
              cn(
                '-mb-px flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors',
                isActive ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-muted hover:border-line hover:text-ink',
              )
            }
          >
            <Icon size={16} aria-hidden /> {label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </div>
  )
}
