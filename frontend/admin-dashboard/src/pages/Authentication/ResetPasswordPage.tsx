import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Logo } from '@/components/common/Logo'
import { authService } from '@/services/authService'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { toUserMessage } from '@/utils/apiError'

const PW_HINT = 'At least 8 characters, with a letter and a digit.'
const inputClass = 'w-full rounded-lg border border-line bg-white px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100'

export default function ResetPasswordPage() {
  useDocumentTitle('Set a new password')
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (loading) return
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      setError(`Weak password. ${PW_HINT}`)
      return
    }
    if (password !== confirm) {
      setError('The two passwords do not match.')
      return
    }
    setError(null)
    setLoading(true)
    try {
      await authService.resetPassword(token, password)
      setDone(true)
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
          {done ? (
            <div className="text-center">
              <CheckCircle2 size={36} className="mx-auto text-emerald-600" aria-hidden />
              <h1 className="mt-3 text-xl font-semibold text-ink">Password updated</h1>
              <p className="mt-2 text-sm text-ink-muted">Your password has been reset. Please sign in with your new password.</p>
              <Link to="/login" className="mt-6 inline-block rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700">
                Go to sign in
              </Link>
            </div>
          ) : !token ? (
            <div className="text-center">
              <AlertCircle size={36} className="mx-auto text-red-500" aria-hidden />
              <h1 className="mt-3 text-xl font-semibold text-ink">Invalid reset link</h1>
              <p className="mt-2 text-sm text-ink-muted">This link is missing its token. Request a new reset link and try again.</p>
              <Link to="/forgot-password" className="mt-6 inline-block text-sm font-medium text-brand-600 hover:text-brand-700">
                Request a new link
              </Link>
            </div>
          ) : (
            <>
              <h1 className="text-xl font-semibold text-ink">Set a new password</h1>
              <p className="mt-1 text-sm text-ink-muted">{PW_HINT}</p>
              {error && (
                <div role="alert" className="mt-5 flex gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800">
                  <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden />
                  <p>{error}</p>
                </div>
              )}
              <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
                <div>
                  <label htmlFor="pw" className="mb-1.5 block text-sm font-medium text-ink">New password</label>
                  <input id="pw" type="password" autoComplete="new-password" maxLength={128}
                    value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} />
                </div>
                <div>
                  <label htmlFor="confirm" className="mb-1.5 block text-sm font-medium text-ink">Confirm new password</label>
                  <input id="confirm" type="password" autoComplete="new-password" maxLength={128}
                    value={confirm} onChange={(e) => setConfirm(e.target.value)} className={inputClass} />
                </div>
                <button type="submit" disabled={loading}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white shadow-card transition-colors hover:bg-brand-700 disabled:opacity-70">
                  {loading ? (<><Loader2 size={16} className="animate-spin" aria-hidden /> Saving…</>) : 'Set new password'}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
