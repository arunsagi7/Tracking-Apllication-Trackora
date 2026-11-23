import type { LucideIcon } from 'lucide-react'
import { Card } from '@/components/common/Card'
import { DemoBadge } from '@/components/common/DemoBadge'

interface StatCardProps {
  label: string
  value: string
  icon: LucideIcon
  hint?: string
  demo?: boolean
}

export function StatCard({ label, value, icon: Icon, hint, demo = true }: StatCardProps) {
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
          <Icon size={20} aria-hidden />
        </div>
        {demo && <DemoBadge />}
      </div>
      <p className="mt-4 text-sm text-ink-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight text-ink">{value}</p>
      {hint && <p className="mt-1 text-xs text-ink-faint">{hint}</p>}
    </Card>
  )
}
