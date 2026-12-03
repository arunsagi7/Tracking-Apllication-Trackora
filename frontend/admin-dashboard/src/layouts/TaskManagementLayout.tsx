import { NavLink, Outlet, useLocation } from 'react-router-dom'
import {
  ClipboardList,
  FolderKanban,
  LayoutDashboard,
  LayoutGrid,
  UsersRound,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/utils/cn'

interface HrmsNavItem {
  label: string
  path: string
  end?: boolean
  icon: LucideIcon
}

const HRMS_NAV_ITEMS: HrmsNavItem[] = [
  { label: 'Dashboard', path: '/tasks', end: true, icon: LayoutDashboard },
  { label: 'Departments', path: '/tasks/departments', icon: FolderKanban },
  { label: 'Team Access', path: '/tasks/team-access', icon: UsersRound },
  { label: 'All Tasks', path: '/tasks/list', icon: ClipboardList },
  { label: 'Projects', path: '/tasks/projects', icon: LayoutGrid },
]

const PAGE_TITLES: { match: (p: string) => boolean; title: string; subtitle: string }[] = [
  { match: (p) => p === '/tasks' || p === '/tasks/', title: 'Dashboard', subtitle: 'Tasks overview, capacity & daily timeline' },
  { match: (p) => p.startsWith('/tasks/departments'), title: 'Departments', subtitle: 'Department boards, projects & task progress' },
  { match: (p) => p.startsWith('/tasks/team-access'), title: 'Team Access', subtitle: 'Manage team members, admins, reporting & bulk import' },
  { match: (p) => p.startsWith('/tasks/projects/board'), title: 'Project Workspace', subtitle: 'Project tasks, board, timeline & summary' },
  { match: (p) => p.startsWith('/tasks/projects'), title: 'Projects', subtitle: 'All projects across departments' },
  { match: (p) => p.startsWith('/tasks/list'), title: 'All Tasks', subtitle: 'Assign work, track progress and review submissions' },
]

export function TaskManagementLayout() {
  const { pathname } = useLocation()
  const activeMeta = PAGE_TITLES.find((entry) => entry.match(pathname)) ?? PAGE_TITLES[0]

  return (
    <div className="flex min-h-[calc(100vh-4rem)] w-full flex-col bg-[#F8F9FA] text-[#1F2937]">
      {/* Horizontal HRMS Top Navbar (white surface + #D14E9A active pill) */}
      <header className="sticky top-0 z-20 border-b border-[#F3E8EE] bg-white px-6 py-2.5 shadow-[0_1px_4px_rgba(209,78,154,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-[#FDF2F8] px-2.5 py-1">
              <span className="text-[11px] font-extrabold uppercase tracking-[0.13em] text-[#D14E9A]">
                HRMS
              </span>
            </div>
            <div className="h-5 w-px bg-[#F3E8EE]" aria-hidden />
            <div>
              <h1 className="text-[15px] font-bold leading-tight text-[#1F2937]">
                {activeMeta.title}
              </h1>
              <p className="text-[11px] text-[#6B7280]">{activeMeta.subtitle}</p>
            </div>
          </div>

          <nav
            aria-label="HRMS Tasks Navigation"
            className="flex items-center gap-1.5 overflow-x-auto py-0.5"
          >
            {HRMS_NAV_ITEMS.map(({ label, path, end, icon: Icon }) => (
              <NavLink
                key={path}
                to={path}
                end={end}
                className={({ isActive }) =>
                  cn(
                    'inline-flex shrink-0 items-center gap-2 rounded-[10px] px-3.5 py-2 text-[13px] transition-all',
                    isActive
                      ? 'bg-[#D14E9A] font-bold text-white shadow-[0_4px_14px_rgba(209,78,154,0.32)]'
                      : 'font-medium text-[#4B5563] hover:bg-[#FDF2F8] hover:text-[#D14E9A]',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon
                      size={15}
                      strokeWidth={1.9}
                      className={isActive ? 'text-white' : 'text-[#6B7280]'}
                    />
                    <span>{label}</span>
                  </>
                )}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>

      {/* Full-Width Content Workspace */}
      <div className="flex-1 p-6">
        <Outlet />
      </div>
    </div>
  )
}
