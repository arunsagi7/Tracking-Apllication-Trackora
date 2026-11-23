import { Loader2 } from 'lucide-react'

export function FullScreenLoader({ label = 'Checking your session…' }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="flex min-h-screen flex-col items-center justify-center gap-3 bg-canvas">
      <Loader2 className="animate-spin text-brand-600" size={28} aria-hidden />
      <p className="text-sm text-ink-muted">{label}</p>
    </div>
  )
}
