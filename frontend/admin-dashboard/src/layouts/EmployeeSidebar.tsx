import { LogOut, X } from 'lucide-react'
import { NavLink, useNavigate } from 'react-router-dom'
import { Logo } from '@/components/common/Logo'
import { useAuthStore } from '@/stores/authStore'
import { useUiStore } from '@/stores/uiStore'
import { cn } from '@/utils/cn'
import { env } from '@/utils/env'
import { ACCOUNTANT_NAV_ITEMS, EMPLOYEE_NAV_ITEMS } from '@/utils/navigation'
import { initialsFromEmail, ROLE_LABELS } from '@/utils/roles'

function SelfServiceSidebar({ items }: { items: typeof EMPLOYEE_NAV_ITEMS }) {
  const open = useUiStore((s) => s.sidebarOpen)
  const close = useUiStore((s) => s.closeSidebar)
  const user = useAuthStore((s) => s.user)
  const logout = useAuthStore((s) => s.logout)
  const navigate = useNavigate()
  const handleLogout = async () => {
    close()
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <>
      {open && <div className="fixed inset-0 z-30 bg-ink/40 lg:hidden" onClick={close} aria-hidden />}
      <aside
        aria-label="Primary"
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-line bg-white transition-transform duration-200 lg:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex h-16 items-center justify-between border-b border-line px-5">
          <div className="flex items-center gap-3">
            <Logo />
            <span className="text-lg font-bold tracking-wide text-ink">TRACKORA</span>
          </div>
          <button type="button" onClick={close} className="rounded-lg p-1.5 text-ink-muted hover:bg-slate-100 lg:hidden" aria-label="Close menu">
            <X size={18} />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {items.filter((item) => !item.roles || (user && item.roles.includes(user.role))).map(({ label, path, icon: Icon }) => (
            <div key={path}>
              <NavLink
                to={path}
                end={path === '/me' || path === '/me/team-tasks'}
                onClick={close}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
                    isActive ? 'bg-brand-50 text-brand-700' : 'text-ink-muted hover:bg-brand-50 hover:text-brand-700',
                  )
                }
              >
                <Icon size={18} aria-hidden />
                {label}
              </NavLink>
            </div>
          ))}
        </nav>

        <div className="space-y-3 border-t border-line p-4">
          <p className="px-1 text-xs text-ink-faint">Trackora v{env.appVersion}</p>
          <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white">{user ? initialsFromEmail(user.email) : '?'}</div>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-ink">{user?.email}</p>
              <p className="truncate text-xs text-ink-muted">{user ? ROLE_LABELS[user.role] : ''}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-ink-muted hover:bg-slate-50"
          >
            <LogOut size={18} aria-hidden />
            Logout
          </button>
        </div>
      </aside>
    </>
  )
}

export function EmployeeSidebar() {
  return <SelfServiceSidebar items={EMPLOYEE_NAV_ITEMS} />
}

export function AccountantSidebar() {
  return <SelfServiceSidebar items={ACCOUNTANT_NAV_ITEMS} />
}
