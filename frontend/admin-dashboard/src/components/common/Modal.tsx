import { X } from 'lucide-react'
import { type ReactNode, useEffect, useRef } from 'react'

interface ModalProps {
  title: ReactNode
  ariaLabel?: string
  titleClassName?: string
  description?: string
  onClose: () => void
  children: ReactNode
  panelClassName?: string
  /** Disable closing (Esc / backdrop / X) while a request is in flight. */
  busy?: boolean
}

export function Modal({ title, ariaLabel, titleClassName = 'text-lg font-semibold text-ink', description, onClose, children, panelClassName = '', busy = false }: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  // Latest onClose/busy, read by the Escape handler. Parents usually pass a new onClose function on
  // every render; if the mount effect depended on it, every parent re-render would re-run it and move
  // focus back to the first field while the user is typing somewhere else.
  const onCloseRef = useRef(onClose)
  const busyRef = useRef(busy)
  useEffect(() => {
    onCloseRef.current = onClose
    busyRef.current = busy
  })

  // Runs once per opening: focus the first field, listen for Escape, lock page scroll,
  // and give focus back to whatever had it when the modal closes.
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null
    panelRef.current?.querySelector<HTMLElement>('input, select, textarea, button:not([data-modal-close])')?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyRef.current) onCloseRef.current()
    }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
      previouslyFocused?.focus?.()
    }
  }, [])

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink/40 p-4 sm:items-center" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label={ariaLabel ?? (typeof title === 'string' ? title : 'Dialog')} className={`my-8 w-full max-w-2xl rounded-2xl border border-line bg-white shadow-pop ${panelClassName}`}>
        <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
          <div>
            <h2 className={titleClassName}>{title}</h2>
            {description && <p className="mt-0.5 text-sm text-ink-muted">{description}</p>}
          </div>
          <button type="button" data-modal-close onClick={onClose} disabled={busy} className="rounded-lg p-1.5 text-ink-muted hover:bg-slate-100 disabled:opacity-50" aria-label="Close">
            <X size={18} aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}
