import { Bell, ChevronDown, LogOut, Menu, Search, Settings, User } from 'lucide-react'
import { useCallback, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useClickOutside } from '@/hooks/useClickOutside'
import { useAuthStore } from '@/stores/authStore'
import { useUiStore } from '@/stores/uiStore'
import { initialsFromEmail, ROLE_LABELS } from '@/utils/roles'

export function Header() {
  const openSidebar = useUiStore((s) => s.openSidebar)
  const [bellOpen, setBellOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const closeBell = useCallback(() => setBellOpen(false), [])
  const closeProfile = useCallback(() => setProfileOpen(false), [])
  const user = useAuthStore((s) => s.user)
  const logout = useAuthStore((s) => s.logout)
  const navigate = useNavigate()
  const handleLogout = async () => {
    closeProfile()
    await logout()
    navigate('/login', { replace: true })
  }
  const bellRef = useClickOutside<HTMLDivElement>(closeBell)
  const profileRef = useClickOutside<HTMLDivElement>(closeProfile)

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-line bg-white/90 px-4 backdrop-blur sm:px-6">
      <button type="button" onClick={openSidebar} className="rounded-lg p-2 text-ink-muted hover:bg-slate-100 lg:hidden" aria-label="Open menu">
        <Menu size={20} />
      </button>

      <div className="relative max-w-md flex-1">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint" aria-hidden />
        <input
          type="search"
          placeholder="Search employees, reports…"
          aria-label="Search"
          className="w-full rounded-lg border border-line bg-canvas py-2 pl-9 pr-3 text-sm text-ink placeholder:text-ink-faint focus:border-brand-500 focus:outline-none"
        />
      </div>

      <div className="ml-auto flex items-center gap-2">
        <div className="relative" ref={bellRef}>
          <button
            type="button"
            onClick={() => setBellOpen((v) => !v)}
            className="relative rounded-lg p-2 text-ink-muted hover:bg-slate-100"
            aria-label="Notifications"
            aria-expanded={bellOpen}
          >
            <Bell size={20} />
          </button>
          {bellOpen && (
            <div className="absolute right-0 mt-2 w-72 rounded-xl border border-line bg-white p-2 shadow-pop">
              <p className="px-2 py-1.5 text-xs font-semibold uppercase tracking-wide text-ink-faint">Notifications</p>
              <p className="px-2 py-2 text-sm text-ink-muted">No notifications yet.</p>
            </div>
          )}
        </div>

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
                <p className="text-xs text-ink-muted">{user ? ROLE_LABELS[user.role] : ''}</p>
                <p className="truncate text-xs text-ink-faint">{user?.organization.name}</p>
              </div>
              <div className="my-1 border-t border-line" />
              <Link to="/settings" onClick={closeProfile} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-ink-muted hover:bg-slate-50">
                <User size={16} aria-hidden /> Profile
              </Link>
              <Link to="/settings" onClick={closeProfile} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-ink-muted hover:bg-slate-50">
                <Settings size={16} aria-hidden /> Settings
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
