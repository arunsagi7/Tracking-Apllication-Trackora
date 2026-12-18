import { useEffect, useState } from 'react'
import { Clock, Copy, Search, X } from 'lucide-react'
import { roomService } from '@/services/roomService'
import type { Contact } from '@/types/room'
import { getAvatarUrl } from './avatarUtils'
import { OFFICE_ZONES, type OfficeZone } from './officeZonesData'

export function CosmosModals({
  userName,
  userEmail,
  userRole,
  orgName,
  orgSlug,
  basePath,
  contacts,
  activeOnlineCount,
  isUserPrefOpen,
  onCloseUserPref,
  isInviteOpen,
  onCloseInvite,
  isOfficeHoursOpen,
  onCloseOfficeHours,
  isSpaceSettingsOpen,
  onCloseSpaceSettings,
  isAnalyticsOpen,
  onCloseAnalytics,
  isQuickSearchOpen,
  onCloseQuickSearch,
  onSelectZone,
  onSelectContact,
  onNavigateMembers,
  onNotify,
}: {
  userName: string
  userEmail: string
  userRole: string
  orgName: string
  orgSlug: string
  basePath: string
  contacts: Contact[]
  activeOnlineCount: number
  isUserPrefOpen: boolean
  onCloseUserPref: () => void
  isInviteOpen: boolean
  onCloseInvite: () => void
  isOfficeHoursOpen: boolean
  onCloseOfficeHours: () => void
  isSpaceSettingsOpen: boolean
  onCloseSpaceSettings: () => void
  isAnalyticsOpen: boolean
  onCloseAnalytics: () => void
  isQuickSearchOpen: boolean
  onCloseQuickSearch: () => void
  onSelectZone: (zone: OfficeZone) => void
  onSelectContact: (contact: Contact) => void
  onNavigateMembers: () => void
  onNotify: (msg: string) => void
}) {
  const [inviteSearch, setInviteSearch] = useState('')
  const [inviteMode, setInviteMode] = useState<'office' | 'guest_room'>('office')
  const [startInGallery, setStartInGallery] = useState(true)
  const [guestRoom, setGuestRoom] = useState('cabin-1')
  const [guestInviteToken, setGuestInviteToken] = useState<string | null>(null)
  const [guestInviteLoading, setGuestInviteLoading] = useState(false)
  const [quickQuery, setQuickQuery] = useState('')
  const [chimeEnabled, setChimeEnabled] = useState(true)

  const canInviteExternalGuests =
    userRole === 'SUPER_ADMIN' || userRole === 'ADMIN' || userRole === 'MANAGER' || userRole === 'TEAM_LEAD'

  useEffect(() => {
    if (!isInviteOpen || inviteMode !== 'guest_room' || !canInviteExternalGuests) return
    let alive = true
    // eslint-disable-next-line react-hooks/set-state-in-effect -- show the loading state while the invite request is in flight
    setGuestInviteLoading(true)
    roomService
      .createGuestInvite(guestRoom)
      .then((res) => {
        if (alive) setGuestInviteToken(res.token)
      })
      .catch(() => {
        if (alive) setGuestInviteToken(null)
      })
      .finally(() => {
        if (alive) setGuestInviteLoading(false)
      })
    return () => {
      alive = false
    }
  }, [isInviteOpen, inviteMode, guestRoom, canInviteExternalGuests])

  const filteredContacts = contacts.filter((c) => {
    const q = inviteSearch.trim().toLowerCase()
    return !q || c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q)
  })

  const inviteUrl = `${window.location.origin}${basePath}${startInGallery ? '?gallery=true' : ''}`
  const guestUrl =
    canInviteExternalGuests && guestInviteToken
      ? `${window.location.origin}/guest/join?invite=${encodeURIComponent(guestInviteToken)}`
      : `${window.location.origin}${basePath}?room=${guestRoom}`

  const copyLink = (url: string, label: string) => {
    void navigator.clipboard?.writeText(url)
    onNotify(`${label} copied!`)
  }

  return (
    <>
      {isUserPrefOpen && (
        <ModalShell title="User Preferences" onClose={onCloseUserPref} footer={<DarkBtn onClick={onCloseUserPref}>Save Preferences</DarkBtn>}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <img src={getAvatarUrl({ name: userName, email: userEmail })} alt={userName} style={{ width: 48, height: 48, borderRadius: '50%', objectFit: 'cover' }} />
              <div>
                <div style={{ fontSize: 15, fontWeight: 700, color: '#0f172a' }}>{userName}</div>
                <div style={{ fontSize: 13, color: '#64748b' }}>{userEmail}</div>
                <span style={{ display: 'inline-block', marginTop: 4, fontSize: 11, fontWeight: 600, backgroundColor: '#eff6ff', color: '#2563eb', padding: '2px 8px', borderRadius: 4 }}>
                  Role: {userRole}
                </span>
              </div>
            </div>
            <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 14 }}>
              <label style={labelStyle}>Default Camera Device</label>
              <select defaultValue="default" style={selectStyle}>
                <option value="default">Integrated Webcam (720p HD)</option>
                <option value="virtual">Cosmos Animated Virtual Camera</option>
              </select>
            </div>
            <div>
              <label style={labelStyle}>Default Microphone Device</label>
              <select defaultValue="default" style={selectStyle}>
                <option value="default">Internal Microphone (Built-in Audio)</option>
              </select>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 13, color: '#334155', fontWeight: 600 }}>Audio chimes when colleagues join desk</span>
              <input type="checkbox" checked={chimeEnabled} onChange={(e) => setChimeEnabled(e.target.checked)} style={{ width: 18, height: 18, accentColor: '#2563eb' }} />
            </div>
          </div>
        </ModalShell>
      )}

      {isInviteOpen && (
        <ModalShell
          title={inviteMode === 'office' ? 'Invite People' : 'Invite guests to rooms'}
          width={460}
          onClose={() => {
            setInviteMode('office')
            onCloseInvite()
          }}
        >
          {inviteMode === 'office' ? (
            <div>
              <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
                <input
                  value={inviteSearch}
                  onChange={(e) => setInviteSearch(e.target.value)}
                  placeholder="Search teammate name or email"
                  style={{ flex: 1, height: 40, borderRadius: 8, border: '1px solid #cbd5e1', padding: '0 12px', fontSize: 14 }}
                />
                <DarkBtn
                  onClick={() => {
                    copyLink(inviteUrl, 'Office call link')
                  }}
                >
                  Copy Invite
                </DarkBtn>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 18, maxHeight: 170, overflowY: 'auto' }}>
                {filteredContacts.slice(0, 8).map((person) => (
                  <button
                    key={person.user_id}
                    type="button"
                    onClick={() => {
                      copyLink(inviteUrl, `Invite link for ${person.name}`)
                    }}
                    style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#334155', cursor: 'pointer', padding: '5px 8px', borderRadius: 6, border: 'none', background: 'transparent', textAlign: 'left' }}
                  >
                    <span style={{ color: '#64748b' }}>•</span>
                    <span style={{ fontWeight: 500 }}>{person.name}</span>
                    <span style={{ fontSize: 12, color: '#94a3b8' }}>({person.email})</span>
                  </button>
                ))}
              </div>
              <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: 16 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#0f172a', marginBottom: 8 }}>Invite link for call</div>
                <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
                  <input readOnly value={inviteUrl} style={{ flex: 1, height: 38, borderRadius: 8, fontSize: 13, color: '#334155', backgroundColor: '#f8fafc', border: '1px solid #cbd5e1', padding: '0 10px' }} />
                  <button type="button" onClick={() => copyLink(inviteUrl, 'Invite link')} style={{ height: 38, padding: '0 12px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer' }}>
                    <Copy size={15} />
                  </button>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#475569', marginBottom: 16 }}>
                  <input type="checkbox" checked={startInGallery} onChange={(e) => setStartInGallery(e.target.checked)} />
                  Start call in gallery view
                </label>
                <button type="button" onClick={() => setInviteMode('guest_room')} style={{ fontSize: 13, fontWeight: 500, color: '#2563eb', cursor: 'pointer', background: 'none', border: 'none', padding: 0 }}>
                  Invite guests to rooms
                </button>
              </div>
            </div>
          ) : (
            <div>
              <p style={{ fontSize: 13, color: '#64748b', marginBottom: 14 }}>Generate a direct link to bring teammates into a specific cabin or meeting room.</p>
              <label style={labelStyle}>Select Meeting Room</label>
              <select value={guestRoom} onChange={(e) => setGuestRoom(e.target.value)} style={{ ...selectStyle, marginBottom: 16 }}>
                <option value="cabin-1">Cabin 1 (Executive Cabin)</option>
                <option value="cabin-2">Cabin 2 (Meeting Cabin)</option>
                <option value="cabin-3">Cabin 3 (Private Cabin)</option>
                <option value="cabin-4">Cabin 4 (Private Cabin)</option>
                <option value="cabin-5">Cabin 5 (Private Cabin)</option>
                <option value="war-room">War Room (Strategy & Live Ops)</option>
                <option value="reception">Reception Area</option>
              </select>
              <div style={{ fontSize: 13, fontWeight: 700, color: '#0f172a', marginBottom: 8 }}>
                {canInviteExternalGuests ? 'External guest room invite link' : 'Room invite link'}
              </div>
              <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
                <input
                  readOnly
                  value={guestInviteLoading ? 'Generating guest invite link…' : guestUrl}
                  style={{ flex: 1, height: 38, borderRadius: 8, fontSize: 13, color: '#334155', backgroundColor: '#f8fafc', border: '1px solid #cbd5e1', padding: '0 10px' }}
                />
                <button
                  type="button"
                  disabled={guestInviteLoading}
                  onClick={() => copyLink(guestUrl, 'Guest room link')}
                  style={{ height: 38, padding: '0 12px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer' }}
                >
                  <Copy size={15} />
                </button>
              </div>
              {canInviteExternalGuests && (
                <div style={{ fontSize: 12, color: '#b45309', backgroundColor: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: '8px 10px', marginBottom: 14 }}>
                  🔒 Guests using this link start restricted to the selected room. Moving to other rooms requires approval from an Admin, Manager, or Team Lead.
                </div>
              )}
              <button type="button" onClick={() => setInviteMode('office')} style={{ fontSize: 13, fontWeight: 500, color: '#2563eb', cursor: 'pointer', background: 'none', border: 'none', padding: 0 }}>
                ← Back to Office Invitation
              </button>
            </div>
          )}
        </ModalShell>
      )}

      {isOfficeHoursOpen && (
        <ModalShell title="Office Working Hours" onClose={onCloseOfficeHours} footer={<DarkBtn onClick={onCloseOfficeHours}>Done</DarkBtn>}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
            <Clock size={24} color="#6366f1" />
            <div>
              <div style={{ fontSize: 14, fontWeight: 700, color: '#0f172a' }}>Standard Working Hours</div>
              <div style={{ fontSize: 13, color: '#64748b' }}>Monday – Friday · 9:00 AM – 6:00 PM (Organization Time)</div>
            </div>
          </div>
          <div style={{ backgroundColor: '#f1f5f9', padding: 12, borderRadius: 8, fontSize: 13, color: '#475569' }}>
            During office hours, teammates receive audio notifications when colleagues sit near them or start calls.
          </div>
        </ModalShell>
      )}

      {isSpaceSettingsOpen && (
        <ModalShell
          title="Space Settings"
          onClose={onCloseSpaceSettings}
          footer={
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" onClick={onCloseSpaceSettings} style={{ padding: '8px 16px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
                Close
              </button>
              <DarkBtn
                onClick={() => {
                  onCloseSpaceSettings()
                  onNavigateMembers()
                }}
              >
                Manage Members ↗
              </DarkBtn>
            </div>
          }
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <label style={labelStyle}>Space Name</label>
              <input readOnly value={orgName} style={selectStyle} />
            </div>
            <div>
              <label style={labelStyle}>Space URL Slug</label>
              <input readOnly value={`${basePath} (${orgSlug})`} style={selectStyle} />
            </div>
          </div>
        </ModalShell>
      )}

      {isAnalyticsOpen && (
        <ModalShell title="Space Analytics & Insights" onClose={onCloseAnalytics} footer={<DarkBtn onClick={onCloseAnalytics}>Close</DarkBtn>}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
            <div style={{ backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 14 }}>
              <div style={{ fontSize: 12, color: '#64748b' }}>Active Teammates in Office</div>
              <div style={{ fontSize: 24, fontWeight: 700, color: '#0f172a', marginTop: 4 }}>{activeOnlineCount}</div>
            </div>
            <div style={{ backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 14 }}>
              <div style={{ fontSize: 12, color: '#64748b' }}>Office Zones</div>
              <div style={{ fontSize: 24, fontWeight: 700, color: '#10b981', marginTop: 4 }}>{OFFICE_ZONES.length}</div>
            </div>
          </div>
          <div style={{ fontSize: 13, color: '#64748b', textAlign: 'center' }}>
            All office cabins, workstations, and proximity call zones are active.
          </div>
        </ModalShell>
      )}

      {isQuickSearchOpen && (
        <ModalShell title="Quick Jump (⌘K)" width={440} onClose={onCloseQuickSearch}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, border: '1px solid #cbd5e1', borderRadius: 8, padding: '0 10px', height: 40, marginBottom: 12 }}>
            <Search size={15} color="#94a3b8" />
            <input
              autoFocus
              value={quickQuery}
              onChange={(e) => setQuickQuery(e.target.value)}
              placeholder="Search cabins, desks, or teammates..."
              style={{ flex: 1, border: 'none', outline: 'none', fontSize: 13 }}
            />
          </div>
          <div style={{ maxHeight: 260, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
            {OFFICE_ZONES.filter((z) => z.name.toLowerCase().includes(quickQuery.trim().toLowerCase())).slice(0, 8).map((z) => (
              <button
                key={z.id}
                type="button"
                onClick={() => {
                  onSelectZone(z)
                  onCloseQuickSearch()
                }}
                style={{ textAlign: 'left', padding: '7px 10px', borderRadius: 6, border: 'none', background: '#f8fafc', cursor: 'pointer', fontSize: 13, color: '#0f172a', fontWeight: 500 }}
              >
                {z.type === 'cabin' ? '🚪' : z.type === 'reception' ? '🛎️' : '💻'} Walk to {z.name}
              </button>
            ))}
            {contacts.filter((c) => c.name.toLowerCase().includes(quickQuery.trim().toLowerCase())).slice(0, 6).map((c) => (
              <button
                key={c.user_id}
                type="button"
                onClick={() => {
                  onSelectContact(c)
                  onCloseQuickSearch()
                }}
                style={{ textAlign: 'left', padding: '7px 10px', borderRadius: 6, border: 'none', background: '#eff6ff', cursor: 'pointer', fontSize: 13, color: '#1d4ed8', fontWeight: 500 }}
              >
                💬 Message {c.name}
              </button>
            ))}
          </div>
        </ModalShell>
      )}
    </>
  )
}

function ModalShell({
  title,
  width = 440,
  onClose,
  footer,
  children,
}: {
  title: string
  width?: number
  onClose: () => void
  footer?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(15, 23, 42, 0.55)', zIndex: 1060, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width, maxWidth: '100%', backgroundColor: '#ffffff', borderRadius: 14, overflow: 'hidden', boxShadow: '0 24px 60px rgba(0,0,0,0.28)' }}>
        <div style={{ padding: '16px 20px', borderBottom: '1px solid #f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#0f172a' }}>{title}</h3>
          <button type="button" onClick={onClose} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#64748b' }}>
            <X size={16} />
          </button>
        </div>
        <div style={{ padding: '18px 20px' }}>{children}</div>
        {footer && <div style={{ padding: '12px 20px', borderTop: '1px solid #f1f5f9', display: 'flex', justifyContent: 'flex-end', backgroundColor: '#f8fafc' }}>{footer}</div>}
      </div>
    </div>
  )
}

function DarkBtn({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{ backgroundColor: '#0f172a', color: '#ffffff', fontWeight: 600, borderRadius: 8, height: 38, padding: '0 18px', border: 'none', fontSize: 13, cursor: 'pointer' }}
    >
      {children}
    </button>
  )
}

const labelStyle: React.CSSProperties = { display: 'block', fontSize: 13, fontWeight: 600, color: '#334155', marginBottom: 6 }
const selectStyle: React.CSSProperties = { width: '100%', height: 38, borderRadius: 8, border: '1px solid #cbd5e1', padding: '0 10px', fontSize: 13, color: '#0f172a', backgroundColor: '#ffffff' }
