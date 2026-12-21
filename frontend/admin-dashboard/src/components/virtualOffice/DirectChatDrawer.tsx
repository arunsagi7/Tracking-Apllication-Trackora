import { useEffect, useRef, useState } from 'react'
import { Check, MessageSquare, RefreshCw, Send, X } from 'lucide-react'
import { roomService } from '@/services/roomService'
import { useAuthStore } from '@/stores/authStore'
import type { ChatMessage, Contact, PresenceStatus } from '@/types/room'
import { getAvatarUrl } from './avatarUtils'
import { splitTextWithLinks } from './chatFormat'

export function DirectChatDrawer({
  open,
  onClose,
  selectedContact,
  presenceStatus = {},
}: {
  open: boolean
  onClose: () => void
  selectedContact?: Contact | null
  presenceStatus?: Record<string, PresenceStatus>
}) {
  const me = useAuthStore((s) => s.user)
  const [contacts, setContacts] = useState<Contact[] | null>(null)
  const [manualPick, setManualPick] = useState<{ baseId?: string; contact: Contact } | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [inputText, setInputText] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const endRef = useRef<HTMLDivElement>(null)

  const contactList = [...(contacts ?? [])].sort((a, b) => {
    const ta = a.last_message_at ? Date.parse(a.last_message_at) : 0
    const tb = b.last_message_at ? Date.parse(b.last_message_at) : 0
    if (tb !== ta) return tb - ta
    return (a.name || a.email).localeCompare(b.name || b.email)
  })
  const fetchingContacts = open && contacts === null
  const activeContact =
    (manualPick && manualPick.baseId === selectedContact?.user_id ? manualPick.contact : null) ??
    selectedContact ??
    contactList[0] ??
    null

  useEffect(() => {
    if (!open) return
    let alive = true
    const loadContacts = () => {
      roomService
        .contacts()
        .then((list) => {
          if (alive) setContacts(list.filter((c) => c.user_id !== me?.id))
        })
        .catch(() => {
          if (alive) setContacts((prev) => prev ?? [])
        })
    }
    loadContacts()
    const iv = window.setInterval(loadContacts, 3000)
    return () => {
      alive = false
      window.clearInterval(iv)
    }
  }, [open, me?.id])

  const activeUserId = activeContact?.user_id
  useEffect(() => {
    if (!open || !activeUserId) return
    let alive = true
    const load = () => {
      roomService
        .directMessages(activeUserId)
        .then((rows) => {
          if (!alive) return
          setMessages(rows)
          setContacts((prev) =>
            prev ? prev.map((c) => (c.user_id === activeUserId ? { ...c, unread_count: 0 } : c)) : prev,
          )
        })
        .catch(() => {})
    }
    load()
    const iv = window.setInterval(load, 3000)
    return () => {
      alive = false
      window.clearInterval(iv)
    }
  }, [open, activeUserId])

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ behavior: 'smooth' })
  }, [messages])

  const handleSend = async () => {
    const text = inputText.trim()
    if (!text || !activeUserId || sending) return
    setSendError(null)
    setInputText('')
    setSending(true)
    try {
      const msg = await roomService.sendDirect(activeUserId, text)
      setMessages((prev) => [...prev, msg])
      setContacts((prev) =>
        prev
          ? prev.map((c) => (c.user_id === activeUserId ? { ...c, last_message_at: msg.created_at } : c))
          : prev,
      )
    } catch {
      setInputText(text)
      setSendError('Could not send message. Please try again.')
    } finally {
      setSending(false)
    }
  }

  if (!open) return null

  const activeStatus = activeContact ? presenceStatus[activeContact.user_id] ?? 'ONLINE' : 'ONLINE'

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 1040, display: 'flex', justifyContent: 'flex-end', backgroundColor: 'rgba(15, 23, 42, 0.35)' }} onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ width: 460, maxWidth: '100vw', height: '100%', backgroundColor: '#ffffff', display: 'flex', flexDirection: 'column', boxShadow: '-12px 0 36px rgba(0, 0, 0, 0.18)' }}
      >
        <div style={{ padding: '14px 18px', borderBottom: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15, color: '#0f172a' }}>
            <MessageSquare size={18} color="#1677ff" />
            <span>Office Messages</span>
          </div>
          <button type="button" onClick={onClose} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#64748b', padding: 4 }}>
            <X size={18} />
          </button>
        </div>

        <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
          <div style={{ width: 156, borderRight: '1px solid #e2e8f0', background: '#f8fafc', display: 'flex', flexDirection: 'column', overflowY: 'auto' }}>
            <div style={{ padding: '12px 10px', fontSize: 11, fontWeight: 700, color: '#64748b', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>TEAMMATES</span>
              {fetchingContacts && <RefreshCw size={11} className="animate-spin" />}
            </div>
            {contactList.length === 0 ? (
              <div style={{ padding: '20px 10px', textAlign: 'center', fontSize: 11, color: '#94a3b8' }}>No other teammates</div>
            ) : (
              contactList.map((c) => {
                const isSelected = activeContact?.user_id === c.user_id
                const st = presenceStatus[c.user_id] ?? 'OFFLINE'
                return (
                  <button
                    key={c.user_id}
                    type="button"
                    onClick={() => setManualPick({ baseId: selectedContact?.user_id, contact: c })}
                    style={{
                      width: '100%',
                      padding: '10px 10px',
                      cursor: 'pointer',
                      border: 'none',
                      textAlign: 'left',
                      backgroundColor: isSelected ? '#e0f2fe' : 'transparent',
                      borderLeft: isSelected ? '3px solid #0284c7' : '3px solid transparent',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <div style={{ position: 'relative', flexShrink: 0 }}>
                      <img src={getAvatarUrl({ name: c.name, email: c.email })} alt={c.name} style={{ width: 28, height: 28, borderRadius: '50%', objectFit: 'cover', backgroundColor: '#e2e8f0' }} />
                      <span
                        style={{
                          position: 'absolute',
                          right: -1,
                          bottom: -1,
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          border: '1.5px solid #fff',
                          backgroundColor: st === 'OFFLINE' ? '#94a3b8' : st === 'BUSY' ? '#f59e0b' : '#22c55e',
                        }}
                      />
                    </div>
                    <span style={{ flex: 1, minWidth: 0, fontSize: 12, fontWeight: isSelected ? 600 : 500, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {c.name || c.email.split('@')[0]}
                    </span>
                    {!isSelected && (c.unread_count ?? 0) > 0 && (
                      <span
                        title={`${c.unread_count} unread message${c.unread_count === 1 ? '' : 's'}`}
                        style={{
                          minWidth: 18,
                          height: 18,
                          padding: '0 5px',
                          borderRadius: 99,
                          backgroundColor: '#1677ff',
                          color: '#ffffff',
                          fontSize: 10,
                          fontWeight: 700,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        {c.unread_count}
                      </span>
                    )}
                  </button>
                )
              })
            )}
          </div>

          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', backgroundColor: '#ffffff', height: '100%' }}>
            {activeContact ? (
              <>
                <div style={{ padding: '12px 16px', borderBottom: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', gap: 10 }}>
                  <img src={getAvatarUrl({ name: activeContact.name, email: activeContact.email })} alt={activeContact.name} style={{ width: 34, height: 34, borderRadius: '50%', objectFit: 'cover', backgroundColor: '#f1f5f9' }} />
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13, color: '#0f172a' }}>{activeContact.name}</div>
                    <div style={{ fontSize: 11, color: '#64748b' }}>
                      <span style={{ color: activeStatus === 'OFFLINE' ? '#94a3b8' : activeStatus === 'BUSY' ? '#f59e0b' : '#22c55e' }}>● {activeStatus.toLowerCase()}</span> · {activeContact.role}
                    </div>
                  </div>
                </div>

                <div style={{ flex: 1, padding: 16, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {messages.length === 0 ? (
                    <div style={{ margin: 'auto', textAlign: 'center', fontSize: 12, color: '#94a3b8' }}>No messages yet. Say hello!</div>
                  ) : (
                    messages.map((msg) => {
                      const isMe = msg.sender_user_id === me?.id
                      return (
                        <div key={msg.id} style={{ display: 'flex', flexDirection: 'column', alignItems: isMe ? 'flex-end' : 'flex-start', maxWidth: '85%', alignSelf: isMe ? 'flex-end' : 'flex-start' }}>
                          <div
                            style={{
                              padding: '9px 13px',
                              borderRadius: isMe ? '16px 16px 4px 16px' : '16px 16px 16px 4px',
                              backgroundColor: isMe ? '#1677ff' : '#f1f5f9',
                              color: isMe ? '#ffffff' : '#0f172a',
                              fontSize: 13,
                              lineHeight: 1.4,
                              boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
                              wordBreak: 'break-word',
                            }}
                          >
                            {splitTextWithLinks(msg.text).map((part, idx) =>
                              part.href ? (
                                <a
                                  key={idx}
                                  href={part.href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  style={{ color: isMe ? '#ffffff' : '#2563eb', textDecoration: 'underline' }}
                                >
                                  {part.text}
                                </a>
                              ) : (
                                <span key={idx}>{part.text}</span>
                              ),
                            )}
                          </div>
                          <span style={{ fontSize: 10, color: '#94a3b8', marginTop: 3, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <span>{new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                            {isMe &&
                              (msg.read_at ? (
                                <span
                                  title={`Seen at ${new Date(msg.read_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
                                  aria-label="Seen"
                                  style={{ color: '#0284c7', fontWeight: 600 }}
                                >
                                  Seen
                                </span>
                              ) : (
                                <span title="Sent" aria-label="Sent" style={{ display: 'inline-flex', alignItems: 'center', color: '#94a3b8' }}>
                                  <Check size={12} strokeWidth={2.2} />
                                </span>
                              ))}
                          </span>
                        </div>
                      )
                    })
                  )}
                  <div ref={endRef} />
                </div>

                {sendError && (
                  <div style={{ padding: '6px 16px 0', fontSize: 11, color: '#dc2626' }}>{sendError}</div>
                )}

                <div style={{ padding: '12px 16px', borderTop: '1px solid #e2e8f0', display: 'flex', gap: 8 }}>
                  <input
                    placeholder={`Message ${activeContact.name.split(' ')[0] || 'teammate'}...`}
                    value={inputText}
                    onChange={(e) => {
                      setInputText(e.target.value)
                      if (sendError) setSendError(null)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleSend()
                    }}
                    disabled={sending}
                    style={{ flex: 1, height: 36, borderRadius: 8, border: '1px solid #cbd5e1', padding: '0 12px', fontSize: 13, outline: 'none' }}
                  />
                  <button
                    type="button"
                    onClick={() => void handleSend()}
                    disabled={sending || !inputText.trim()}
                    style={{ width: 36, height: 36, borderRadius: 8, border: 'none', backgroundColor: '#1677ff', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                  >
                    <Send size={15} />
                  </button>
                </div>
              </>
            ) : (
              <div style={{ margin: 'auto', fontSize: 13, color: '#94a3b8' }}>Select a teammate to chat</div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
