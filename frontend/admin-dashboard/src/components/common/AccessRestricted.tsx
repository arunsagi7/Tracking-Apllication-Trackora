import { Lock } from 'lucide-react'
import type { ReactNode } from 'react'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'

export function AccessRestricted({ description, children }: { description: string; children?: ReactNode }) {
  return (
    <Card>
      <EmptyState icon={Lock} title="Access restricted" description={description} />
      {children && <div className="flex justify-center pb-10">{children}</div>}
    </Card>
  )
}
