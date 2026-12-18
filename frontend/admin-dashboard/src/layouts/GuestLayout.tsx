import { LogOut, Shield } from 'lucide-react'
import { Outlet, useNavigate } from 'react-router-dom'
import { Logo } from '@/components/common/Logo'
import { useAuthStore } from '@/stores/authStore'

/** Minimal layout for GUEST accounts: zero HRMS/CRM navigation, Virtual Office only. */
export function GuestLayout() {
  const navigate = useNavigate()
  const org = useAuthStore((s) => s.organization)
  const logout = useAuthStore((s) => s.logout)

  const handleExit = async () => {
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-50">
      <header className="flex h-16 shrink-0 items-center justify-between border-b border-line bg-white px-5">
        <div className="flex items-center gap-3">
          <Logo size={28} />
          <span className="text-sm font-bold tracking-wide text-ink">TRACKORA</span>
          <span className="text-xs text-ink-muted">· {org?.name || 'Virtual Office'}</span>
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
            <Shield size={12} /> Guest Access
          </span>
        </div>
        <button
          type="button"
          onClick={() => void handleExit()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-semibold text-ink hover:bg-slate-50"
        >
          <LogOut size={14} /> Exit Guest Session
        </button>
      </header>
      <main className="min-h-0 flex-1 overflow-hidden">
        <Outlet />
      </main>
    </div>
  )
}
