import { Info } from 'lucide-react'
import type { ReactNode } from 'react'

interface DemoBannerProps {
  title?: string
  children: ReactNode
}

export function DemoBanner({ title = 'Demo preview', children }: DemoBannerProps) {
  return (
    <div
      role="note"
      className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
    >
      <Info size={18} className="mt-0.5 shrink-0 text-amber-600" aria-hidden />
      <div>
        <p className="font-semibold">{title}</p>
        <p className="mt-0.5 text-amber-800">{children}</p>
      </div>
    </div>
  )
}
