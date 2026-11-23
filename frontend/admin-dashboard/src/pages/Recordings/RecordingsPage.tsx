import { Video } from 'lucide-react'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { PageHeader } from '@/components/common/PageHeader'

export default function RecordingsPage() {
  return (
    <>
      <PageHeader title="Screen Recordings" />
      <Card>
        <EmptyState icon={Video} title="Screen recording is not collected" description="Trackora does not record screens. This is part of the monitoring policy every employee accepts, so there is nothing to browse here." />
      </Card>
    </>
  )
}
