import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useEffect } from 'react'
import { ProtectedRoute } from '@/components/auth/ProtectedRoute'
import { PublicRoute } from '@/components/auth/PublicRoute'
import { SuperAdminRoute } from '@/components/auth/SuperAdminRoute'
import { EmployeeRoute } from '@/components/auth/EmployeeRoute'
import { GuestRoute } from '@/components/auth/GuestRoute'
import { StaffRoute } from '@/components/auth/StaffRoute'
import { EmployeeLayout } from '@/layouts/EmployeeLayout'
import { GuestLayout } from '@/layouts/GuestLayout'
import { AdminLayout } from '@/layouts/AdminLayout'
import { TaskManagementLayout } from '@/layouts/TaskManagementLayout'
import { VirtualOfficeLayout } from '@/layouts/VirtualOfficeLayout'
import { useAuthStore } from '@/stores/authStore'

const LoginPage = lazy(() => import('@/pages/Authentication/LoginPage'))
const SsoPage = lazy(() => import('@/pages/Authentication/SsoPage'))
const ForgotPasswordPage = lazy(() => import('@/pages/Authentication/ForgotPasswordPage'))
const ResetPasswordPage = lazy(() => import('@/pages/Authentication/ResetPasswordPage'))
const DashboardPage = lazy(() => import('@/pages/Dashboard/DashboardPage'))
const EmployeeOverviewPage = lazy(() => import('@/pages/Employee/OverviewPage'))
const MyAttendancePage = lazy(() => import('@/pages/Employee/MyAttendancePage'))
const MyActivityPage = lazy(() => import('@/pages/Employee/MyActivityPage'))
const MyAppsPage = lazy(() => import('@/pages/Employee/MyAppsPage'))
const MyHistoryPage = lazy(() => import('@/pages/Employee/MyHistoryPage'))
const AuditHistoryPage = lazy(() => import('@/pages/Employee/AuditHistoryPage'))
const MyProfilePage = lazy(() => import('@/pages/Employee/MyProfilePage'))
const OrganizationsPage = lazy(() => import('@/pages/Platform/OrganizationsPage'))
const AddOrganizationPage = lazy(() => import('@/pages/Platform/AddOrganizationPage'))
const OrganizationDetailPage = lazy(() => import('@/pages/Platform/OrganizationDetailPage'))
const LiveMonitoringPage = lazy(() => import('@/pages/LiveMonitoring/LiveMonitoringPage'))
const EmployeesPage = lazy(() => import('@/pages/Employees/EmployeesPage'))
const TalentProfilesPage = lazy(() => import('@/pages/TalentProfiles/TalentProfilesPage'))
const DepartmentsPage = lazy(() => import('@/pages/Departments/DepartmentsPage'))
const EmployeeProfilePage = lazy(() => import('@/pages/Employees/EmployeeProfilePage'))
const ScreenshotsPage = lazy(() => import('@/pages/Screenshots/ScreenshotsPage'))
const RecordingsPage = lazy(() => import('@/pages/Recordings/RecordingsPage'))
const AttendancePage = lazy(() => import('@/pages/Attendance/AttendancePage'))
const ActivityLogsPage = lazy(() => import('@/pages/ActivityLogs/ActivityLogsPage'))
const AnalyticsPage = lazy(() => import('@/pages/Analytics/AnalyticsPage'))
const ReportsPage = lazy(() => import('@/pages/Reports/ReportsPage'))
const SettingsPage = lazy(() => import('@/pages/Settings/SettingsPage'))
const MyLeavePage = lazy(() => import('@/pages/Employee/MyLeavePage'))
const LeavePage = lazy(() => import('@/pages/Leave/LeavePage'))
const MyTasksPage = lazy(() => import('@/pages/Employee/MyTasksPage'))
const TasksPage = lazy(() => import('@/pages/Tasks/TasksPage'))
const TasksDashboardPage = lazy(() => import('@/pages/TaskManagement/TasksDashboardPage'))
const TasksDepartmentsPage = lazy(() => import('@/pages/TaskManagement/TasksDepartmentsPage'))
const TasksTeamAccessPage = lazy(() => import('@/pages/TaskManagement/TasksTeamAccessPage'))
const TaskRequestsPage = lazy(() => import('@/pages/TaskManagement/TaskRequestsPage'))
const KpiPage = lazy(() => import('@/pages/TaskManagement/KpiPage'))
const WorkSchedulePage = lazy(() => import('@/pages/TaskManagement/WorkSchedulePage'))
const TaskReportsPage = lazy(() => import('@/pages/TaskManagement/TaskReportsPage'))
const ProjectsPage = lazy(() => import('@/pages/TaskManagement/ProjectsPage'))
const ProjectBoardPage = lazy(() => import('@/pages/TaskManagement/ProjectBoardPage'))
const CorrectionsPage = lazy(() => import('@/pages/Corrections/CorrectionsPage'))
const RoomsPage = lazy(() => import('@/pages/Rooms/RoomsPage'))
const MeetingRoomPage = lazy(() => import('@/pages/Rooms/MeetingRoomPage'))
const OfficePage = lazy(() => import('@/pages/Rooms/OfficePage'))
const MembersPage = lazy(() => import('@/pages/Rooms/MembersPage'))
const GuestJoinPage = lazy(() => import('@/pages/Rooms/GuestJoinPage'))
const PublicTalentApplicationPage = lazy(() => import('@/pages/TalentProfiles/PublicTalentApplicationPage'))
const RecruitmentLayout = lazy(() => import('@/layouts/RecruitmentLayout').then((m) => ({ default: m.RecruitmentLayout })))
const RecruitmentOverviewPage = lazy(() => import('@/pages/TalentProfiles/RecruitmentOverviewPage'))
const RecruitmentSectionPage = lazy(() => import('@/pages/TalentProfiles/RecruitmentSectionPage'))

export default function App() {
  const initializeAuth = useAuthStore((s) => s.initializeAuth)
  useEffect(() => {
    void initializeAuth()
  }, [initializeAuth])

  return (
    <Suspense fallback={<p className="p-6 text-sm text-ink-muted">Loading…</p>}>
      <>
      <Routes>
        <Route path="/sso" element={<SsoPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/guest/join" element={<GuestJoinPage />} />
        <Route path="/apply/:organizationSlug" element={<PublicTalentApplicationPage />} />
        <Route element={<PublicRoute />}>
          <Route path="/login" element={<LoginPage />} />
        </Route>
        <Route element={<ProtectedRoute />}>
          <Route element={<GuestRoute />}>
            <Route element={<GuestLayout />}>
              <Route path="/guest/rooms" element={<VirtualOfficeLayout />}>
                <Route index element={<OfficePage />} />
              </Route>
              <Route path="/guest/rooms/meet/:id" element={<MeetingRoomPage />} />
              <Route path="/guest/*" element={<Navigate to="/guest/rooms" replace />} />
            </Route>
          </Route>
          <Route element={<EmployeeRoute />}>
            <Route element={<EmployeeLayout />}>
              <Route path="/me/employees" element={<EmployeesPage />} />
              <Route path="/me/employees/:id" element={<EmployeeProfilePage />} />
              <Route path="/me" element={<EmployeeOverviewPage />} />
              <Route path="/me/attendance" element={<MyAttendancePage />} />
              <Route path="/me/leave" element={<MyLeavePage />} />
              <Route path="/me/task-dashboard" element={<TasksDashboardPage />} />
              <Route path="/me/tasks" element={<MyTasksPage />} />
              <Route path="/me/task-requests" element={<TaskRequestsPage />} />
              <Route path="/me/departments" element={<TasksDepartmentsPage />} />
              <Route path="/me/departments/board" element={<ProjectBoardPage />} />
              <Route path="/me/team-tasks" element={<Navigate to="/me/departments" replace />} />
              <Route path="/me/activity" element={<MyActivityPage />} />
              <Route path="/me/apps" element={<MyAppsPage />} />
              <Route path="/me/history" element={<MyHistoryPage />} />
              <Route path="/me/kpi" element={<KpiPage />} />
              <Route path="/me/audit-history" element={<AuditHistoryPage />} />
              <Route path="/me/profile" element={<MyProfilePage />} />
              <Route path="/me/rooms" element={<VirtualOfficeLayout />}>
                <Route index element={<OfficePage />} />
                <Route path="list" element={<RoomsPage />} />
                <Route path="members" element={<MembersPage />} />
              </Route>
              <Route path="/me/rooms/meet/:id" element={<MeetingRoomPage />} />
              <Route path="/me/*" element={<Navigate to="/me" replace />} />
            </Route>
          </Route>
          <Route element={<StaffRoute />}>
        <Route element={<AdminLayout />}>
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route element={<SuperAdminRoute />}>
            <Route path="/platform/organizations" element={<OrganizationsPage />} />
            <Route path="/platform/organizations/new" element={<AddOrganizationPage />} />
            <Route path="/platform/organizations/:id" element={<OrganizationDetailPage />} />
          </Route>
          <Route path="/live-monitoring" element={<LiveMonitoringPage />} />
          <Route path="/employees" element={<EmployeesPage />} />
          <Route path="/talent-profiles" element={<Navigate to="/job-applications/applications" replace />} />
          <Route path="/job-applications" element={<RecruitmentLayout />}>
            <Route index element={<RecruitmentOverviewPage />} />
            <Route path="applications" element={<TalentProfilesPage />} />
            <Route path="openings" element={<RecruitmentSectionPage />} />
            <Route path="pipeline" element={<RecruitmentSectionPage />} />
            <Route path="interviews" element={<RecruitmentSectionPage />} />
            <Route path="assessments" element={<RecruitmentSectionPage />} />
            <Route path="offers" element={<RecruitmentSectionPage />} />
            <Route path="onboarding" element={<RecruitmentSectionPage />} />
            <Route path="discovery" element={<RecruitmentSectionPage />} />
            <Route path="talent-pool" element={<RecruitmentSectionPage />} />
            <Route path="analytics" element={<RecruitmentSectionPage />} />
            <Route path="settings" element={<RecruitmentSectionPage />} />
          </Route>
          <Route path="/employees/:id" element={<EmployeeProfilePage />} />
          <Route path="/departments" element={<DepartmentsPage />} />
          <Route path="/screenshots" element={<ScreenshotsPage />} />
          <Route path="/recordings" element={<RecordingsPage />} />
          <Route path="/attendance" element={<AttendancePage />} />
          <Route path="/leave" element={<LeavePage />} />
          <Route path="/tasks" element={<TaskManagementLayout />}>
            <Route index element={<TasksDashboardPage />} />
            <Route path="my" element={<MyTasksPage />} />
            <Route path="departments" element={<TasksDepartmentsPage />} />
            <Route path="reports" element={<TaskReportsPage />} />
            <Route path="kpi" element={<KpiPage />} />
            <Route path="work-schedule" element={<WorkSchedulePage />} />
            <Route path="audit-history" element={<AuditHistoryPage adminMode />} />
            <Route path="team-access" element={<TasksTeamAccessPage />} />
            <Route path="list" element={<TasksPage />} />
            <Route path="requests" element={<TaskRequestsPage />} />
            <Route path="team" element={<TasksPage teamMode />} />
            <Route path="projects" element={<ProjectsPage />} />
            <Route path="projects/board" element={<ProjectBoardPage />} />
          </Route>
          <Route path="/corrections" element={<CorrectionsPage />} />
          <Route path="/rooms" element={<VirtualOfficeLayout />}>
            <Route index element={<OfficePage />} />
            <Route path="list" element={<RoomsPage />} />
            <Route path="members" element={<MembersPage />} />
          </Route>
          <Route path="/rooms/meet/:id" element={<MeetingRoomPage />} />
          <Route path="/activity-logs" element={<ActivityLogsPage />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Route>
          </Route>
        </Route>
      </Routes>
      </>
    </Suspense>
  )
}
