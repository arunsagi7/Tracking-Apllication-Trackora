import type { ReactNode } from 'react'
import { Card } from '@/components/common/Card'
import { DemoBadge } from '@/components/common/DemoBadge'

interface ChartCardProps {
  title: string
  subtitle?: string
  children: ReactNode
  demo?: boolean
  className?: string
}

export function ChartCard({ title, subtitle, children, demo = true, className }: ChartCardProps) {
  return (
    <Card className={className}>
      <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div>
          <h2 className="text-base font-semibold text-ink">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-ink-muted">{subtitle}</p>}
        </div>
        {demo && <DemoBadge />}
      </div>
      <div className="p-5">{children}</div>
    </Card>
  )
}
