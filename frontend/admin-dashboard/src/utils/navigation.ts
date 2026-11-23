import {
  Building2,
  CalendarCheck,
  ChartColumn,
  Image,
  LayoutDashboard,
  Radio,
  ScrollText,
  Settings,
  TrendingUp,
  Users,
  Video,
} from 'lucide-react'
import type { NavItem } from '@/types'

export const NAV_ITEMS: NavItem[] = [
  { label: 'Dashboard', path: '/dashboard', icon: LayoutDashboard },
  { label: 'Live Monitoring', path: '/live-monitoring', icon: Radio },
  { label: 'Employees', path: '/employees', icon: Users },
  { label: 'Departments', path: '/departments', icon: Building2, roles: ['SUPER_ADMIN', 'ADMIN', 'MANAGER'] },
  { label: 'Screenshots', path: '/screenshots', icon: Image },
  { label: 'Screen Recordings', path: '/recordings', icon: Video },
  { label: 'Attendance', path: '/attendance', icon: CalendarCheck },
  { label: 'Activity Logs', path: '/activity-logs', icon: ScrollText },
  { label: 'Analytics', path: '/analytics', icon: TrendingUp, roles: ['SUPER_ADMIN', 'ADMIN', 'MANAGER'] },
  { label: 'Reports', path: '/reports', icon: ChartColumn },
  { label: 'Settings', path: '/settings', icon: Settings },
]
