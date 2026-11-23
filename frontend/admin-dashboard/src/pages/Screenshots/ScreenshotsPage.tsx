import { Image } from 'lucide-react'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { PageHeader } from '@/components/common/PageHeader'

export default function ScreenshotsPage() {
  return (
    <>
      <PageHeader title="Screenshots" />
      <Card>
        <EmptyState icon={Image} title="Screenshots are not collected" description="Trackora does not capture screenshots. This is part of the monitoring policy every employee accepts, so there is nothing to browse here." />
      </Card>
    </>
  )
}
