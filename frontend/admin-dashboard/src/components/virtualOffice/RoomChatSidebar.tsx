import { useRef, useState } from 'react'
import {
  Bell, Bold, Code, FileText, Italic, List, ListOrdered, Plus, Send, Smile, Strikethrough, Underline, X,
} from 'lucide-react'
import type { ChatMessage } from '@/types/room'
import { getAvatarUrl } from './avatarUtils'
import { formatMarkdownToHtml } from './chatFormat'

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
  files?: AttachedChatFile[]
}

const MAX_ATTACHMENTS = 10
const MAX_FILE_BYTES = 15 * 1024 * 1024

const EMOJIS = ['👍', '❤️', '😂', '🎉', '🔥', '👏', '🚀', '👋', '✨', '💯', '🤝', '👀', '😊', '🙌', '💡', '✅', '😍', '🎯']


export interface LightboxImageItem {
  url: string
  name?: string
}

function formatByteSize(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function processAttachmentFile(file: File): Promise<AttachedChatFile | null> {
  return new Promise((resolve) => {
    if (file.size > MAX_FILE_BYTES) {
      resolve(null)
      return
    }
    if (file.type && file.type.startsWith('image/')) {
      const img = new Image()
      const objectUrl = URL.createObjectURL(file)
      img.onload = () => {
        URL.revokeObjectURL(objectUrl)
        const maxDim = 1100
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
        const dataUrl = canvas.toDataURL('image/jpeg', 0.8)
        const approxBytes = Math.round((dataUrl.length * 3) / 4)
        const baseName = file.name ? file.name.replace(/\.[^/.]+$/, '') : `image-${Date.now()}`
        resolve({
          name: `${baseName}.jpg`,
          sizeStr: formatByteSize(approxBytes),
          sizeBytes: approxBytes,
          type: 'image/jpeg',
          dataUrl,
        })
      }
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl)
        resolve(null)
      }
      img.src = objectUrl
      return
    }

    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = String(reader.result || '')
      resolve({
        name: file.name || 'attachment',
        sizeStr: formatByteSize(file.size),
        sizeBytes: file.size,
        type: file.type || 'application/octet-stream',
        dataUrl,
      })
    }
    reader.onerror = () => resolve(null)
    reader.readAsDataURL(file)
  })
}

export function RoomChatSidebar({
  roomName,
  messages,
  sending,
  canSendMessage = true,
  readOnlyNotice,
  onSendMessage,
  onClose,
  onEnableNotifications,
  onPreviewImage,
}: {
  roomName: string
  messages: ChatMessage[]
  sending: boolean
  canSendMessage?: boolean
  readOnlyNotice?: string
  onSendMessage: (payload: string) => Promise<void>
  onClose: () => void
  onEnableNotifications: () => void
  onPreviewImage: (url: string, gallery?: LightboxImageItem[], index?: number) => void
}) {
  const editorRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const scrollEndRef = useRef<HTMLDivElement>(null)
  const [attachedFiles, setAttachedFiles] = useState<AttachedChatFile[]>([])
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null)
  const [isFormatBarOpen, setIsFormatBarOpen] = useState(true)
  const [isEmojiPickerOpen, setIsEmojiPickerOpen] = useState(false)
  const [isEditorEmpty, setIsEditorEmpty] = useState(true)
  const [activeFormats, setActiveFormats] = useState({
    bold: false, italic: false, underline: false, strike: false, list: false, numList: false, code: false,
  })

  const syncActiveFormats = () => {
    try {
      const sel = window.getSelection()
      const anchorEl =
        sel?.anchorNode instanceof Element ? sel.anchorNode : sel?.anchorNode?.parentElement ?? null
      const fontName = (document.queryCommandValue('fontName') || '').toLowerCase()
      const inCode = fontName.includes('monospace') || Boolean(anchorEl?.closest('code'))
      setActiveFormats({
        bold: document.queryCommandState('bold'),
        italic: document.queryCommandState('italic'),
        underline: document.queryCommandState('underline'),
        strike: document.queryCommandState('strikeThrough'),
        list: document.queryCommandState('insertUnorderedList'),
        numList: document.queryCommandState('insertOrderedList'),
        code: inCode,
      })
    } catch {
      /* ignore unsupported queryCommandState */
    }
    const text = editorRef.current?.innerText?.trim() || ''
    const hasMedia = Boolean(editorRef.current?.querySelector('img, a, code, b, strong, i, em, u, s, ul, ol, li, font'))
    setIsEditorEmpty(!text && !hasMedia)
  }

  const applyFormat = (command: string) => {
    editorRef.current?.focus()
    if (command === 'code') {
      const sel = window.getSelection()
      if (sel && !sel.isCollapsed) {
        const escaped = sel
          .toString()
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
        document.execCommand('insertHTML', false, `<code>${escaped}</code>`)
      } else {
        const fontName = (document.queryCommandValue('fontName') || '').toLowerCase()
        document.execCommand('fontName', false, fontName.includes('monospace') ? 'inherit' : 'monospace')
      }
    } else if (command === 'insertUnorderedList' || command === 'insertOrderedList') {
      // Split <br>-separated lines inside the selected block so clicking a list button
      // turns every line into its own list item instead of a single bullet/number.
      const ed = editorRef.current
      const sel = window.getSelection()
      if (ed && sel && sel.rangeCount > 0 && !sel.anchorNode?.parentElement?.closest('li')) {
        const rawHtml = ed.innerHTML
        if (/<br\s*\/?>/i.test(rawHtml) && !/<(ul|ol)\b/i.test(rawHtml)) {
          const lines = ed.innerText
            .split(/\r?\n/)
            .map((l) => l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'))
          if (lines.length > 1) {
            const tag = command === 'insertOrderedList' ? 'ol' : 'ul'
            ed.innerHTML = `<${tag}>${lines.map((l) => `<li>${l || '<br>'}</li>`).join('')}</${tag}>`
            const lastLi = ed.querySelector('li:last-child')
            if (lastLi) {
              const range = document.createRange()
              range.selectNodeContents(lastLi)
              range.collapse(false)
              sel.removeAllRanges()
              sel.addRange(range)
            }
            syncActiveFormats()
            return
          }
        }
      }
      document.execCommand(command, false)
    } else {
      document.execCommand(command, false)
    }
    syncActiveFormats()
  }

  const handleListShiftEnter = (): boolean => {
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0) return false
    const anchorEl = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement ?? null
    const li = anchorEl?.closest('li')
    if (!li || !editorRef.current?.contains(li)) return false

    const listEl = li.parentElement
    if (!listEl || (listEl.tagName !== 'UL' && listEl.tagName !== 'OL')) return false

    const liText = (li.textContent || '').replace(/\u200B/g, '').trim()
    if (!liText) {
      // Pressing Shift+Enter on an empty list item exits the list cleanly.
      li.remove()
      const after = document.createElement('div')
      after.appendChild(document.createElement('br'))
      listEl.parentNode?.insertBefore(after, listEl.nextSibling)
      if (listEl.children.length === 0) listEl.remove()
      const range = document.createRange()
      range.setStart(after, 0)
      range.collapse(true)
      sel.removeAllRanges()
      sel.addRange(range)
      syncActiveFormats()
      return true
    }

    // Split the current <li> at the caret and insert a fresh <li> right after it.
    const range = sel.getRangeAt(0)
    range.deleteContents()
    const tailRange = document.createRange()
    tailRange.setStart(range.endContainer, range.endOffset)
    tailRange.setEndAfter(li.lastChild || li)
    const tailFrag = tailRange.extractContents()

    const newLi = document.createElement('li')
    newLi.appendChild(tailFrag)
    if (!newLi.textContent?.trim() && !newLi.querySelector('img, br')) {
      newLi.appendChild(document.createElement('br'))
    }
    if (!li.textContent?.trim() && !li.querySelector('img, br')) {
      li.appendChild(document.createElement('br'))
    }
    listEl.insertBefore(newLi, li.nextSibling)

    const nextRange = document.createRange()
    nextRange.setStart(newLi, 0)
    nextRange.collapse(true)
    sel.removeAllRanges()
    sel.addRange(nextRange)
    syncActiveFormats()
    return true
  }

  const addFilesToQueue = async (incoming: File[]) => {
    if (incoming.length === 0) return
    setAttachmentNotice(null)
    const oversized = incoming.filter((f) => f.size > MAX_FILE_BYTES)
    const valid = incoming.filter((f) => f.size <= MAX_FILE_BYTES)
    if (oversized.length > 0) {
      setAttachmentNotice(`Skipped ${oversized.length} file(s) over 15 MB.`)
    }
    const remainingSlots = Math.max(0, MAX_ATTACHMENTS - attachedFiles.length)
    if (valid.length > remainingSlots) {
      setAttachmentNotice(`Maximum ${MAX_ATTACHMENTS} attachments per message.`)
    }
    const batch = valid.slice(0, remainingSlots)
    if (batch.length === 0) return
    const processed = (await Promise.all(batch.map(processAttachmentFile))).filter(
      (item): item is AttachedChatFile => item !== null,
    )
    if (processed.length > 0) {
      setAttachedFiles((prev) => [...prev, ...processed].slice(0, MAX_ATTACHMENTS))
    }
  }

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files ? Array.from(e.target.files) : []
    e.target.value = ''
    void addFilesToQueue(selected)
  }

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const files = Array.from(e.clipboardData?.files ?? [])
    if (files.length > 0) {
      e.preventDefault()
      void addFilesToQueue(files)
    }
  }

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    const files = Array.from(e.dataTransfer?.files ?? [])
    if (files.length > 0) {
      e.preventDefault()
      void addFilesToQueue(files)
    }
  }

  const handleSend = async () => {
    const ed = editorRef.current
    if (ed) {
      // Remove any trailing empty list items (e.g. an unused blank bullet/number at the end)
      ed.querySelectorAll('li').forEach((li) => {
        if (!li.textContent?.trim() && !li.querySelector('img') && li === li.parentElement?.lastElementChild && li.parentElement.children.length > 1) {
          li.remove()
        }
      })
    }
    const htmlContent = ed?.innerHTML?.trim() || ''
    const plainText = ed?.innerText?.trim() || ''
    if ((!plainText && !htmlContent && attachedFiles.length === 0) || sending) return

    const textToSend = htmlContent && htmlContent !== plainText && htmlContent !== '<br>' ? htmlContent : plainText
    const payload =
      attachedFiles.length > 0
        ? JSON.stringify({
            __cosmos_file__: true,
            text: textToSend,
            file: attachedFiles.length === 1 ? attachedFiles[0] : undefined,
            files: attachedFiles,
          })
        : textToSend

    if (ed) ed.innerHTML = ''
    setIsEditorEmpty(true)
    setActiveFormats({ bold: false, italic: false, underline: false, strike: false, list: false, numList: false, code: false })
    setAttachedFiles([])
    setAttachmentNotice(null)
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
    const files: AttachedChatFile[] =
      parsed?.__cosmos_file__
        ? parsed.files && parsed.files.length > 0
          ? parsed.files
          : parsed.file
            ? [parsed.file]
            : []
        : []

    if (parsed?.__cosmos_file__ && files.length > 0) {
      const images = files.filter((f) => f.type.startsWith('image/'))
      const docs = files.filter((f) => !f.type.startsWith('image/'))
      const gallery: LightboxImageItem[] = images.map((im) => ({ url: im.dataUrl, name: im.name }))

      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxWidth: '100%' }}>
          {parsed.text && (
            <div
              className="cosmos-rich-content"
              style={{ fontSize: 13, color: '#334155', lineHeight: 1.45, wordBreak: 'break-word' }}
              dangerouslySetInnerHTML={{ __html: formatMarkdownToHtml(parsed.text) }}
            />
          )}
          {images.length === 1 && (
            <div>
              <img
                src={images[0].dataUrl}
                alt={images[0].name}
                onClick={() => onPreviewImage(images[0].dataUrl, gallery, 0)}
                style={{ maxWidth: '100%', maxHeight: 200, borderRadius: 8, objectFit: 'contain', border: '1px solid #e2e8f0', cursor: 'pointer', backgroundColor: '#f8fafc', display: 'block' }}
              />
              <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                {images[0].name} ({images[0].sizeStr})
              </div>
            </div>
          )}
          {images.length > 1 && (
            <div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                  gap: 6,
                  maxWidth: 280,
                }}
              >
                {images.map((im, idx) => (
                  <button
                    key={`${im.name}-${idx}`}
                    type="button"
                    onClick={() => onPreviewImage(im.dataUrl, gallery, idx)}
                    title={`${im.name} (${im.sizeStr})`}
                    style={{
                      position: 'relative',
                      padding: 0,
                      border: '1px solid #e2e8f0',
                      borderRadius: 8,
                      overflow: 'hidden',
                      backgroundColor: '#f8fafc',
                      cursor: 'pointer',
                      height: images.length === 2 ? 120 : 100,
                      gridColumn: images.length % 2 === 1 && idx === images.length - 1 ? 'span 2' : 'auto',
                    }}
                  >
                    <img
                      src={im.dataUrl}
                      alt={im.name}
                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    />
                  </button>
                ))}
              </div>
              <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 3 }}>
                {images.length} images attached · Click any to view
              </div>
            </div>
          )}
          {docs.map((f, idx) => (
            <a
              key={`${f.name}-${idx}`}
              href={f.dataUrl}
              download={f.name}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '8px 12px', backgroundColor: '#f1f5f9', borderRadius: 8, border: '1px solid #e2e8f0', textDecoration: 'none', color: '#0f172a', maxWidth: '100%' }}
            >
              <FileText size={18} color="#2563eb" style={{ flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</div>
                <div style={{ fontSize: 10, color: '#64748b' }}>{f.sizeStr} · Download</div>
              </div>
            </a>
          ))}
        </div>
      )
    }
    return (
      <div
        className="cosmos-rich-content"
        style={{ fontSize: 13, color: '#334155', marginTop: 2, lineHeight: 1.45, wordBreak: 'break-word' }}
        dangerouslySetInnerHTML={{ __html: formatMarkdownToHtml(rawText) }}
      />
    )
  }

  return (
    <div style={{ width: 390, flexShrink: 0, height: '100%', borderLeft: '1px solid #e2e8f0', backgroundColor: '#ffffff', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <style>{`
        .cosmos-rich-content { white-space: pre-wrap; }
        .cosmos-rich-content ul { list-style-type: disc !important; list-style-position: outside !important; padding-left: 20px !important; margin: 4px 0 !important; white-space: normal; }
        .cosmos-rich-content ol { list-style-type: decimal !important; list-style-position: outside !important; padding-left: 22px !important; margin: 4px 0 !important; white-space: normal; }
        .cosmos-rich-content li { display: list-item !important; margin: 2px 0 !important; white-space: pre-wrap; }
        .cosmos-rich-content code,
        .cosmos-rich-content font[face="monospace"],
        .cosmos-rich-content [style*="font-family: monospace"],
        .cosmos-rich-content [style*="font-family:monospace"] {
          background-color: #f1f5f9;
          padding: 2px 6px;
          border-radius: 4px;
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          font-size: 12px;
          color: #0f172a;
          border: 1px solid #e2e8f0;
        }
        .cosmos-rich-content a { color: #2563eb; text-decoration: underline; word-break: break-all; }
      `}</style>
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

      <div style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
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
              <div key={msg.id} style={{ display: 'flex', gap: 10, minWidth: 0 }}>
                <img src={getAvatarUrl({ name: msg.sender_name })} alt={msg.sender_name} style={{ width: 32, height: 32, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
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

      {canSendMessage ? (
      <div
        style={{ padding: '14px 18px', borderTop: '1px solid #f1f5f9' }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
      >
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

          {attachedFiles.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11, color: '#64748b' }}>
                <span style={{ fontWeight: 600 }}>{attachedFiles.length} attachment{attachedFiles.length > 1 ? 's' : ''} ready</span>
                {attachedFiles.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setAttachedFiles([])}
                    style={{ background: 'none', border: 'none', color: '#ef4444', fontSize: 11, fontWeight: 600, cursor: 'pointer', padding: 0 }}
                  >
                    Clear all
                  </button>
                )}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, maxHeight: 132, overflowY: 'auto' }}>
                {attachedFiles.map((file, idx) =>
                  file.type.startsWith('image/') ? (
                    <div
                      key={`${file.name}-${idx}`}
                      title={`${file.name} (${file.sizeStr})`}
                      style={{ position: 'relative', width: 58, height: 58, borderRadius: 8, overflow: 'hidden', border: '1px solid #cbd5e1', backgroundColor: '#f8fafc', flexShrink: 0 }}
                    >
                      <img src={file.dataUrl} alt={file.name} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                      <button
                        type="button"
                        aria-label={`Remove ${file.name}`}
                        onClick={() => setAttachedFiles((prev) => prev.filter((_, i) => i !== idx))}
                        style={{
                          position: 'absolute',
                          top: 2,
                          right: 2,
                          width: 18,
                          height: 18,
                          borderRadius: '50%',
                          border: 'none',
                          backgroundColor: 'rgba(15, 23, 42, 0.78)',
                          color: '#ffffff',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          padding: 0,
                        }}
                      >
                        <X size={11} />
                      </button>
                    </div>
                  ) : (
                    <div
                      key={`${file.name}-${idx}`}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 8, backgroundColor: '#1e293b', color: '#ffffff', padding: '5px 10px', borderRadius: 8, maxWidth: 220 }}
                    >
                      <FileText size={16} color="#38bdf8" style={{ flexShrink: 0 }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 11, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{file.name}</div>
                        <div style={{ fontSize: 10, color: '#94a3b8' }}>{file.sizeStr}</div>
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove ${file.name}`}
                        onClick={() => setAttachedFiles((prev) => prev.filter((_, i) => i !== idx))}
                        style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: 0, display: 'flex' }}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ),
                )}
              </div>
            </div>
          )}
          {attachmentNotice && (
            <div style={{ fontSize: 11, color: '#b45309', backgroundColor: '#fffbeb', padding: '4px 8px', borderRadius: 6 }}>
              {attachmentNotice}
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
              className="cosmos-rich-content"
              contentEditable
              suppressContentEditableWarning
              onInput={syncActiveFormats}
              onKeyUp={syncActiveFormats}
              onMouseUp={syncActiveFormats}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && e.shiftKey) {
                  if (handleListShiftEnter()) {
                    e.preventDefault()
                  }
                  return
                }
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
              <input type="file" multiple ref={fileInputRef} style={{ display: 'none' }} onChange={handleFileSelect} accept="image/*,.pdf,.doc,.docx,.txt,.zip" />
              <button type="button" title="Attach image(s) or file(s)" onClick={() => fileInputRef.current?.click()} style={{ background: 'none', border: 'none', cursor: 'pointer', color: attachedFiles.length > 0 ? '#2563eb' : '#64748b', display: 'flex' }}>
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
              disabled={(isEditorEmpty && attachedFiles.length === 0) || sending}
              onClick={() => void handleSend()}
              style={{
                width: 28,
                height: 28,
                borderRadius: '50%',
                border: 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: !isEditorEmpty || attachedFiles.length > 0 ? '#1e1e24' : '#e2e8f0',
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
      ) : (
        <div style={{ padding: '14px 18px', borderTop: '1px solid #f1f5f9', backgroundColor: '#f8fafc' }}>
          <div
            role="status"
            style={{
              border: '1px solid #e2e8f0',
              borderRadius: 10,
              padding: '10px 14px',
              backgroundColor: '#ffffff',
              color: '#64748b',
              fontSize: 12,
              fontWeight: 500,
              textAlign: 'center',
            }}
          >
            {readOnlyNotice || `Only Admins, Managers, and Team Leads can post in ${roomName}.`}
          </div>
        </div>
      )}
    </div>
  )
}
