import { MyAttendancePanel } from '@/components/attendance/MyAttendancePanel'
import { PageHeader } from '@/components/common/PageHeader'

export default function MyAttendancePage() {
  return (
    <>
      <PageHeader
        title="My Attendance"
        description="Your work status, hours and attendance history — recorded by the Trackora desktop app, in your organization's time zone."
      />
      <MyAttendancePanel />
    </>
  )
}
