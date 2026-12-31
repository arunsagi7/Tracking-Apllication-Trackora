import {
  AppWindow,
  Building2,
  CalendarCheck,
  CalendarClock,
  ClipboardCheck,
  ClipboardList,
  ChartColumn,
  History,
  BriefcaseBusiness,
  Image,
  LayoutDashboard,
  Radio,
  ScrollText,
  Settings,
  TrendingUp,
  UserRound,
  Users,
  UsersRound,
  Video,
} from 'lucide-react'
import type { NavItem } from '@/types'

export const NAV_ITEMS: NavItem[] = [
  { label: 'Dashboard', path: '/dashboard', icon: LayoutDashboard },
  { label: 'Organizations', path: '/platform/organizations', icon: Building2, roles: ['SUPER_ADMIN'] },
  { label: 'Live Monitoring', path: '/live-monitoring', icon: Radio },
  { label: 'Employees', path: '/employees', icon: Users },
  { label: 'Billion Talent Profile', path: '/talent-profiles', icon: BriefcaseBusiness, roles: ['SUPER_ADMIN', 'ADMIN'] },
  { label: 'Category', path: '/departments', icon: Building2, roles: ['SUPER_ADMIN', 'ADMIN', 'MANAGER'] },
  { label: 'Screenshots', path: '/screenshots', icon: Image },
  { label: 'Screen Recordings', path: '/recordings', icon: Video },
  { label: 'Attendance', path: '/attendance', icon: CalendarCheck },
  { label: 'Leave', path: '/leave', icon: CalendarClock, roles: ['ADMIN', 'MANAGER'] },
  { label: 'Tasks', path: '/tasks', icon: ClipboardList, roles: ['ADMIN', 'MANAGER', 'TEAM_LEAD'] },
  { label: 'Team Tasks', path: '/tasks/team', icon: UsersRound, roles: ['TEAM_LEAD'] },
  { label: 'Virtual Office', path: '/rooms', icon: Video },
  { label: 'Corrections', path: '/corrections', icon: ClipboardCheck, roles: ['ADMIN', 'MANAGER'] },
  { label: 'Activity Logs', path: '/activity-logs', icon: ScrollText },
  { label: 'Analytics', path: '/analytics', icon: TrendingUp, roles: ['SUPER_ADMIN', 'ADMIN', 'MANAGER'] },
  { label: 'Reports', path: '/reports', icon: ChartColumn },
  { label: 'Settings', path: '/settings', icon: Settings },
]

/** The employee self-service dashboard navigation (/me/*). */
export const EMPLOYEE_NAV_ITEMS: NavItem[] = [
  { label: 'Overview', path: '/me', icon: LayoutDashboard },
  { label: 'My Attendance', path: '/me/attendance', icon: CalendarCheck },
  { label: 'Leave', path: '/me/leave', icon: CalendarClock },
  { label: 'Tasks', path: '/me/tasks', icon: ClipboardList },
  { label: 'Virtual Office', path: '/me/rooms', icon: Video },
  { label: 'Activity', path: '/me/activity', icon: TrendingUp },
  { label: 'Applications', path: '/me/apps', icon: AppWindow },
  { label: 'Work History', path: '/me/history', icon: History },
  { label: 'My Profile', path: '/me/profile', icon: UserRound },
]

/** Accountant self-service navigation. */
export const ACCOUNTANT_NAV_ITEMS: NavItem[] = EMPLOYEE_NAV_ITEMS
  .slice(0, 1)
  .concat([{ label: 'Employees', path: '/me/employees', icon: Users }], EMPLOYEE_NAV_ITEMS.slice(1))
