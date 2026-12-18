import { type FormEvent, useEffect, useState } from 'react'
import { DoorOpen, Loader2, Shield } from 'lucide-react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Logo } from '@/components/common/Logo'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { roomService } from '@/services/roomService'
import { tokenStore } from '@/services/tokenStore'
import { useAuthStore } from '@/stores/authStore'
import type { GuestInviteValidateResponse } from '@/types/room'
import { toUserMessage } from '@/utils/apiError'

/** Public landing page for fixed-room guest invites (/guest/join?invite=...). */
export default function GuestJoinPage() {
  useDocumentTitle('Join Meeting Room as Guest')
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const fetchCurrentUser = useAuthStore((s) => s.fetchCurrentUser)
  const inviteToken = params.get('invite') || params.get('token') || ''

  const [info, setInfo] = useState<GuestInviteValidateResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [joining, setJoining] = useState(false)
  const [guestName, setGuestName] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!inviteToken) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- surface the missing-token error immediately on mount
      setError('Missing guest invitation link.')
      setLoading(false)
      return
    }
    let alive = true
    roomService
      .validateGuestInvite(inviteToken)
      .then((res) => {
        if (alive) setInfo(res)
      })
      .catch((err) => {
        if (alive) setError(toUserMessage(err))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [inviteToken])

  const handleJoin = async (e: FormEvent) => {
    e.preventDefault()
    const clean = guestName.trim()
    if (!clean) {
      setError('Please enter your name.')
      return
    }
    setJoining(true)
    setError(null)
    try {
      const res = await roomService.joinGuestInvite(inviteToken, clean)
      tokenStore.set(res.access_token, res.refresh_token)
      await fetchCurrentUser()
      navigate(`/guest/rooms?room=${encodeURIComponent(res.room_id)}`, { replace: true })
    } catch (err) {
      setError(toUserMessage(err))
    } finally {
      setJoining(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-line bg-white p-6 shadow-pop sm:p-8">
        <div className="mb-5 flex items-center justify-center gap-3">
          <Logo size={36} />
          <span className="text-xl font-bold tracking-wide text-ink">TRACKORA</span>
        </div>

        {loading ? (
          <div className="flex flex-col items-center gap-3 py-8 text-sm text-ink-muted">
            <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
            Validating guest invitation…
          </div>
        ) : info ? (
          <form onSubmit={(e) => void handleJoin(e)} className="space-y-4">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-800">
                <Shield size={14} /> Guest Room Invitation
              </div>
              <h1 className="mt-1 text-lg font-bold text-ink">{info.organization_name}</h1>
              <p className="mt-1 flex items-center gap-1.5 text-sm font-medium text-brand-700">
                <DoorOpen size={15} /> Fixed Room: {info.room_name}
              </p>
              <p className="mt-2 text-xs leading-relaxed text-amber-900/80">
                Your guest access is restricted to <strong>{info.room_name}</strong>. Moving to any other office room
                requires permission from an Admin, Manager, or Team Lead.
              </p>
            </div>

            <div>
              <label htmlFor="guest-name" className="mb-1.5 block text-sm font-medium text-ink">
                Your Name
              </label>
              <input
                id="guest-name"
                type="text"
                placeholder="Enter your name (e.g. Client Priya)"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                disabled={joining}
                className="w-full rounded-lg border border-line bg-white px-3.5 py-2.5 text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100"
              />
            </div>

            {error && (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={joining}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
            >
              {joining ? <Loader2 className="h-4 w-4 animate-spin" /> : <DoorOpen size={16} />}
              {joining ? 'Joining Room…' : `Enter ${info.room_name} as Guest`}
            </button>
          </form>
        ) : (
          <div className="space-y-4 text-center">
            <p className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700">
              {error || 'Invalid or expired guest invitation link.'}
            </p>
            <button
              type="button"
              onClick={() => navigate('/login', { replace: true })}
              className="rounded-lg border border-line bg-white px-4 py-2 text-sm font-semibold text-ink hover:bg-slate-50"
            >
              Go to Sign In
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
