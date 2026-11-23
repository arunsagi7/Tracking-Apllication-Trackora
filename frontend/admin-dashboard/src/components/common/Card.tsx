import type { ReactNode } from 'react'
import { cn } from '@/utils/cn'

interface CardProps {
  children: ReactNode
  className?: string
  'data-testid'?: string
}

export function Card({ children, className, 'data-testid': testId }: CardProps) {
  return (
    <section data-testid={testId} className={cn('rounded-2xl border border-line bg-white shadow-card', className)}>
      {children}
    </section>
  )
}
