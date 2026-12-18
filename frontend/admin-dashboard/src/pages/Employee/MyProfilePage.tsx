import { AlertCircle, CheckCircle2, KeyRound, Loader2 } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Card } from '@/components/common/Card'
import { PageHeader } from '@/components/common/PageHeader'
import { useAuthStore } from '@/stores/authStore'
import { ROLE_LABELS } from '@/utils/roles'
import { toUserMessage } from '@/utils/apiError'

const PW_HINT = 'At least 8 characters, with a letter and a digit.'
const inputClass = 'w-full rounded-lg border border-line bg-white px-3.5 py-2.5 text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100'

export default function MyProfilePage() {
  const user = useAuthStore((s) => s.user)
  const changePassword = useAuthStore((s) => s.changePassword)

  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState(false)
  const [busy, setBusy] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setError(null)
    setOk(false)
    if (next.length < 8 || !/[A-Za-z]/.test(next) || !/\d/.test(next)) {
      setError(`Weak password. ${PW_HINT}`)
      return
    }
    if (next !== confirm) {
      setError('The two new passwords do not match.')
      return
    }
    if (next === current) {
      setError('The new password must be different from the current one.')
      return
    }
    setBusy(true)
    try {
      await changePassword(current, next)
      setOk(true)
      setCurrent(''); setNext(''); setConfirm('')
    } catch (e) {
      setError(toUserMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader title="My Profile" description="Your account details and password." />

      <Card className="px-6 py-5">
        <h2 className="text-sm font-semibold text-ink">Account</h2>
        <dl className="mt-3 grid grid-cols-1 gap-y-2 text-sm sm:grid-cols-2">
          <div><dt className="text-ink-faint">Email</dt><dd className="text-ink">{user?.email ?? '—'}</dd></div>
          <div><dt className="text-ink-faint">Role</dt><dd className="text-ink">{user ? ROLE_LABELS[user.role] : '—'}</dd></div>
          <div><dt className="text-ink-faint">Organization</dt><dd className="text-ink">{user?.organization?.name ?? '—'}</dd></div>
        </dl>
      </Card>

      <Card className="mt-4 px-6 py-5">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-ink"><KeyRound size={16} aria-hidden /> Change password</h2>
        <p className="mt-1 text-sm text-ink-muted">Changing your password signs you out of every other device.</p>

        {error && (
          <div role="alert" className="mt-4 flex gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800">
            <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden /><p>{error}</p>
          </div>
        )}
        {ok && (
          <div role="status" className="mt-4 flex gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-800">
            <CheckCircle2 size={18} className="mt-0.5 shrink-0" aria-hidden /><p>Your password has been changed.</p>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="mt-4 max-w-md space-y-4">
          <div>
            <label htmlFor="cur" className="mb-1.5 block text-sm font-medium text-ink">Current password</label>
            <input id="cur" type="password" autoComplete="current-password" maxLength={128}
              value={current} onChange={(e) => setCurrent(e.target.value)} className={inputClass} />
          </div>
          <div>
            <label htmlFor="new" className="mb-1.5 block text-sm font-medium text-ink">New password</label>
            <input id="new" type="password" autoComplete="new-password" maxLength={128}
              value={next} onChange={(e) => setNext(e.target.value)} className={inputClass} />
            <p className="mt-1 text-xs text-ink-faint">{PW_HINT}</p>
          </div>
          <div>
            <label htmlFor="cf" className="mb-1.5 block text-sm font-medium text-ink">Confirm new password</label>
            <input id="cf" type="password" autoComplete="new-password" maxLength={128}
              value={confirm} onChange={(e) => setConfirm(e.target.value)} className={inputClass} />
          </div>
          <button type="submit" disabled={busy}
            className="flex items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white shadow-card transition-colors hover:bg-brand-700 disabled:opacity-70">
            {busy ? (<><Loader2 size={16} className="animate-spin" aria-hidden /> Saving…</>) : 'Change password'}
          </button>
        </form>
      </Card>
    </>
  )
}
