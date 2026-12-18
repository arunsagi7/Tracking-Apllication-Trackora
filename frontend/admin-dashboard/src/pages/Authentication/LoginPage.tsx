import { AlertCircle, Eye, EyeOff, Loader2, ShieldCheck } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Logo } from '@/components/common/Logo'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { useAuthStore } from '@/stores/authStore'
import { toUserMessage } from '@/utils/apiError'
import { cn } from '@/utils/cn'

interface FieldErrors {
  organization_slug?: string
  email?: string
  password?: string
}

// Same shape the backend enforces for organization slugs (2-63 chars, lowercase, hyphen separated).
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function validate(slug: string, email: string, password: string): FieldErrors {
  const errors: FieldErrors = {}
  if (!slug) errors.organization_slug = 'Enter your organization slug.'
  else if (slug.length < 2 || slug.length > 63 || !SLUG_PATTERN.test(slug)) {
    errors.organization_slug = 'Use lowercase letters, numbers and hyphens only (for example: acme-corp).'
  }
  if (!email) errors.email = 'Enter your email address.'
  else if (!EMAIL_PATTERN.test(email)) errors.email = 'Enter a valid email address.'
  if (!password) errors.password = 'Enter your password.'
  return errors
}

const inputClass = (invalid: boolean) =>
  cn(
    'w-full rounded-lg border bg-white px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:ring-2',
    invalid ? 'border-red-400 focus:ring-red-200' : 'border-line focus:border-brand-500 focus:ring-brand-100',
  )

export default function LoginPage() {
  useDocumentTitle('Sign in')
  const navigate = useNavigate()
  const location = useLocation()
  const login = useAuthStore((s) => s.login)
  const completeMfaLogin = useAuthStore((s) => s.completeMfaLogin)
  const isLoading = useAuthStore((s) => s.isLoading)
  const sessionNotice = useAuthStore((s) => s.sessionNotice)

  const [slug, setSlug] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [errors, setErrors] = useState<FieldErrors>({})
  const [apiError, setApiError] = useState<string | null>(null)

  // Second step (only for accounts with MFA enabled).
  const [mfaToken, setMfaToken] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [useRecovery, setUseRecovery] = useState(false)

  const from = (location.state as { from?: string } | null)?.from
  const destination = from && from !== '/login' ? from : '/dashboard'

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (isLoading) return
    const cleanSlug = slug.trim().toLowerCase()
    const cleanEmail = email.trim().toLowerCase()
    const found = validate(cleanSlug, cleanEmail, password)
    setErrors(found)
    setApiError(null)
    if (Object.keys(found).length > 0) return

    try {
      const result = await login({ organization_slug: cleanSlug, email: cleanEmail, password })
      if (result.mfaRequired && result.mfaToken) {
        setMfaToken(result.mfaToken)
        return
      }
      navigate(destination, { replace: true })
    } catch (error) {
      setPassword('')
      setApiError(toUserMessage(error))
    }
  }

  async function handleMfaSubmit(event: FormEvent) {
    event.preventDefault()
    if (isLoading || !mfaToken) return
    setApiError(null)
    const value = code.trim()
    if (!value) {
      setApiError(useRecovery ? 'Enter a recovery code.' : 'Enter the 6-digit code from your authenticator app.')
      return
    }
    try {
      await completeMfaLogin(mfaToken, useRecovery ? undefined : value, useRecovery ? value : undefined)
      navigate(destination, { replace: true })
    } catch (error) {
      setCode('')
      setApiError(toUserMessage(error))
    }
  }

  const banner = apiError ?? sessionNotice

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center justify-center gap-3">
          <Logo size={42} />
          <span className="text-2xl font-bold tracking-wide text-ink">TRACKORA</span>
        </div>

        <div className="rounded-2xl border border-line bg-white p-6 shadow-pop sm:p-8">
          {!mfaToken ? (
            <>
              <h1 className="text-xl font-semibold text-ink">Sign in to your workspace</h1>
              <p className="mt-1 text-sm text-ink-muted">Use your organization slug and the account your admin created for you.</p>

              {banner && (
                <div role="alert" className="mt-5 flex gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800">
                  <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden />
                  <p>{banner}</p>
                </div>
              )}

              <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
                <div>
                  <label htmlFor="organization_slug" className="mb-1.5 block text-sm font-medium text-ink">Organization slug</label>
                  <input
                    id="organization_slug"
                    name="organization_slug"
                    type="text"
                    autoComplete="organization"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="acme-corp"
                    value={slug}
                    onChange={(e) => setSlug(e.target.value)}
                    aria-invalid={!!errors.organization_slug}
                    aria-describedby={errors.organization_slug ? 'slug-error' : undefined}
                    className={inputClass(!!errors.organization_slug)}
                  />
                  {errors.organization_slug && <p id="slug-error" className="mt-1.5 text-xs text-red-600">{errors.organization_slug}</p>}
                </div>

                <div>
                  <label htmlFor="email" className="mb-1.5 block text-sm font-medium text-ink">Email address</label>
                  <input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="username"
                    placeholder="you@company.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    aria-invalid={!!errors.email}
                    aria-describedby={errors.email ? 'email-error' : undefined}
                    className={inputClass(!!errors.email)}
                  />
                  {errors.email && <p id="email-error" className="mt-1.5 text-xs text-red-600">{errors.email}</p>}
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label htmlFor="password" className="block text-sm font-medium text-ink">Password</label>
                    <Link
                      to="/forgot-password"
                      state={{ slug: slug.trim().toLowerCase(), email: email.trim().toLowerCase() }}
                      className="text-xs font-medium text-brand-600 hover:text-brand-700"
                    >
                      Forgot password?
                    </Link>
                  </div>
                  <div className="relative">
                    <input
                      id="password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      placeholder="Enter your password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      maxLength={128}
                      aria-invalid={!!errors.password}
                      aria-describedby={errors.password ? 'password-error' : undefined}
                      className={cn(inputClass(!!errors.password), 'pr-11')}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute inset-y-0 right-0 flex items-center px-3 text-ink-faint hover:text-ink-muted"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      aria-pressed={showPassword}
                    >
                      {showPassword ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
                    </button>
                  </div>
                  {errors.password && <p id="password-error" className="mt-1.5 text-xs text-red-600">{errors.password}</p>}
                </div>

                <button
                  type="submit"
                  disabled={isLoading}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white shadow-card transition-colors hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-70"
                >
                  {isLoading ? (<><Loader2 size={16} className="animate-spin" aria-hidden /> Signing in…</>) : 'Sign in'}
                </button>
              </form>
            </>
          ) : (
            <>
              <h1 className="text-xl font-semibold text-ink">Two-factor verification</h1>
              <p className="mt-1 text-sm text-ink-muted">
                {useRecovery
                  ? 'Enter one of your saved recovery codes.'
                  : 'Enter the 6-digit code from your authenticator app.'}
              </p>

              {banner && (
                <div role="alert" className="mt-5 flex gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800">
                  <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden />
                  <p>{banner}</p>
                </div>
              )}

              <form onSubmit={handleMfaSubmit} noValidate className="mt-6 space-y-4">
                <div>
                  <label htmlFor="mfa-code" className="mb-1.5 block text-sm font-medium text-ink">
                    {useRecovery ? 'Recovery code' : 'Authentication code'}
                  </label>
                  <input
                    id="mfa-code"
                    name="mfa-code"
                    type="text"
                    inputMode={useRecovery ? 'text' : 'numeric'}
                    autoComplete="one-time-code"
                    autoFocus
                    placeholder={useRecovery ? 'xxxx-xxxx' : '123456'}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    className={inputClass(false)}
                  />
                </div>

                <button
                  type="submit"
                  disabled={isLoading}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white shadow-card transition-colors hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-70"
                >
                  {isLoading ? (<><Loader2 size={16} className="animate-spin" aria-hidden /> Verifying…</>) : 'Verify'}
                </button>
              </form>

              <button
                type="button"
                onClick={() => { setUseRecovery((v) => !v); setCode(''); setApiError(null) }}
                className="mt-4 text-xs font-medium text-brand-600 hover:text-brand-700"
              >
                {useRecovery ? 'Use an authenticator code instead' : "Can't access your authenticator? Use a recovery code"}
              </button>
            </>
          )}
        </div>

        <p className="mt-5 flex items-center justify-center gap-1.5 text-xs text-ink-faint">
          <ShieldCheck size={14} aria-hidden /> Your session stays signed in after refreshing this tab. Sign out to end it.
        </p>
      </div>
    </div>
  )
}
