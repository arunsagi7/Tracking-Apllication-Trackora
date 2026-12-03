import { useRef, useState } from 'react'
import {
  Bell, Bold, Code, FileText, Italic, Link2, List, ListOrdered, Plus, Send, Smile, Strikethrough, Underline, X,
} from 'lucide-react'
import type { ChatMessage } from '@/types/room'
import { getAvatarUrl } from './avatarUtils'

export interface AttachedChatFile {
  name: string
  sizeStr: string
  sizeBytes: number
  type: string
  dataUrl: string
}

interface ParsedFileMessage {
  __cosmos_file__?: boolean
  text?: string
  file?: AttachedChatFile
}

const EMOJIS = ['👍', '❤️', '😂', '🎉', '🔥', '👏', '🚀', '👋', '✨', '💯', '🤝', '👀', '😊', '🙌', '💡', '✅', '😍', '🎯']

function formatMarkdownToHtml(text: string): string {
  if (!text) return ''
  let formatted = text
  formatted = formatted.replace(/\[(.*?)\]\((https?:\/\/[^\s)]*)\)/gi, (_m, txt, url) => {
    const href = url || '#'
    return `<a href="${href}" target="_blank" rel="noopener noreferrer" style="color:#2563eb;text-decoration:underline;">${txt || url}</a>`
  })
  formatted = formatted.replace(/\*\*(.*?)\*\*/g, '<b>$1</b>')
  formatted = formatted.replace(/~~(.*?)~~/g, '<s>$1</s>')
  formatted = formatted.replace(/__(.*?)__/g, '<u>$1</u>')
  formatted = formatted.replace(/\*([^*]+?)\*/g, '<i>$1</i>')
  formatted = formatted.replace(
    /`([^`]+)`/g,
    '<code style="background-color:#f1f5f9;padding:2px 6px;border-radius:4px;font-family:monospace;font-size:12px;color:#0f172a;border:1px solid #e2e8f0;">$1</code>',
  )
  formatted = formatted.replace(/(^|[\s>(])((https?:\/\/|www\.)[^\s<)]+)/gi, (_m, prefix, url) => {
    const fullUrl = url.startsWith('www.') ? `https://${url}` : url
    return `${prefix}<a href="${fullUrl}" target="_blank" rel="noopener noreferrer" style="color:#2563eb;text-decoration:underline;">${url}</a>`
  })
  return formatted
}

export function RoomChatSidebar({
  roomName,
  messages,
  sending,
  onSendMessage,
  onClose,
  onEnableNotifications,
  onPreviewImage,
}: {
  roomName: string
  messages: ChatMessage[]
  sending: boolean
  onSendMessage: (payload: string) => Promise<void>
  onClose: () => void
  onEnableNotifications: () => void
  onPreviewImage: (url: string) => void
}) {
  const editorRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const scrollEndRef = useRef<HTMLDivElement>(null)
  const [attachedFile, setAttachedFile] = useState<AttachedChatFile | null>(null)
  const [isFormatBarOpen, setIsFormatBarOpen] = useState(true)
  const [isEmojiPickerOpen, setIsEmojiPickerOpen] = useState(false)
  const [isEditorEmpty, setIsEditorEmpty] = useState(true)
  const [activeFormats, setActiveFormats] = useState({
    bold: false, italic: false, underline: false, strike: false, list: false, numList: false, code: false,
  })

  const syncActiveFormats = () => {
    try {
      setActiveFormats({
        bold: document.queryCommandState('bold'),
        italic: document.queryCommandState('italic'),
        underline: document.queryCommandState('underline'),
        strike: document.queryCommandState('strikeThrough'),
        list: document.queryCommandState('insertUnorderedList'),
        numList: document.queryCommandState('insertOrderedList'),
        code: document.queryCommandValue('fontName') === 'monospace',
      })
    } catch {
      /* ignore unsupported queryCommandState */
    }
    const text = editorRef.current?.innerText?.trim() || ''
    const hasMedia = Boolean(editorRef.current?.querySelector('img, a, code, b, strong, i, em, u, s'))
    setIsEditorEmpty(!text && !hasMedia)
  }

  const applyFormat = (command: string) => {
    editorRef.current?.focus()
    if (command === 'code') {
      const sel = window.getSelection()
      if (sel && !sel.isCollapsed) {
        document.execCommand(
          'insertHTML',
          false,
          `<code style="background-color:#f1f5f9;padding:2px 6px;border-radius:4px;font-family:monospace;font-size:12px;color:#0f172a;border:1px solid #e2e8f0;">${sel.toString()}</code>`,
        )
      } else {
        document.execCommand('fontName', false, 'monospace')
      }
    } else if (command === 'createLink') {
      const sel = window.getSelection()
      if (sel && !sel.isCollapsed) {
        const txt = sel.toString().trim()
        const url = txt.startsWith('http') || txt.startsWith('www.') ? txt : `https://${txt}`
        document.execCommand('createLink', false, url)
      } else {
        document.execCommand('insertText', false, 'https://')
      }
    } else {
      document.execCommand(command, false)
    }
    syncActiveFormats()
  }

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 15 * 1024 * 1024) return

    if (file.type && file.type.startsWith('image/')) {
      const img = new Image()
      const objectUrl = URL.createObjectURL(file)
      img.onload = () => {
        URL.revokeObjectURL(objectUrl)
        const maxDim = 1200
        let w = img.width
        let h = img.height
        if (w > maxDim || h > maxDim) {
          if (w > h) {
            h = Math.round((h * maxDim) / w)
            w = maxDim
          } else {
            w = Math.round((w * maxDim) / h)
            h = maxDim
          }
        }
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        canvas.getContext('2d')?.drawImage(img, 0, 0, w, h)
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82)
        const approxBytes = Math.round((dataUrl.length * 3) / 4)
        const sizeStr = approxBytes < 1024 * 1024 ? `${Math.round(approxBytes / 1024)} KB` : `${(approxBytes / (1024 * 1024)).toFixed(1)} MB`
        setAttachedFile({ name: file.name.replace(/\.[^/.]+$/, '') + '.jpg', sizeStr, sizeBytes: approxBytes, type: 'image/jpeg', dataUrl })
      }
      img.src = objectUrl
      e.target.value = ''
      return
    }

    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = reader.result as string
      const sizeStr = file.size < 1024 * 1024 ? `${Math.round(file.size / 1024)} KB` : `${(file.size / (1024 * 1024)).toFixed(1)} MB`
      setAttachedFile({ name: file.name, sizeStr, sizeBytes: file.size, type: file.type || 'application/octet-stream', dataUrl })
    }
    reader.readAsDataURL(file)
    e.target.value = ''
  }

  const handleSend = async () => {
    const htmlContent = editorRef.current?.innerHTML?.trim() || ''
    const plainText = editorRef.current?.innerText?.trim() || ''
    if ((!plainText && !htmlContent && !attachedFile) || sending) return

    const textToSend = htmlContent && htmlContent !== plainText && htmlContent !== '<br>' ? htmlContent : plainText
    const payload = attachedFile ? JSON.stringify({ __cosmos_file__: true, text: textToSend, file: attachedFile }) : textToSend

    if (editorRef.current) editorRef.current.innerHTML = ''
    setIsEditorEmpty(true)
    setActiveFormats({ bold: false, italic: false, underline: false, strike: false, list: false, numList: false, code: false })
    setAttachedFile(null)
    await onSendMessage(payload)
    window.setTimeout(() => scrollEndRef.current?.scrollIntoView?.({ behavior: 'smooth' }), 50)
  }

  const renderMessageContent = (rawText: string) => {
    let parsed: ParsedFileMessage | null = null
    if (rawText.startsWith('{') && rawText.includes('__cosmos_file__')) {
      try {
        parsed = JSON.parse(rawText) as ParsedFileMessage
      } catch {
        /* fallback to plain text */
      }
    }
    if (parsed?.__cosmos_file__ && parsed.file) {
      const f = parsed.file
      const isImage = f.type.startsWith('image/')
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {parsed.text && <div style={{ fontSize: 13, color: '#334155', lineHeight: 1.4 }} dangerouslySetInnerHTML={{ __html: formatMarkdownToHtml(parsed.text) }} />}
          {isImage ? (
            <div>
              <img
                src={f.dataUrl}
                alt={f.name}
                onClick={() => onPreviewImage(f.dataUrl)}
                style={{ maxWidth: 240, maxHeight: 180, borderRadius: 8, objectFit: 'contain', border: '1px solid #e2e8f0', cursor: 'pointer', backgroundColor: '#f8fafc' }}
              />
              <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                {f.name} ({f.sizeStr})
              </div>
            </div>
          ) : (
            <a
              href={f.dataUrl}
              download={f.name}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '8px 12px', backgroundColor: '#f1f5f9', borderRadius: 8, border: '1px solid #e2e8f0', textDecoration: 'none', color: '#0f172a' }}
            >
              <FileText size={18} color="#2563eb" />
              <div>
                <div style={{ fontSize: 12, fontWeight: 600 }}>{f.name}</div>
                <div style={{ fontSize: 10, color: '#64748b' }}>{f.sizeStr} · Download</div>
              </div>
            </a>
          )}
        </div>
      )
    }
    return <div style={{ fontSize: 13, color: '#334155', marginTop: 2, lineHeight: 1.4 }} dangerouslySetInnerHTML={{ __html: formatMarkdownToHtml(rawText) }} />
  }

  return (
    <div style={{ width: 390, height: '100%', borderLeft: '1px solid #e2e8f0', backgroundColor: '#ffffff', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <div style={{ padding: '14px 20px', borderBottom: '1px solid #f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#0f172a' }}>{roomName}</div>
          <div style={{ fontSize: 12, color: '#64748b' }}>Room chat</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, color: '#64748b' }}>
          <button type="button" onClick={onEnableNotifications} title="Enable notifications" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b', display: 'flex' }}>
            <Bell size={16} />
          </button>
          <button type="button" onClick={onClose} title="Close chat" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#0f172a', display: 'flex' }}>
            <X size={16} />
          </button>
        </div>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
        {messages.length === 0 ? (
          <div style={{ marginTop: 'auto', marginBottom: 24 }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: '#0f172a', marginBottom: 6 }}>
              This is the beginning of your chat history in {roomName}.
            </div>
            <div style={{ fontSize: 13, color: '#64748b' }}>Send messages, attachments, links, emojis, and more.</div>
          </div>
        ) : (
          <>
            <div style={{ textAlign: 'center', margin: '4px 0' }}>
              <span style={{ fontSize: 11, fontWeight: 600, color: '#94a3b8', backgroundColor: '#f8fafc', padding: '2px 10px', borderRadius: 10 }}>Today</span>
            </div>
            {messages.map((msg) => (
              <div key={msg.id} style={{ display: 'flex', gap: 10 }}>
                <img src={getAvatarUrl({ name: msg.sender_name })} alt={msg.sender_name} style={{ width: 32, height: 32, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }} />
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: '#0f172a' }}>{msg.sender_name || 'Teammate'}</span>
                    <span style={{ fontSize: 11, color: '#94a3b8' }}>
                      {msg.created_at ? new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Just now'}
                    </span>
                  </div>
                  <div style={{ marginTop: 2 }}>{renderMessageContent(msg.text)}</div>
                </div>
              </div>
            ))}
            <div ref={scrollEndRef} />
          </>
        )}
      </div>

      <div style={{ padding: '14px 18px', borderTop: '1px solid #f1f5f9' }}>
        <div style={{ border: '1.5px solid #cbd5e1', borderRadius: 12, padding: '8px 12px', backgroundColor: '#ffffff', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {isFormatBarOpen && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, color: '#64748b', borderBottom: '1px solid #f1f5f9', paddingBottom: 6 }}>
              {[
                { cmd: 'bold', icon: <Bold size={13} />, active: activeFormats.bold, label: 'Bold' },
                { cmd: 'italic', icon: <Italic size={13} />, active: activeFormats.italic, label: 'Italic' },
                { cmd: 'underline', icon: <Underline size={13} />, active: activeFormats.underline, label: 'Underline' },
                { cmd: 'strikeThrough', icon: <Strikethrough size={13} />, active: activeFormats.strike, label: 'Strikethrough' },
                { cmd: 'insertUnorderedList', icon: <List size={13} />, active: activeFormats.list, label: 'Bullet list' },
                { cmd: 'insertOrderedList', icon: <ListOrdered size={13} />, active: activeFormats.numList, label: 'Numbered list' },
                { cmd: 'code', icon: <Code size={13} />, active: activeFormats.code, label: 'Code' },
                { cmd: 'createLink', icon: <Link2 size={13} />, active: false, label: 'Link' },
              ].map((b) => (
                <button
                  key={b.cmd}
                  type="button"
                  title={b.label}
                  onClick={() => applyFormat(b.cmd)}
                  style={{
                    border: 'none',
                    cursor: 'pointer',
                    padding: '4px 6px',
                    borderRadius: 4,
                    backgroundColor: b.active ? '#e2e8f0' : 'transparent',
                    color: b.active ? '#0f172a' : '#64748b',
                    display: 'flex',
                  }}
                >
                  {b.icon}
                </button>
              ))}
            </div>
          )}

          {attachedFile && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, backgroundColor: '#1e293b', color: '#ffffff', padding: '6px 12px', borderRadius: 8, maxWidth: 280 }}>
              {attachedFile.type.startsWith('image/') ? (
                <img src={attachedFile.dataUrl} alt="preview" style={{ width: 28, height: 28, objectFit: 'cover', borderRadius: 4 }} />
              ) : (
                <FileText size={18} color="#38bdf8" />
              )}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{attachedFile.name}</div>
                <div style={{ fontSize: 10, color: '#94a3b8' }}>{attachedFile.sizeStr}</div>
              </div>
              <button type="button" onClick={() => setAttachedFile(null)} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}>
                <X size={12} />
              </button>
            </div>
          )}

          <div style={{ position: 'relative', minHeight: 44, cursor: 'text' }} onClick={() => editorRef.current?.focus()}>
            {isEditorEmpty && (
              <div style={{ position: 'absolute', top: 2, left: 0, color: '#94a3b8', fontSize: 13, pointerEvents: 'none' }}>
                Message {roomName}
              </div>
            )}
            <div
              ref={editorRef}
              contentEditable
              suppressContentEditableWarning
              onInput={syncActiveFormats}
              onKeyUp={syncActiveFormats}
              onMouseUp={syncActiveFormats}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void handleSend()
                }
              }}
              style={{ outline: 'none', minHeight: 44, maxHeight: 140, overflowY: 'auto', fontSize: 13, lineHeight: 1.5, color: '#0f172a', wordBreak: 'break-word', whiteSpace: 'pre-wrap' }}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 4, position: 'relative' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, color: '#64748b' }}>
              <input type="file" ref={fileInputRef} style={{ display: 'none' }} onChange={handleFileSelect} accept="image/*,.pdf,.doc,.docx,.txt,.zip" />
              <button type="button" title="Attach image or file" onClick={() => fileInputRef.current?.click()} style={{ background: 'none', border: 'none', cursor: 'pointer', color: attachedFile ? '#38bdf8' : '#64748b', display: 'flex' }}>
                <Plus size={16} />
              </button>
              <button
                type="button"
                title="Toggle formatting tools"
                onClick={() => setIsFormatBarOpen((p) => !p)}
                style={{ fontSize: 13, fontWeight: 700, cursor: 'pointer', padding: '1px 6px', borderRadius: 4, border: 'none', backgroundColor: isFormatBarOpen ? '#e2e8f0' : 'transparent', color: isFormatBarOpen ? '#0f172a' : '#64748b' }}
              >
                Aa
              </button>
              <div style={{ position: 'relative' }}>
                <button type="button" title="Emoji" onClick={() => setIsEmojiPickerOpen((p) => !p)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b', display: 'flex' }}>
                  <Smile size={16} />
                </button>
                {isEmojiPickerOpen && (
                  <div style={{ position: 'absolute', bottom: 30, left: 0, backgroundColor: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, padding: 8, boxShadow: '0 8px 24px rgba(0,0,0,0.15)', display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 6, zIndex: 50, width: 210 }}>
                    {EMOJIS.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => {
                          editorRef.current?.focus()
                          document.execCommand('insertText', false, `${em} `)
                          syncActiveFormats()
                          setIsEmojiPickerOpen(false)
                        }}
                        style={{ fontSize: 18, cursor: 'pointer', border: 'none', background: 'none', padding: 2, borderRadius: 4 }}
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button
                type="button"
                title="Mention"
                onClick={() => {
                  editorRef.current?.focus()
                  document.execCommand('insertText', false, '@')
                  syncActiveFormats()
                }}
                style={{ fontSize: 14, cursor: 'pointer', border: 'none', background: 'none', color: '#64748b' }}
              >
                @
              </button>
            </div>

            <button
              type="button"
              title="Send message"
              aria-label="Send message"
              disabled={(isEditorEmpty && !attachedFile) || sending}
              onClick={() => void handleSend()}
              style={{
                width: 28,
                height: 28,
                borderRadius: '50%',
                border: 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: !isEditorEmpty || attachedFile ? '#1e1e24' : '#e2e8f0',
                color: '#ffffff',
                cursor: 'pointer',
              }}
            >
              <Send size={13} />
            </button>
          </div>
        </div>
        <div style={{ textAlign: 'right', fontSize: 11, color: '#94a3b8', marginTop: 4 }}>Shift + Enter for a new line</div>
      </div>
    </div>
  )
}
