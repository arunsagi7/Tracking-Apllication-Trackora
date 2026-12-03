import { NavLink, Outlet } from 'react-router-dom'
import { ClipboardList, LayoutGrid } from 'lucide-react'
import { cn } from '@/utils/cn'

/** Top nav bar for the Tasks area. One sidebar entry ("Tasks") opens this dashboard;
 *  the tabs surface the task features, including the HRMS-style Projects/Boards view.
 *  Each tab is a nested route under /tasks (no behaviour change to the task list itself). */
const TABS = [
  { label: 'Tasks', path: '/tasks', end: true, icon: ClipboardList },
  { label: 'Projects', path: '/tasks/projects', end: false, icon: LayoutGrid },
]

export function TaskManagementLayout() {
  return (
    <div className="space-y-6">
      <nav className="flex flex-wrap items-center gap-1 border-b border-line" aria-label="Tasks">
        {TABS.map(({ label, path, end, icon: Icon }) => (
          <NavLink
            key={path}
            to={path}
            end={end}
            className={({ isActive }) =>
              cn(
                '-mb-px flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors',
                isActive
                  ? 'border-brand-600 text-brand-700'
                  : 'border-transparent text-ink-muted hover:border-line hover:text-ink',
              )
            }
          >
            <Icon size={16} aria-hidden />
            {label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </div>
  )
}
