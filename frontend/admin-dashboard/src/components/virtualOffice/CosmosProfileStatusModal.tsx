import { useState } from 'react'
import { Check, Edit3, RefreshCw, Settings, X } from 'lucide-react'
import { AVATAR_PRESETS, getAvatarUrl, type VoProfilePrefs } from './avatarUtils'

export interface CosmosProfileStatusModalProps {
  userName: string
  userEmail: string
  profile: VoProfilePrefs
  onUpdateProfile: (patch: Partial<VoProfilePrefs>) => Promise<void> | void
  onChangeStatusMode: (mode: 'Available' | 'Listening' | 'Away') => Promise<void> | void
  isPopoverOpen: boolean
  onClosePopover: () => void
  onOpenEditProfile: () => void
  isEditProfileOpen: boolean
  onCloseEditProfile: () => void
  isCustomStatusOpen: boolean
  onOpenCustomStatus: () => void
  onCloseCustomStatus: () => void
  onOpenPreferences: () => void
}

export function CosmosProfileStatusModal({
  userName,
  userEmail,
  profile,
  onUpdateProfile,
  onChangeStatusMode,
  isPopoverOpen,
  onClosePopover,
  onOpenEditProfile,
  isEditProfileOpen,
  onCloseEditProfile,
  isCustomStatusOpen,
  onOpenCustomStatus,
  onCloseCustomStatus,
  onOpenPreferences,
}: CosmosProfileStatusModalProps) {
  const activeStatusMode: 'Available' | 'Listening' | 'Away' = profile.status_mode ?? 'Available'

  // Form states initialized cleanly from profile on mount/keyed open
  const [customStatusText, setCustomStatusText] = useState(profile.custom_status ?? '')
  const [autoClearTime, setAutoClearTime] = useState('0h 00m')

  const [editName, setEditName] = useState(profile.name || userName)
  const [editCountry, setEditCountry] = useState(profile.country || 'India')
  const [editCity, setEditCity] = useState(profile.city || 'Chennai')
  const [editTimeZone, setEditTimeZone] = useState(profile.time_zone || '(GMT+5:30) Chennai, Kolkata, Mumbai, New Delhi')
  const [editLanguage, setEditLanguage] = useState(profile.language || 'English')
  const [editCommunity, setEditCommunity] = useState(profile.community_groups || '')
  const [editAbout, setEditAbout] = useState(profile.about || '')
  const [editInterests, setEditInterests] = useState(profile.interests || '')
  const initialIdx = Math.max(0, AVATAR_PRESETS.findIndex((p) => p.seed === profile.avatar_seed))
  const [selectedAvatarIndex, setSelectedAvatarIndex] = useState(initialIdx)
  const [saving, setSaving] = useState(false)

  const handleSelectStatus = async (mode: 'Available' | 'Listening' | 'Away') => {
    await onChangeStatusMode(mode)
    onClosePopover()
    if (mode === 'Away') {
      onOpenCustomStatus()
    }
  }

  const handleSaveCustomStatus = async () => {
    await onUpdateProfile({ custom_status: customStatusText.trim(), status_mode: activeStatusMode })
    onCloseCustomStatus()
  }

  const handleClearStatus = async () => {
    setCustomStatusText('')
    await onChangeStatusMode('Available')
    await onUpdateProfile({ custom_status: '', status_mode: 'Available' })
    onCloseCustomStatus()
  }

  const handleSaveProfile = async () => {
    if (!editName.trim()) return
    setSaving(true)
    const preset = AVATAR_PRESETS[selectedAvatarIndex] ?? AVATAR_PRESETS[0]
    try {
      await onUpdateProfile({
        name: editName.trim(),
        country: editCountry,
        city: editCity,
        time_zone: editTimeZone,
        language: editLanguage,
        community_groups: editCommunity,
        about: editAbout,
        interests: editInterests,
        avatar_seed: preset.seed,
        avatar_url: preset.url,
      })
      onCloseEditProfile()
    } finally {
      setSaving(false)
    }
  }

  const activePreset = AVATAR_PRESETS[selectedAvatarIndex] ?? AVATAR_PRESETS[0]
  const currentAvatarUrl = getAvatarUrl({ name: editName || userName, email: userEmail, avatar_seed: activePreset.seed })

  return (
    <>
      {isPopoverOpen && (
        <>
          <div onClick={onClosePopover} style={{ position: 'fixed', inset: 0, zIndex: 998 }} />
          <div
            style={{
              position: 'absolute',
              bottom: 72,
              left: 16,
              width: 270,
              backgroundColor: '#ffffff',
              borderRadius: 16,
              boxShadow: '0 16px 40px rgba(0, 0, 0, 0.18)',
              border: '1px solid #e2e8f0',
              padding: 12,
              zIndex: 999,
            }}
          >
            <div style={{ backgroundColor: '#f1f5f9', borderRadius: 12, padding: '10px 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div style={{ position: 'relative', width: 40, height: 40 }}>
                  <img
                    src={getAvatarUrl({ name: profile.name || userName, email: userEmail, avatar_seed: profile.avatar_seed, avatar_url: profile.avatar_url })}
                    alt={userName}
                    style={{ width: 40, height: 40, borderRadius: '50%', backgroundColor: '#e2e8f0', objectFit: 'cover' }}
                  />
                  <div
                    style={{
                      position: 'absolute',
                      bottom: 0,
                      right: 0,
                      width: 11,
                      height: 11,
                      borderRadius: '50%',
                      backgroundColor: activeStatusMode === 'Available' ? '#22c55e' : activeStatusMode === 'Away' ? '#ef4444' : '#f59e0b',
                      border: '2px solid #ffffff',
                    }}
                  />
                </div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14, color: '#0f172a', lineHeight: 1.2 }}>{profile.name || userName}</div>
                  <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>{profile.custom_status || activeStatusMode}</div>
                </div>
              </div>
              <button
                type="button"
                title="Edit Profile"
                onClick={() => {
                  onClosePopover()
                  onOpenEditProfile()
                }}
                style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: 6, borderRadius: 8, color: '#64748b', display: 'flex' }}
              >
                <Edit3 size={15} />
              </button>
            </div>

            <div style={{ marginTop: 14, padding: '0 4px' }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#64748b', marginBottom: 10 }}>Status</div>
              <div style={{ display: 'flex', justifyContent: 'space-around', alignItems: 'center', marginBottom: 14 }}>
                {([
                  { mode: 'Available', emoji: '✋', color: '#22c55e', ring: 'rgba(34, 197, 94, 0.25)' },
                  { mode: 'Listening', emoji: '👂', color: '#f59e0b', ring: 'rgba(245, 158, 11, 0.25)' },
                  { mode: 'Away', emoji: '🏃', color: '#ef4444', ring: 'rgba(239, 68, 68, 0.25)' },
                ] as const).map((item) => {
                  const selected = activeStatusMode === item.mode
                  return (
                    <button
                      key={item.mode}
                      type="button"
                      onClick={() => void handleSelectStatus(item.mode)}
                      style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', cursor: 'pointer', gap: 6, background: 'none', border: 'none' }}
                    >
                      <div
                        style={{
                          width: 48,
                          height: 48,
                          borderRadius: '50%',
                          backgroundColor: selected ? item.color : '#f1f5f9',
                          color: selected ? '#ffffff' : '#64748b',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: 20,
                          boxShadow: selected ? `0 0 0 3px ${item.ring}` : 'none',
                        }}
                      >
                        {item.emoji}
                      </div>
                      <span style={{ fontSize: 11, fontWeight: 500, color: '#475569' }}>{item.mode}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            <div style={{ height: 1, backgroundColor: '#f1f5f9', margin: '8px 0' }} />

            <button
              type="button"
              onClick={() => {
                onClosePopover()
                onOpenCustomStatus()
              }}
              style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 8, cursor: 'pointer', color: '#334155', fontSize: 13, fontWeight: 500, border: 'none', background: 'transparent' }}
            >
              <Edit3 size={15} color="#64748b" />
              <span>Set Custom Status</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClosePopover()
                onOpenPreferences()
              }}
              style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 8, cursor: 'pointer', color: '#334155', fontSize: 13, fontWeight: 500, border: 'none', background: 'transparent' }}
            >
              <Settings size={15} color="#64748b" />
              <span>User Preferences</span>
            </button>
          </div>
        </>
      )}

      {isEditProfileOpen && (
        <div
          onClick={onCloseEditProfile}
          style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(15, 23, 42, 0.55)', zIndex: 1050, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ width: 720, maxWidth: '100%', backgroundColor: '#ffffff', borderRadius: 16, overflow: 'hidden', boxShadow: '0 24px 60px rgba(0,0,0,0.28)' }}
          >
            <div style={{ padding: '18px 24px', borderBottom: '1px solid #f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: '#0f172a' }}>Profile</h2>
              <button type="button" onClick={onCloseEditProfile} style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: 6, borderRadius: 8, color: '#64748b' }}>
                <X size={18} />
              </button>
            </div>

            <div style={{ display: 'flex', gap: 32, padding: '24px 28px', maxHeight: '72vh', overflowY: 'auto', flexWrap: 'wrap' }}>
              <div style={{ width: 180, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                <div style={{ width: 170, height: 170, borderRadius: 16, backgroundColor: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid #cbd5e1' }}>
                  <img src={currentAvatarUrl} alt="3D Character Avatar" style={{ width: 140, height: 140, borderRadius: '50%', objectFit: 'cover' }} />
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedAvatarIndex((i) => (i + 1) % AVATAR_PRESETS.length)}
                  style={{ marginTop: 14, width: '100%', padding: '8px 14px', borderRadius: 8, border: '1px solid #cbd5e1', backgroundColor: '#ffffff', color: '#0f172a', fontWeight: 600, fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
                >
                  <RefreshCw size={14} /> Change Avatar
                </button>
                <div style={{ fontSize: 11, color: '#64748b', fontWeight: 600, textAlign: 'center', marginTop: 8 }}>{activePreset.name}</div>
                <div style={{ marginTop: 14 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#334155', marginBottom: 8, textAlign: 'center' }}>Choose Your 3D Avatar</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6, justifyItems: 'center' }}>
                    {AVATAR_PRESETS.map((preset, idx) => {
                      const isSelected = selectedAvatarIndex === idx
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => setSelectedAvatarIndex(idx)}
                          title={preset.name}
                          style={{
                            width: 32,
                            height: 32,
                            borderRadius: '50%',
                            cursor: 'pointer',
                            padding: 1,
                            border: isSelected ? '2.5px solid #2563eb' : '1.5px solid #e2e8f0',
                            backgroundColor: isSelected ? '#eff6ff' : '#ffffff',
                          }}
                        >
                          <img src={preset.url} alt={preset.name} style={{ width: '100%', height: '100%', borderRadius: '50%', objectFit: 'cover' }} />
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>

              <div style={{ flex: 1, minWidth: 260, display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div>
                  <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#334155', marginBottom: 6 }}>Name</label>
                  <input value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="Enter your name" style={fieldInputStyle} />
                </div>
                <div style={{ display: 'flex', gap: 12 }}>
                  <div style={{ flex: 1 }}>
                    <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#334155', marginBottom: 6 }}>Country</label>
                    <select value={editCountry} onChange={(e) => setEditCountry(e.target.value)} style={fieldInputStyle}>
                      {['India', 'United States', 'United Kingdom', 'Canada', 'Germany', 'Australia', 'Singapore'].map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                  <div style={{ flex: 1 }}>
                    <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#334155', marginBottom: 6 }}>City</label>
                    <input value={editCity} onChange={(e) => setEditCity(e.target.value)} placeholder="Choose city" style={fieldInputStyle} />
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 12 }}>
                  <div style={{ flex: 1 }}>
                    <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#334155', marginBottom: 6 }}>Time Zone</label>
                    <select value={editTimeZone} onChange={(e) => setEditTimeZone(e.target.value)} style={fieldInputStyle}>
                      <option value="(GMT+5:30) Chennai, Kolkata, Mumbai, New Delhi">(GMT+5:30) Chennai, Kolkata…</option>
                      <option value="(GMT-8:00) Pacific Time (US & Canada)">(GMT-8:00) Pacific Time</option>
                      <option value="(GMT-5:00) Eastern Time (US & Canada)">(GMT-5:00) Eastern Time</option>
                      <option value="(GMT+0:00) UTC / London">(GMT+0:00) UTC</option>
                      <option value="(GMT+8:00) Singapore / Perth">(GMT+8:00) Singapore</option>
                    </select>
                  </div>
                  <div style={{ flex: 1 }}>
                    <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#334155', marginBottom: 6 }}>Language</label>
                    <select value={editLanguage} onChange={(e) => setEditLanguage(e.target.value)} style={fieldInputStyle}>
                      {['English', 'Tamil', 'Hindi', 'Spanish', 'French'].map((l) => (
                        <option key={l} value={l}>{l}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#334155', marginBottom: 6 }}>Community groups</label>
                  <input value={editCommunity} onChange={(e) => setEditCommunity(e.target.value)} placeholder="Type local community groups..." style={fieldInputStyle} />
                </div>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                    <label style={{ fontSize: 13, fontWeight: 600, color: '#334155' }}>About</label>
                    <span style={{ fontSize: 12, color: '#94a3b8' }}>{editAbout.length} / 240</span>
                  </div>
                  <textarea value={editAbout} maxLength={240} onChange={(e) => setEditAbout(e.target.value)} rows={3} placeholder="Tell about yourself" style={{ ...fieldInputStyle, height: 'auto', padding: '8px 12px' }} />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#334155', marginBottom: 6 }}>Interests</label>
                  <input value={editInterests} onChange={(e) => setEditInterests(e.target.value)} placeholder="Type interests like Books, Music..." style={fieldInputStyle} />
                </div>
              </div>
            </div>

            <div style={{ padding: '16px 28px', borderTop: '1px solid #f1f5f9', display: 'flex', justifyContent: 'flex-end', gap: 12, backgroundColor: '#f8fafc' }}>
              <button type="button" onClick={onCloseEditProfile} style={{ padding: '8px 18px', borderRadius: 8, border: '1px solid #cbd5e1', backgroundColor: '#ffffff', color: '#475569', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleSaveProfile()}
                disabled={saving || !editName.trim()}
                style={{ padding: '8px 22px', borderRadius: 8, border: 'none', backgroundColor: '#0f172a', color: '#ffffff', fontWeight: 600, fontSize: 13, cursor: saving ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', gap: 8 }}
              >
                <Check size={14} /> Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      {isCustomStatusOpen && (
        <div
          onClick={onCloseCustomStatus}
          style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(15, 23, 42, 0.55)', zIndex: 1050, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ width: 420, maxWidth: '100%', backgroundColor: '#ffffff', borderRadius: 16, padding: '24px 28px', boxShadow: '0 24px 60px rgba(0,0,0,0.28)' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ width: 9, height: 9, borderRadius: '50%', backgroundColor: activeStatusMode === 'Available' ? '#22c55e' : '#ef4444', display: 'inline-block' }} />
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#0f172a' }}>You&apos;re {activeStatusMode}</h3>
              </div>
              <button type="button" onClick={onCloseCustomStatus} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#94a3b8', padding: 4 }}>
                <X size={16} />
              </button>
            </div>

            <p style={{ fontSize: 13, color: '#64748b', margin: '0 0 16px 0', lineHeight: 1.4 }}>
              {activeStatusMode === 'Away' ? "Your camera and mic are off, and you won't hear others." : 'Teammates can see your current availability across the office.'}
            </p>

            <button
              type="button"
              onClick={() => void handleSelectStatus('Available')}
              style={{ width: '100%', padding: '11px 16px', borderRadius: 8, border: 'none', backgroundColor: '#1c223c', color: '#ffffff', fontWeight: 600, fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 20 }}
            >
              <span style={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: '#22c55e' }} />
              Switch to Available
            </button>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#0f172a', marginBottom: 6 }}>What are you up to?</label>
                <div style={{ display: 'flex', alignItems: 'center', border: '1px solid #cbd5e1', borderRadius: 8, padding: '0 10px', height: 40 }}>
                  <span style={{ marginRight: 8 }}>💬</span>
                  <input
                    value={customStatusText}
                    onChange={(e) => setCustomStatusText(e.target.value)}
                    placeholder="e.g. In a meeting, Lunch break"
                    style={{ flex: 1, border: 'none', outline: 'none', fontSize: 13, color: '#0f172a' }}
                  />
                  {customStatusText && (
                    <button type="button" onClick={() => setCustomStatusText('')} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#94a3b8' }}>
                      <X size={13} />
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#0f172a', marginBottom: 6 }}>Auto-clear after</label>
                <select value={autoClearTime} onChange={(e) => setAutoClearTime(e.target.value)} style={fieldInputStyle}>
                  <option value="0h 00m">0h 00m</option>
                  <option value="30m">30 minutes</option>
                  <option value="1h">1 hour</option>
                  <option value="4h">4 hours</option>
                  <option value="Today">Today</option>
                  <option value="Don't clear">Don&apos;t clear</option>
                </select>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 16, marginTop: 12 }}>
                <button
                  type="button"
                  onClick={() => void handleSaveCustomStatus()}
                  style={{ padding: '9px 24px', borderRadius: 8, border: '1.5px solid #cbd5e1', backgroundColor: '#ffffff', color: '#0f172a', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}
                >
                  Update status
                </button>
                <button
                  type="button"
                  onClick={() => void handleClearStatus()}
                  style={{ padding: '9px 18px', borderRadius: 8, border: 'none', backgroundColor: 'transparent', color: '#0f172a', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}
                >
                  Clear status
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

const fieldInputStyle: React.CSSProperties = {
  width: '100%',
  height: 40,
  borderRadius: 8,
  border: '1px solid #cbd5e1',
  padding: '0 12px',
  fontSize: 13,
  color: '#0f172a',
  backgroundColor: '#ffffff',
}
