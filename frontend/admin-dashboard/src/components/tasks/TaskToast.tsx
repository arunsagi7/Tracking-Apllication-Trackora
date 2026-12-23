import { useEffect, useRef } from 'react'
import { CheckCircle2 } from 'lucide-react'

/** Small Ant Design-style success message used by task workspace actions. */
export function TaskToast({ message, onClose }: { message: string | null; onClose: () => void }) {
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => closeRef.current(), 2800)
    return () => window.clearTimeout(timer)
  }, [message])

  if (!message) return null
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed left-1/2 top-4 z-[120] flex -translate-x-1/2 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-[13px] font-medium text-[#192b4d] shadow-[0_6px_20px_rgba(15,23,42,0.16)]"
    >
      <CheckCircle2 size={17} className="shrink-0 text-[#16a34a]" aria-hidden />
      <span>{message}</span>
    </div>
  )
}
