import { Building2, ChartColumn, ClipboardList, Gauge, History, Inbox, LayoutDashboard, Maximize, Minimize } from 'lucide-react'
import { NavLink, useLocation, useSearchParams } from 'react-router-dom'
import { useAuthStore } from '@/stores/authStore'
import { cn } from '@/utils/cn'

const links = [
  { label: 'Dashboard', path: '/me/task-dashboard', icon: LayoutDashboard },
  { label: 'Tasks', path: '/me/tasks', icon: ClipboardList },
  { label: 'Task Requests', path: '/me/task-requests', icon: Inbox },
  { label: 'Departments', path: '/me/departments', icon: Building2, teamLeadOnly: true },
  { label: 'Reports', path: '/me/reports', icon: ChartColumn },
  { label: 'KPI', path: '/me/kpi', icon: Gauge },
  { label: 'Audit History', path: '/me/audit-history', icon: History },
]

interface EmployeeTaskNavigationProps {
  isFullView?: boolean
  onToggleFullView?: () => void
}

/** Task-area navigation. The main Trackora sidebar remains available alongside it. */
export function EmployeeTaskNavigation({ isFullView = false, onToggleFullView }: EmployeeTaskNavigationProps = {}) {
  const role = useAuthStore((state) => state.user?.role)
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const title = pathname === '/me/task-dashboard' ? 'Dashboard'
    : pathname.startsWith('/me/departments') ? 'Departments'
      : pathname === '/me/task-requests' ? 'Task Requests'
      : pathname === '/me/reports' ? 'Reports'
      : pathname === '/me/kpi' ? 'KPI'
        : pathname === '/me/audit-history' ? 'Audit History'
          : `${params.get('scope') === 'team' ? 'Team ' : ''}${params.get('mode') === 'recurring' ? 'Recurring Tasks' : params.get('mode') === 'interteam' ? 'Inter-Team Tasks' : 'Normal Tasks'}`
  const subtitle = title === 'Dashboard' ? 'Tasks overview, capacity and allocation'
    : title === 'Task Requests' ? 'Requests, responses and follow-ups'
      : title === 'Reports' ? 'Task progress, workload and review results'
      : title === 'KPI' ? 'Your monthly targets, quality and performance score'
      : title === 'Audit History' ? 'Task activity and status changes'
        : title === 'Departments' ? 'Department tasks, assignments and requests'
          : params.get('scope') === 'team' ? 'Your team\'s tasks, reviews and progress' : 'Your task workspace and progress'
  return (
    <header className="sticky top-0 z-20 flex min-h-[72px] flex-wrap items-center justify-between gap-4 border-b border-[#F3E8EE] bg-white px-5 py-3 shadow-[0_1px_4px_rgba(15,23,42,0.04)] lg:px-7">
      <div className="flex min-w-[210px] items-center gap-3">
        <span className="rounded-lg bg-[#FDF2F8] px-3 py-2 text-[11px] font-extrabold uppercase tracking-[0.13em] text-[#D14E9A]">HRMS</span>
        <span className="h-8 w-px bg-[#F3E8EE]" aria-hidden />
        {onToggleFullView && (
          <button
            type="button"
            onClick={onToggleFullView}
            title={isFullView ? 'Reduce view' : 'Full window view'}
            aria-label={isFullView ? 'Reduce view' : 'Full window view'}
            aria-pressed={isFullView}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#F3E8EE] bg-white text-[#526078] transition-colors hover:border-[#D14E9A]/40 hover:bg-[#FDF2F8] hover:text-[#D14E9A]"
          >
            {isFullView ? <Minimize size={16} strokeWidth={2} /> : <Maximize size={16} strokeWidth={2} />}
          </button>
        )}
        <div className="min-w-0">
          <h1 className="truncate text-[15px] font-bold leading-tight text-[#1F2937]">{title}</h1>
          <p className="truncate text-[11px] text-[#6B7280]">{subtitle}</p>
        </div>
      </div>
      <nav aria-label="Task workspace" className="flex max-w-full items-center gap-1 overflow-x-auto">
        {links.filter((link) => !link.teamLeadOnly || role === 'TEAM_LEAD').map(({ label, path, icon: Icon }) => (
          <NavLink key={path} to={path} end className={({ isActive }) => cn(
            'inline-flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors',
            // Team work lives in the Departments tab; /me/tasks?scope=team is not "Tasks".
            (path === '/me/tasks'
              ? pathname === '/me/tasks' && params.get('scope') !== 'team'
              : isActive) ? 'bg-[#D14E9A] text-white shadow-sm' : 'text-[#526078] hover:bg-[#FDF2F8] hover:text-[#D14E9A]',
          )}>
            <Icon size={17} strokeWidth={1.9} aria-hidden />{label}
          </NavLink>
        ))}
      </nav>
    </header>
  )
}
