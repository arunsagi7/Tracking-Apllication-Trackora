import { useEffect, useState } from 'react'
import { CalendarClock, Clock, Copy, Lock, MessageSquare, Search, Users, Video, X } from 'lucide-react'
import type { AppNotification } from '@/services/notificationService'
import { roomService } from '@/services/roomService'
import type { Contact, Presence, Room, RoomLockState } from '@/types/room'
import { getAvatarUrl } from './avatarUtils'
import { OFFICE_ZONES, type OfficeZone } from './officeZonesData'

const INTERNAL_FLOOR_DESCRIPTIONS = new Set(['Virtual office space', 'Virtual office shared space'])
const CHANNELS = ['# announcements', '# general', '# introductions']

export function CosmosModals({
  userName,
  userEmail,
  userRole,
  orgName,
  orgSlug,
  basePath,
  contacts,
  presences = [],
  rooms = [],
  roomLocks = {},
  notifications = [],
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
  isActivitiesOpen = false,
  onCloseActivities,
  isMeetingChatsOpen = false,
  onCloseMeetingChats,
  isCalendarOpen = false,
  onCloseCalendar,
  isQuickSearchOpen,
  onCloseQuickSearch,
  onSelectZone,
  onSelectContact,
  onSelectRoomChat,
  onOpenDirectChat,
  onJoinRoom,
  onNavigateRooms,
  onMarkNotificationRead,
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
  presences?: Presence[]
  rooms?: Room[]
  roomLocks?: Record<string, RoomLockState>
  notifications?: AppNotification[]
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
  isActivitiesOpen?: boolean
  onCloseActivities?: () => void
  isMeetingChatsOpen?: boolean
  onCloseMeetingChats?: () => void
  isCalendarOpen?: boolean
  onCloseCalendar?: () => void
  isQuickSearchOpen: boolean
  onCloseQuickSearch: () => void
  onSelectZone: (zone: OfficeZone) => void
  onSelectContact: (contact: Contact) => void
  onSelectRoomChat?: (roomName: string) => void
  onOpenDirectChat?: () => void
  onJoinRoom?: (roomId: string) => void
  onNavigateRooms?: () => void
  onMarkNotificationRead?: (id: string) => void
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
  const [chatSearch, setChatSearch] = useState('')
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
              <div style={{ fontSize: 13, color: '#64748b' }}>Monday – Friday · 9:30 AM – 6:30 PM (Organization Time)</div>
            </div>
          </div>
          <div style={{ backgroundColor: '#f1f5f9', padding: 12, borderRadius: 8, fontSize: 13, color: '#475569' }}>
            During office hours (9:30 AM – 6:30 PM), teammates receive audio notifications when colleagues sit near them or start calls.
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

      {isActivitiesOpen && onCloseActivities && (
        <ModalShell title="Office Activity" width={480} onClose={onCloseActivities} footer={<DarkBtn onClick={onCloseActivities}>Close</DarkBtn>}>
          {(() => {
            const activeColleagues = presences.filter((p) => p.status !== 'OFFLINE')
            const lockedRooms = Object.values(roomLocks).filter((l) => l.is_locked)
            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxHeight: 420, overflowY: 'auto' }}>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: 8 }}>
                    Live Now ({activeColleagues.length} {activeColleagues.length === 1 ? 'colleague' : 'colleagues'})
                  </div>
                  {activeColleagues.length === 0 ? (
                    <div style={{ fontSize: 12, color: '#94a3b8', backgroundColor: '#f8fafc', borderRadius: 8, padding: '10px 12px' }}>
                      No other teammates are currently active on the floor.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {activeColleagues.map((p) => {
                        const targetZone = p.current_desk ? OFFICE_ZONES.find((z) => z.name === p.current_desk) : undefined
                        return (
                          <div
                            key={p.user_id}
                            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 10px' }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                              <span style={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: p.status === 'BUSY' ? '#f59e0b' : '#22c55e', flexShrink: 0 }} />
                              <span style={{ fontSize: 13, fontWeight: 600, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.user_name}</span>
                              <span style={{ fontSize: 12, color: '#64748b' }}>in {p.current_desk || 'Office Floor'}</span>
                            </div>
                            {targetZone && (
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectZone(targetZone)
                                  onCloseActivities()
                                }}
                                style={{ border: '1px solid #cbd5e1', borderRadius: 6, backgroundColor: '#ffffff', color: '#2563eb', fontSize: 11, fontWeight: 600, padding: '3px 8px', cursor: 'pointer' }}
                              >
                                Go
                              </button>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>

                {lockedRooms.length > 0 && (
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: 8 }}>
                      Locked Cabins ({lockedRooms.length})
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {lockedRooms.map((l) => (
                        <div
                          key={l.room_name}
                          style={{ display: 'flex', alignItems: 'center', gap: 8, backgroundColor: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: '8px 10px', fontSize: 12, color: '#92400e' }}
                        >
                          <Lock size={13} />
                          <span><strong>{l.room_name}</strong> is locked by {l.locked_by_name || 'Owner'}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: 8 }}>
                    Recent Alerts & Updates
                  </div>
                  {notifications.length === 0 ? (
                    <div style={{ fontSize: 12, color: '#94a3b8', backgroundColor: '#f8fafc', borderRadius: 8, padding: '10px 12px' }}>
                      No recent knocks, invites, or visit alerts.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {notifications.slice(0, 8).map((n) => (
                        <div
                          key={n.id}
                          onClick={() => onMarkNotificationRead?.(n.id)}
                          style={{
                            backgroundColor: n.is_read ? '#f8fafc' : '#eff6ff',
                            border: n.is_read ? '1px solid #e2e8f0' : '1px solid #bfdbfe',
                            borderRadius: 8,
                            padding: '8px 10px',
                            cursor: 'pointer',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                            <span style={{ fontSize: 12, fontWeight: 700, color: '#0f172a' }}>{n.title}</span>
                            <span style={{ fontSize: 11, color: '#64748b' }}>{new Date(n.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                          </div>
                          <div style={{ fontSize: 12, color: '#475569', marginTop: 2 }}>{n.message}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )
          })()}
        </ModalShell>
      )}

      {isMeetingChatsOpen && onCloseMeetingChats && (
        <ModalShell
          title="Meeting & Room Chats"
          width={460}
          onClose={onCloseMeetingChats}
          footer={
            onOpenDirectChat ? (
              <button
                type="button"
                onClick={() => {
                  onCloseMeetingChats()
                  onOpenDirectChat()
                }}
                style={{ padding: '7px 14px', borderRadius: 8, border: '1px solid #cbd5e1', backgroundColor: '#ffffff', color: '#0f172a', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
              >
                Open 1:1 Direct Messages
              </button>
            ) : undefined
          }
        >
          {(() => {
            const q = chatSearch.trim().toLowerCase()
            const meetingRooms = rooms.filter((r) => !INTERNAL_FLOOR_DESCRIPTIONS.has((r.description || '').trim()))
            const filterMatch = (label: string) => !q || label.toLowerCase().includes(q)
            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, border: '1px solid #cbd5e1', borderRadius: 8, padding: '0 10px', height: 38 }}>
                  <Search size={14} color="#94a3b8" />
                  <input
                    autoFocus
                    value={chatSearch}
                    onChange={(e) => setChatSearch(e.target.value)}
                    placeholder="Search channels or meeting rooms..."
                    style={{ flex: 1, border: 'none', outline: 'none', fontSize: 13 }}
                  />
                </div>
                <div style={{ maxHeight: 310, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: 6 }}>Channels</div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {CHANNELS.filter(filterMatch).map((ch) => (
                        <button
                          key={ch}
                          type="button"
                          onClick={() => {
                            onSelectRoomChat?.(ch)
                            onCloseMeetingChats()
                          }}
                          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 10px', borderRadius: 8, border: '1px solid #e2e8f0', backgroundColor: '#f8fafc', cursor: 'pointer', fontSize: 13, fontWeight: 600, color: '#0f172a', textAlign: 'left' }}
                        >
                          <span>{ch}</span>
                          <MessageSquare size={14} color="#2563eb" />
                        </button>
                      ))}
                    </div>
                  </div>

                  {meetingRooms.filter((r) => filterMatch(r.name)).length > 0 && (
                    <div>
                      <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: 6 }}>Team Meeting Rooms</div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        {meetingRooms.filter((r) => filterMatch(r.name)).map((r) => (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => {
                              onSelectRoomChat?.(r.name)
                              onCloseMeetingChats()
                            }}
                            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 10px', borderRadius: 8, border: '1px solid #e2e8f0', backgroundColor: '#eff6ff', cursor: 'pointer', fontSize: 13, fontWeight: 600, color: '#1d4ed8', textAlign: 'left' }}
                          >
                            <span>📹 {r.name}</span>
                            <MessageSquare size={14} color="#1d4ed8" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )
          })()}
        </ModalShell>
      )}

      {isCalendarOpen && onCloseCalendar && (
        <ModalShell
          title="Today's Schedule"
          width={490}
          onClose={onCloseCalendar}
          footer={
            <div style={{ display: 'flex', gap: 8 }}>
              {onNavigateRooms && (
                <button
                  type="button"
                  onClick={() => {
                    onCloseCalendar()
                    onNavigateRooms()
                  }}
                  style={{ padding: '7px 14px', borderRadius: 8, border: '1px solid #cbd5e1', backgroundColor: '#ffffff', color: '#0f172a', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                >
                  Open Rooms Directory ↗
                </button>
              )}
              <DarkBtn onClick={onCloseCalendar}>Close</DarkBtn>
            </div>
          }
        >
          {(() => {
            const todayKey = new Date().toDateString()
            const scheduledRooms = rooms
              .filter((r) => Boolean(r.scheduled_at) && !INTERNAL_FLOOR_DESCRIPTIONS.has((r.description || '').trim()))
              .sort((a, b) => new Date(a.scheduled_at!).getTime() - new Date(b.scheduled_at!).getTime())
            const todaysMeetings = scheduledRooms.filter((r) => new Date(r.scheduled_at!).toDateString() === todayKey)
            const upcomingMeetings = scheduledRooms.filter((r) => new Date(r.scheduled_at!).toDateString() !== todayKey)

            const renderMeetingCard = (r: Room) => (
              <div
                key={r.id}
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 12px', borderRadius: 10, border: '1px solid #e2e8f0', backgroundColor: '#f8fafc' }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Users size={14} color="#2563eb" />
                    <span style={{ fontSize: 13, fontWeight: 700, color: '#0f172a' }}>{r.name}</span>
                    {r.is_restricted && (
                      <span style={{ fontSize: 10, fontWeight: 700, backgroundColor: '#fef3c7', color: '#92400e', padding: '1px 6px', borderRadius: 5 }}>
                        Invite-only
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4, fontSize: 11, color: '#475569' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: '#2563eb', fontWeight: 600 }}>
                      <CalendarClock size={12} /> {new Date(r.scheduled_at!).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}
                    </span>
                    {r.created_by_name && <span>· Host: {r.created_by_name}</span>}
                  </div>
                </div>
                {onJoinRoom && (
                  <button
                    type="button"
                    onClick={() => {
                      onCloseCalendar()
                      onJoinRoom(r.id)
                    }}
                    style={{ border: 'none', borderRadius: 8, backgroundColor: '#2563eb', color: '#ffffff', fontSize: 12, fontWeight: 600, padding: '6px 12px', cursor: 'pointer', flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 5 }}
                  >
                    <Video size={13} /> {r.can_join_directly === false ? 'Ask to Join' : 'Join Room'}
                  </button>
                )}
              </div>
            )

            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14, maxHeight: 400, overflowY: 'auto' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 8, padding: '8px 12px', fontSize: 12, color: '#1e40af' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <Clock size={14} /> Office Hours: Mon–Fri · 9:30 AM – 6:30 PM
                  </span>
                </div>

                <div>
                  <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: 8 }}>
                    Scheduled Today ({todaysMeetings.length})
                  </div>
                  {todaysMeetings.length === 0 ? (
                    <div style={{ fontSize: 12, color: '#64748b', backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '12px 14px', textAlign: 'center' }}>
                      No meetings scheduled for today.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {todaysMeetings.map(renderMeetingCard)}
                    </div>
                  )}
                </div>

                {upcomingMeetings.length > 0 && (
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: 8 }}>
                      Upcoming Scheduled ({upcomingMeetings.length})
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {upcomingMeetings.map(renderMeetingCard)}
                    </div>
                  </div>
                )}
              </div>
            )
          })()}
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
      <div role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()} style={{ width, maxWidth: '100%', backgroundColor: '#ffffff', borderRadius: 14, overflow: 'hidden', boxShadow: '0 24px 60px rgba(0,0,0,0.28)' }}>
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
