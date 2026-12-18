import { AlertCircle, ArrowLeft, Loader2, MailCheck } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Logo } from '@/components/common/Logo'
import { authService } from '@/services/authService'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { toUserMessage } from '@/utils/apiError'

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const inputClass = 'w-full rounded-lg border border-line bg-white px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100'

export default function ForgotPasswordPage() {
  useDocumentTitle('Reset your password')
  const prefill = (useLocation().state as { slug?: string; email?: string } | null) ?? {}
  const [slug, setSlug] = useState(prefill.slug ?? '')
  const [email, setEmail] = useState(prefill.email ?? '')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [sent, setSent] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (loading) return
    const cleanSlug = slug.trim().toLowerCase()
    const cleanEmail = email.trim().toLowerCase()
    if (!SLUG_PATTERN.test(cleanSlug) || !EMAIL_PATTERN.test(cleanEmail)) {
      setError('Enter your organization slug and a valid email address.')
      return
    }
    setError(null)
    setLoading(true)
    try {
      await authService.forgotPassword(cleanEmail, cleanSlug)
      setSent(true)
    } catch (e) {
      setError(toUserMessage(e))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center justify-center gap-3">
          <Logo size={42} />
          <span className="text-2xl font-bold tracking-wide text-ink">TRACKORA</span>
        </div>
        <div className="rounded-2xl border border-line bg-white p-6 shadow-pop sm:p-8">
          {sent ? (
            <div className="text-center">
              <MailCheck size={36} className="mx-auto text-emerald-600" aria-hidden />
              <h1 className="mt-3 text-xl font-semibold text-ink">Check your email</h1>
              <p className="mt-2 text-sm text-ink-muted">
                If an account exists for that email in this organization, we have sent a link to reset the password.
                The link expires soon, so use it as quickly as you can.
              </p>
              <Link to="/login" className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:text-brand-700">
                <ArrowLeft size={15} aria-hidden /> Back to sign in
              </Link>
            </div>
          ) : (
            <>
              <h1 className="text-xl font-semibold text-ink">Reset your password</h1>
              <p className="mt-1 text-sm text-ink-muted">Enter your organization slug and email. We will send a reset link.</p>
              {error && (
                <div role="alert" className="mt-5 flex gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800">
                  <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden />
                  <p>{error}</p>
                </div>
              )}
              <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
                <div>
                  <label htmlFor="slug" className="mb-1.5 block text-sm font-medium text-ink">Organization slug</label>
                  <input id="slug" type="text" autoCapitalize="none" spellCheck={false} placeholder="acme-corp"
                    value={slug} onChange={(e) => setSlug(e.target.value)} className={inputClass} />
                </div>
                <div>
                  <label htmlFor="email" className="mb-1.5 block text-sm font-medium text-ink">Email address</label>
                  <input id="email" type="email" autoComplete="username" placeholder="you@company.com"
                    value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} />
                </div>
                <button type="submit" disabled={loading}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white shadow-card transition-colors hover:bg-brand-700 disabled:opacity-70">
                  {loading ? (<><Loader2 size={16} className="animate-spin" aria-hidden /> Sending…</>) : 'Send reset link'}
                </button>
              </form>
              <Link to="/login" className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:text-brand-700">
                <ArrowLeft size={15} aria-hidden /> Back to sign in
              </Link>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
