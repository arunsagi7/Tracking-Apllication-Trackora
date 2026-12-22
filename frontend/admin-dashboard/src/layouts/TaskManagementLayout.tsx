import { useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import {
  FolderKanban,
  ChartColumn,
  Clock3,
  Gauge,
  History,
  LayoutDashboard,
  Maximize,
  Minimize,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/utils/cn'

interface TaskNavItem {
  label: string
  path: string
  end?: boolean
  icon: LucideIcon
  roles?: Array<'SUPER_ADMIN' | 'ADMIN' | 'MANAGER' | 'TEAM_LEAD' | 'EMPLOYEE' | 'CONSULTANT'>
}

const TASK_NAV_ITEMS: TaskNavItem[] = [
  { label: 'Dashboard', path: '/tasks', end: true, icon: LayoutDashboard },
  { label: 'Departments', path: '/tasks/departments', icon: FolderKanban },
  { label: 'Work Schedule', path: '/tasks/work-schedule', icon: Clock3 },
  { label: 'Reports', path: '/tasks/reports', icon: ChartColumn },
  { label: 'KPI', path: '/tasks/kpi', icon: Gauge },
  { label: 'Audit History', path: '/tasks/audit-history', icon: History },
]

const PAGE_TITLES: { match: (p: string) => boolean; title: string; subtitle: string }[] = [
  { match: (p) => p.startsWith('/tasks/my'), title: 'My Tasks', subtitle: 'Your assigned work, timer & submissions' },
  { match: (p) => p === '/tasks/team' || p === '/tasks/team/', title: 'Team Tasks', subtitle: 'Tasks assigned to your direct reports' },
  { match: (p) => p === '/tasks' || p === '/tasks/', title: 'Dashboard', subtitle: 'Tasks overview, capacity & daily activity' },
  { match: (p) => p.startsWith('/tasks/departments'), title: 'Departments', subtitle: 'Department boards, projects & task progress' },
  { match: (p) => p.startsWith('/tasks/team-access'), title: 'Team Access', subtitle: 'Manage team members, admins, reporting & bulk import' },
  { match: (p) => p.startsWith('/tasks/work-schedule'), title: 'Work Schedule', subtitle: 'Working days, shift, breaks & daily target hours' },
  { match: (p) => p.startsWith('/tasks/kpi'), title: 'KPI', subtitle: 'Monthly targets, quality and annual performance' },
  { match: (p) => p.startsWith('/tasks/reports'), title: 'Task Reports', subtitle: 'Task progress, workload and review results' },
  { match: (p) => p.startsWith('/tasks/audit-history'), title: 'Task Audit History', subtitle: 'Task activity and status changes in your task scope' },
  { match: (p) => p.startsWith('/tasks/projects/board'), title: 'Project Workspace', subtitle: 'Project tasks, board, calendar & summary' },
  { match: (p) => p.startsWith('/tasks/projects'), title: 'Projects', subtitle: 'All projects across departments' },
  { match: (p) => p.startsWith('/tasks/list'), title: 'All Tasks', subtitle: 'Assign work, track progress and review submissions' },
  { match: (p) => p.startsWith('/tasks/requests'), title: 'Task Requests', subtitle: 'Cross-team requests, responses, and follow-ups' },
]

export function TaskManagementLayout() {
  const { pathname } = useLocation()
  const [isFullView, setIsFullView] = useState(false)
  const tableScalePage = pathname.startsWith('/tasks/reports') || pathname.startsWith('/tasks/audit-history')
  const activeMeta = PAGE_TITLES.find((entry) => entry.match(pathname)) ?? PAGE_TITLES[0]

  return (
    <div
      className={cn(
        'w-full bg-[#F8F9FA] text-[#1F2937]',
        isFullView ? 'fixed inset-0 z-50 overflow-y-auto overflow-x-hidden' : 'min-h-[calc(100vh-4rem)]',
      )}
    >
      <header className="sticky top-0 z-20 flex min-h-[72px] flex-wrap items-center justify-between gap-4 border-b border-[#F3E8EE] bg-white px-5 py-3 shadow-[0_1px_4px_rgba(15,23,42,0.04)] lg:px-7">
        <div className="flex min-w-[210px] items-center gap-3">
          <span className="rounded-lg bg-[#FDF2F8] px-3 py-2 text-[11px] font-extrabold uppercase tracking-[0.13em] text-[#D14E9A]">HRMS</span>
          <span className="h-8 w-px bg-[#F3E8EE]" />
          <button
            type="button"
            onClick={() => setIsFullView((prev) => !prev)}
            title={isFullView ? 'Reduce view' : 'Full window view'}
            aria-label={isFullView ? 'Reduce view' : 'Full window view'}
            aria-pressed={isFullView}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#F3E8EE] bg-white text-[#526078] transition-colors hover:border-[#D14E9A]/40 hover:bg-[#FDF2F8] hover:text-[#D14E9A]"
          >
            {isFullView ? <Minimize size={16} strokeWidth={2} /> : <Maximize size={16} strokeWidth={2} />}
          </button>
          <div className="min-w-0">
            <h1 className="truncate text-[15px] font-bold leading-tight text-[#1F2937]">{activeMeta.title}</h1>
            <p className="truncate text-[11px] text-[#6B7280]">{activeMeta.subtitle}</p>
          </div>
        </div>
        <nav aria-label="Task management" className="flex max-w-full items-center gap-1 overflow-x-auto">
          {TASK_NAV_ITEMS.map(({ label, path, end, icon: Icon }) => (
            <NavLink key={path} to={path} end={end} className={({ isActive }) => cn(
              'flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors',
              isActive ? 'bg-[#D14E9A] text-white shadow-sm' : 'text-[#526078] hover:bg-[#FDF2F8] hover:text-[#D14E9A]',
            )}>
              <Icon size={17} strokeWidth={1.9} />{label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="overflow-x-hidden p-5 lg:p-7">
        <div className="task-management-page-scale" style={{ zoom: tableScalePage ? 1 : 0.9, width: '100%' }}>
          <Outlet />
        </div>
      </main>
    </div>
  )
}
