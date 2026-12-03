import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarClock, Link2, Plus, Trash2, Users, Video } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { PageHeader } from '@/components/common/PageHeader'
import { useOfficeBase } from '@/hooks/useOfficeBase'
import { useRemote } from '@/hooks/useRemote'
import { roomService } from '@/services/roomService'
import { useAuthStore } from '@/stores/authStore'
import type { RoomType } from '@/types/room'
import { toUserMessage } from '@/utils/apiError'

export default function RoomsPage() {
  const navigate = useNavigate()
  const base = useOfficeBase()
  const role = useAuthStore((s) => s.user?.role)
  const canCreatePermanent = role === 'SUPER_ADMIN' || role === 'ADMIN' || role === 'MANAGER'
  const list = useRemote('rooms', () => roomService.list({ page: 1, page_size: 100 }))
  const rooms = list.data?.items ?? []

  const [filterType, setFilterType] = useState<'all' | RoomType>('all')
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [type, setType] = useState<RoomType>('TEMPORARY')
  const [capacity, setCapacity] = useState(20)
  const [description, setDescription] = useState('')
  const [scheduledAt, setScheduledAt] = useState('')
  const [copied, setCopied] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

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
      })
      setName('')
      setType('TEMPORARY')
      setCapacity(20)
      setDescription('')
      setScheduledAt('')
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
          </div>
          {error && <p className="mt-3 text-sm text-rose-600">{error}</p>}
          <div className="mt-4 flex justify-end">
            <Button variant="primary" onClick={() => void create()} disabled={saving || !name.trim()}>
              {saving ? 'Creating…' : 'Create room'}
            </Button>
          </div>
        </Card>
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

                <div className="flex items-center gap-2 pt-2">
                  <Button variant="primary" className="flex-1" onClick={() => navigate(`${base}/meet/${r.id}`)}>
                    <Video size={14} className="mr-1.5 inline" /> Join Room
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
