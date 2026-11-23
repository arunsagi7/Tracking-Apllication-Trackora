import { AttendanceDashboard } from '@/components/attendance/AttendanceDashboard'
import { MyAttendancePanel } from '@/components/attendance/MyAttendancePanel'
import { AccessRestricted } from '@/components/common/AccessRestricted'
import { PageHeader } from '@/components/common/PageHeader'
import { useAuthStore } from '@/stores/authStore'
import { attendancePermissions } from '@/utils/attendance'

export default function AttendancePage() {
  const user = useAuthStore((s) => s.user)
  const { hasProfile, canViewOrganization } = attendancePermissions(user)

  return (
    <>
      <PageHeader
        title="Attendance"
        description={canViewOrganization ? 'Clock in and out, and see who is working today.' : 'Clock in and out, take breaks, and review your days.'}
      />
      {hasProfile && <MyAttendancePanel />}
      {canViewOrganization && <AttendanceDashboard />}
      {!hasProfile && !canViewOrganization && (
        <AccessRestricted description="This account has no employee profile, so it has no attendance to record." />
      )}
      {!hasProfile && canViewOrganization && (
        <p className="text-xs text-ink-faint">
          Your administrator account has no employee profile, so the clock-in panel is hidden. Create an employee with a login to try it.
        </p>
      )}
    </>
  )
}
