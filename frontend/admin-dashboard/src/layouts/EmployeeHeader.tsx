import { ChevronDown, LogOut, Menu, UserRound } from 'lucide-react'
import { useCallback, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { NotificationBell } from '@/components/common/NotificationBell'
import { useClickOutside } from '@/hooks/useClickOutside'
import { useAuthStore } from '@/stores/authStore'
import { useUiStore } from '@/stores/uiStore'
import { initialsFromEmail } from '@/utils/roles'

export function EmployeeHeader() {
  const openSidebar = useUiStore((s) => s.openSidebar)
  const [profileOpen, setProfileOpen] = useState(false)
  const closeProfile = useCallback(() => setProfileOpen(false), [])
  const user = useAuthStore((s) => s.user)
  const logout = useAuthStore((s) => s.logout)
  const navigate = useNavigate()
  const handleLogout = async () => {
    closeProfile()
    await logout()
    navigate('/login', { replace: true })
  }
  const profileRef = useClickOutside<HTMLDivElement>(closeProfile)

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-line bg-white/90 px-4 backdrop-blur sm:px-6">
      <button type="button" onClick={openSidebar} className="rounded-lg p-2 text-ink-muted hover:bg-slate-100 lg:hidden" aria-label="Open menu">
        <Menu size={20} />
      </button>
      <p className="text-sm font-semibold text-ink">My Dashboard</p>

      <div className="ml-auto flex items-center gap-2">
        <NotificationBell />
        <div className="relative" ref={profileRef}>
          <button
            type="button"
            onClick={() => setProfileOpen((v) => !v)}
            className="flex items-center gap-2 rounded-lg p-1.5 hover:bg-slate-100"
            aria-label="Profile menu"
            aria-expanded={profileOpen}
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white">{user ? initialsFromEmail(user.email) : '?'}</span>
            <span className="hidden max-w-[10rem] truncate text-sm font-medium text-ink sm:block">{user?.email}</span>
            <ChevronDown size={16} className="hidden text-ink-faint sm:block" aria-hidden />
          </button>
          {profileOpen && (
            <div className="absolute right-0 mt-2 w-52 rounded-xl border border-line bg-white p-1.5 shadow-pop">
              <div className="px-3 py-2">
                <p className="truncate text-sm font-medium text-ink">{user?.email}</p>
                <p className="truncate text-xs text-ink-faint">{user?.organization.name}</p>
              </div>
              <div className="my-1 border-t border-line" />
              <Link to="/me/profile" onClick={closeProfile} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-ink-muted hover:bg-slate-50">
                <UserRound size={16} aria-hidden /> My Profile
              </Link>
              <button type="button" onClick={() => void handleLogout()} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-ink-muted hover:bg-slate-50">
                <LogOut size={16} aria-hidden /> Logout
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}
