import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarClock, Check, ChevronDown, Link2, Lock, Plus, Search, Trash2, Users, Video } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { PageHeader } from '@/components/common/PageHeader'
import { useOfficeBase } from '@/hooks/useOfficeBase'
import { useRemote } from '@/hooks/useRemote'
import { roomService } from '@/services/roomService'
import { useAuthStore } from '@/stores/authStore'
import type { Contact, RoomJoinRequest, RoomType } from '@/types/room'
import { toUserMessage } from '@/utils/apiError'

const INTERNAL_FLOOR_DESCRIPTIONS = new Set(['Virtual office space', 'Virtual office shared space'])

export default function RoomsPage() {
  const navigate = useNavigate()
  const base = useOfficeBase()
  const me = useAuthStore((s) => s.user)
  const role = me?.role
  const canCreatePermanent = role === 'SUPER_ADMIN' || role === 'ADMIN' || role === 'MANAGER' || role === 'TEAM_LEAD'
  const list = useRemote('rooms', () => roomService.list({ page: 1, page_size: 100 }))
  const rawRooms = list.data?.items ?? []
  const rooms = useMemo(
    () => rawRooms.filter((r) => !INTERNAL_FLOOR_DESCRIPTIONS.has((r.description || '').trim())),
    [rawRooms],
  )

  const [contacts, setContacts] = useState<Contact[]>([])
  const [filterType, setFilterType] = useState<'all' | RoomType>('all')
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [type, setType] = useState<RoomType>('TEMPORARY')
  const [capacity, setCapacity] = useState(20)
  const [description, setDescription] = useState('')
  const [scheduledAt, setScheduledAt] = useState('')
  const [isRestricted, setIsRestricted] = useState(false)
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([])
  const [memberDropdownOpen, setMemberDropdownOpen] = useState(false)
  const [memberSearch, setMemberSearch] = useState('')
  const [incomingJoinRequests, setIncomingJoinRequests] = useState<RoomJoinRequest[]>([])
  const [respondingReqIds, setRespondingReqIds] = useState<Record<string, boolean>>({})
  const [copied, setCopied] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    roomService
      .contacts()
      .then((rows) => {
        if (alive) setContacts(rows.filter((c) => c.user_id !== me?.id && c.role !== 'GUEST'))
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [me?.id])

  useEffect(() => {
    let alive = true
    const loadIncoming = () => {
      roomService
        .incomingJoinRequests()
        .then((reqs) => {
          if (alive) setIncomingJoinRequests(reqs)
        })
        .catch(() => {})
    }
    loadIncoming()
    const iv = window.setInterval(loadIncoming, 3000)
    return () => {
      alive = false
      window.clearInterval(iv)
    }
  }, [])

  const filteredContacts = useMemo(() => {
    const q = memberSearch.trim().toLowerCase()
    if (!q) return contacts
    return contacts.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        (c.department_name || '').toLowerCase().includes(q) ||
        c.role.toLowerCase().includes(q),
    )
  }, [contacts, memberSearch])

  const toggleMember = (userId: string) => {
    setSelectedMemberIds((prev) => {
      const exists = prev.includes(userId)
      const next = exists ? prev.filter((id) => id !== userId) : [...prev, userId]
      if (!exists && next.length > 0) setIsRestricted(true)
      return next
    })
  }

  const respondJoinRequest = async (reqId: string, action: 'approve' | 'decline') => {
    if (respondingReqIds[reqId]) return
    setRespondingReqIds((p) => ({ ...p, [reqId]: true }))
    try {
      await roomService.respondJoinRequest(reqId, action)
      setIncomingJoinRequests((p) => p.filter((r) => r.id !== reqId))
      list.reload()
    } catch (e) {
      setError(toUserMessage(e))
    } finally {
      setRespondingReqIds((p) => {
        const next = { ...p }
        delete next[reqId]
        return next
      })
    }
  }

  const create = async () => {
    if (!name.trim()) return
    setSaving(true)
    setError(null)
    try {
      await roomService.create({
        name: name.trim(),
        type,
        capacity,
        description: description.trim() || undefined,
        scheduled_at: scheduledAt ? new Date(scheduledAt).toISOString() : null,
        is_restricted: isRestricted || selectedMemberIds.length > 0,
        allowed_user_ids: selectedMemberIds,
      })
      setName('')
      setType('TEMPORARY')
      setCapacity(20)
      setDescription('')
      setScheduledAt('')
      setIsRestricted(false)
      setSelectedMemberIds([])
      setMemberDropdownOpen(false)
      setMemberSearch('')
      setCreating(false)
      list.reload()
    } catch (e) {
      setError(toUserMessage(e))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (id: string) => {
    try {
      await roomService.remove(id)
      list.reload()
    } catch (e) {
      setError(toUserMessage(e))
    }
  }

  const filteredRooms = rooms.filter((r) => (filterType === 'all' ? true : r.type === filterType))

  return (
    <>
      <PageHeader
        title="Office Rooms Directory"
        description="Create permanent or temporary meeting rooms and jump into a live audio/video call."
        actions={
          <Button variant="primary" onClick={() => setCreating((v) => !v)}>
            <Plus size={15} className="mr-1.5 inline" />
            {creating ? 'Cancel' : canCreatePermanent ? 'Create Room' : 'Create Temporary Room'}
          </Button>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-line bg-white p-1">
          {([
            { value: 'all', label: `All Rooms (${rooms.length})` },
            { value: 'PERMANENT', label: `Permanent (${rooms.filter((r) => r.type === 'PERMANENT').length})` },
            { value: 'TEMPORARY', label: `Temporary (${rooms.filter((r) => r.type === 'TEMPORARY').length})` },
          ] as const).map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setFilterType(opt.value)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                filterType === opt.value ? 'bg-brand-600 text-white' : 'text-ink-muted hover:text-ink'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {creating && (
        <Card className="p-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-ink-muted">Room name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Engineering Huddle or All-Hands"
                className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink focus:border-brand-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-ink-muted">Type</label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as RoomType)}
                className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink focus:border-brand-400 focus:outline-none"
              >
                <option value="TEMPORARY">Temporary (ad-hoc huddle)</option>
                {canCreatePermanent && <option value="PERMANENT">Permanent (always-on)</option>}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-ink-muted">Capacity</label>
              <input
                type="number"
                min={2}
                max={100}
                value={capacity}
                onChange={(e) => setCapacity(Number(e.target.value))}
                className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink focus:border-brand-400 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-ink-muted">Description (optional)</label>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Sprint planning, standup, or open coworking"
                className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink focus:border-brand-400 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-ink-muted">Schedule for (optional)</label>
              <input
                type="datetime-local"
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
                className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink focus:border-brand-400 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label className="block text-xs font-medium text-ink-muted">
                  Assigned Members (Selected team members join directly; others must ask permission)
                </label>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isRestricted || selectedMemberIds.length > 0}
                    onChange={(e) => setIsRestricted(e.target.checked)}
                    className="rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                  />
                  Invite-only / Ask to Join enabled
                </label>
              </div>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setMemberDropdownOpen((v) => !v)}
                  className="flex w-full items-center justify-between rounded-lg border border-line bg-white px-3 py-2 text-left text-sm text-ink hover:border-slate-300 focus:border-brand-400 focus:outline-none"
                >
                  <span className="truncate">
                    {selectedMemberIds.length === 0
                      ? 'Select team members from dropdown (optional)...'
                      : `${selectedMemberIds.length} member${selectedMemberIds.length === 1 ? '' : 's'} assigned`}
                  </span>
                  <ChevronDown size={15} className="text-slate-400 shrink-0" />
                </button>
                {memberDropdownOpen && (
                  <div className="mt-1.5 rounded-lg border border-slate-200 bg-white p-2 shadow-lg">
                    <div className="relative mb-2">
                      <Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" />
                      <input
                        value={memberSearch}
                        onChange={(e) => setMemberSearch(e.target.value)}
                        placeholder="Search by name, email, or department..."
                        className="w-full rounded-md border border-slate-200 pl-8 pr-3 py-1.5 text-xs text-ink focus:border-brand-400 focus:outline-none"
                      />
                    </div>
                    <div className="max-h-48 overflow-y-auto divide-y divide-slate-100">
                      {filteredContacts.length === 0 ? (
                        <p className="py-3 text-center text-xs text-slate-400">No members match your search.</p>
                      ) : (
                        filteredContacts.map((c) => {
                          const selected = selectedMemberIds.includes(c.user_id)
                          return (
                            <button
                              key={c.user_id}
                              type="button"
                              onClick={() => toggleMember(c.user_id)}
                              className={`flex w-full items-center justify-between px-2.5 py-2 text-left text-xs transition-colors hover:bg-slate-50 ${
                                selected ? 'bg-blue-50/70' : ''
                              }`}
                            >
                              <div className="min-w-0 pr-2">
                                <div className="font-semibold text-slate-800 truncate">{c.name}</div>
                                <div className="text-[11px] text-slate-500 truncate">
                                  {c.email}
                                  {c.department_name ? ` · ${c.department_name}` : ''}
                                  {` · ${c.role.replace('_', ' ')}`}
                                </div>
                              </div>
                              <span
                                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                  selected
                                    ? 'border-blue-600 bg-blue-600 text-white'
                                    : 'border-slate-300 bg-white'
                                }`}
                              >
                                {selected && <Check size={11} />}
                              </span>
                            </button>
                          )
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>
              {selectedMemberIds.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {selectedMemberIds.map((uid) => {
                    const person = contacts.find((c) => c.user_id === uid)
                    if (!person) return null
                    return (
                      <span
                        key={uid}
                        className="inline-flex items-center gap-1 rounded-full bg-blue-50 border border-blue-200 px-2.5 py-0.5 text-xs font-medium text-blue-700"
                      >
                        {person.name}
                        {person.department_name ? ` (${person.department_name})` : ''}
                        <button
                          type="button"
                          onClick={() => toggleMember(uid)}
                          className="ml-0.5 text-blue-500 hover:text-blue-800"
                          aria-label={`Remove ${person.name}`}
                        >
                          ×
                        </button>
                      </span>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
          {error && <p className="mt-3 text-sm text-rose-600">{error}</p>}
          <div className="mt-4 flex justify-end">
            <Button variant="primary" onClick={() => void create()} disabled={saving || !name.trim()}>
              {saving ? 'Creating…' : 'Create room'}
            </Button>
          </div>
        </Card>
      )}

      {incomingJoinRequests.length > 0 && (
        <div className="mb-4 space-y-2">
          {incomingJoinRequests.map((req) => {
            const busy = Boolean(respondingReqIds[req.id])
            return (
              <div
                key={req.id}
                role="dialog"
                aria-label="Someone Wants to Join Meeting"
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 shadow-sm"
              >
                <div className="text-sm text-amber-950">
                  <span className="font-semibold">{req.requester_name}</span>
                  {req.requester_department ? ` (${req.requester_department})` : ''} is asking to join{' '}
                  <span className="font-semibold">{req.room_name}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="primary"
                    disabled={busy}
                    onClick={() => void respondJoinRequest(req.id, 'approve')}
                  >
                    Let In
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void respondJoinRequest(req.id, 'decline')}
                  >
                    Decline
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {list.loading && !list.data ? (
        <p className="px-6 py-10 text-center text-sm text-ink-muted">Loading…</p>
      ) : list.error ? (
        <p className="px-6 py-10 text-center text-sm text-rose-600">{list.error}</p>
      ) : filteredRooms.length === 0 ? (
        <Card>
          <EmptyState icon={Video} title="No rooms yet" description="Create a room to start a live call with your team." />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-3">
          {filteredRooms.map((r) => (
            <div
              key={r.id}
              style={{
                borderRadius: 12,
                border: '1px solid #e2e8f0',
                boxShadow: '0 4px 12px rgba(0,0,0,0.03)',
                background: '#ffffff',
                position: 'relative',
                overflow: 'hidden',
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              <div style={{ padding: '16px 20px', borderBottom: '1px solid #f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <Users size={16} color="#1677ff" />
                  <span style={{ fontWeight: 600, fontSize: 15, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
                </div>
                <span
                  style={{
                    backgroundColor: r.type === 'PERMANENT' ? '#1677ff' : '#f97316',
                    color: '#ffffff',
                    borderRadius: 6,
                    padding: '2px 8px',
                    fontSize: 10,
                    fontWeight: 700,
                    letterSpacing: '0.03em',
                  }}
                >
                  {r.type}
                </span>
              </div>

              <div style={{ padding: '16px 20px', flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12 }}>
                <p style={{ fontSize: 13, color: '#64748b', minHeight: 38, margin: 0 }}>
                  {r.description || 'Open virtual office room for team audio, video, and screen sharing.'}
                </p>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
                    <span style={{ color: '#64748b' }}>Capacity</span>
                    <span style={{ fontWeight: 600, color: '#0f172a' }}>Up to {r.capacity}</span>
                  </div>
                  <div style={{ height: 6, borderRadius: 99, backgroundColor: '#f1f5f9', overflow: 'hidden' }}>
                    <div style={{ width: '20%', height: '100%', backgroundColor: '#1677ff', borderRadius: 99 }} />
                  </div>
                </div>

                {r.scheduled_at && (
                  <p style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 500, color: '#2563eb' }}>
                    <CalendarClock size={13} /> {new Date(r.scheduled_at).toLocaleString()}
                  </p>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: '#475569' }}>
                  {r.created_by_name && (
                    <div>
                      Host: <strong style={{ color: '#0f172a' }}>{r.created_by_name}</strong>
                    </div>
                  )}
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
                    {r.is_restricted ? (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: '#b45309', backgroundColor: '#fef3c7', padding: '2px 7px', borderRadius: 6, fontSize: 11, fontWeight: 600 }}>
                        <Lock size={11} /> Invite-only ({(r.allowed_members?.length ?? 0)} assigned)
                      </span>
                    ) : (
                      <span style={{ color: '#059669', backgroundColor: '#ecfdf5', padding: '2px 7px', borderRadius: 6, fontSize: 11, fontWeight: 600 }}>
                        Open to office
                      </span>
                    )}
                    {(r.allowed_members ?? []).slice(0, 3).map((m) => (
                      <span key={m.user_id} style={{ backgroundColor: '#f1f5f9', color: '#334155', padding: '2px 6px', borderRadius: 6, fontSize: 11 }}>
                        {m.name}
                      </span>
                    ))}
                    {(r.allowed_members?.length ?? 0) > 3 && (
                      <span style={{ fontSize: 11, color: '#64748b' }}>+{(r.allowed_members?.length ?? 0) - 3} more</span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <Button variant="primary" className="flex-1" onClick={() => navigate(`${base}/meet/${r.id}`)}>
                    <Video size={14} className="mr-1.5 inline" /> {r.can_join_directly === false ? 'Ask to Join' : 'Join Room'}
                  </Button>
                  <button
                    type="button"
                    title="Copy invite link"
                    onClick={() => {
                      void navigator.clipboard?.writeText(`${window.location.origin}${base}/meet/${r.id}`)
                      setCopied(r.id)
                      window.setTimeout(() => setCopied(null), 1500)
                    }}
                    className="rounded-lg border border-line p-2 text-ink-muted hover:bg-slate-100"
                  >
                    <Link2 size={16} />
                  </button>
                  <button
                    type="button"
                    onClick={() => void remove(r.id)}
                    title="Delete room"
                    className="rounded-lg border border-line p-2 text-ink-muted hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
                {copied === r.id && <span className="text-center text-xs text-emerald-600">Link copied</span>}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  )
}
