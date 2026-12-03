import { Loader2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Logo } from '@/components/common/Logo'
import { useAuthStore } from '@/stores/authStore'

/**
 * One-time sign-in landing page. The desktop app opens `…/sso?code=<one-time-code>`; we exchange
 * the code for a real session (POST /auth/sso-exchange) and drop the user on their dashboard — no
 * credentials needed. The code is single-use and short-lived, so we run the exchange exactly once.
 */
export default function SsoPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const ssoLogin = useAuthStore((s) => s.ssoLogin)
  const [failed, setFailed] = useState(false)
  const ran = useRef(false)

  useEffect(() => {
    if (ran.current) return
    ran.current = true
    const code = params.get('code')
    if (!code) {
      navigate('/login', { replace: true })
      return
    }
    void (async () => {
      try {
        await ssoLogin(code)
        // Staff land on /dashboard; employees are auto-redirected to /me by StaffRoute.
        navigate('/dashboard', { replace: true })
      } catch {
        setFailed(true)
      }
    })()
  }, [params, navigate, ssoLogin])

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-canvas px-4 text-center">
      <Logo />
      {failed ? (
        <div className="flex max-w-sm flex-col items-center gap-3">
          <p className="text-sm text-red-700">
            This sign-in link has expired or was already used. Please sign in with your email and password.
          </p>
          <button
            type="button"
            onClick={() => navigate('/login', { replace: true })}
            className="flex items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white shadow-card transition-colors hover:bg-brand-700"
          >
            Go to sign in
          </button>
        </div>
      ) : (
        <p className="flex items-center gap-2 text-sm text-ink-muted">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Signing you in…
        </p>
      )}
    </div>
  )
}
