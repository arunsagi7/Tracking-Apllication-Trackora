import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useEffect } from 'react'
import { ProtectedRoute } from '@/components/auth/ProtectedRoute'
import { PublicRoute } from '@/components/auth/PublicRoute'
import { AdminLayout } from '@/layouts/AdminLayout'
import { useAuthStore } from '@/stores/authStore'

const LoginPage = lazy(() => import('@/pages/Authentication/LoginPage'))
const DashboardPage = lazy(() => import('@/pages/Dashboard/DashboardPage'))
const LiveMonitoringPage = lazy(() => import('@/pages/LiveMonitoring/LiveMonitoringPage'))
const EmployeesPage = lazy(() => import('@/pages/Employees/EmployeesPage'))
const DepartmentsPage = lazy(() => import('@/pages/Departments/DepartmentsPage'))
const EmployeeProfilePage = lazy(() => import('@/pages/Employees/EmployeeProfilePage'))
const ScreenshotsPage = lazy(() => import('@/pages/Screenshots/ScreenshotsPage'))
const RecordingsPage = lazy(() => import('@/pages/Recordings/RecordingsPage'))
const AttendancePage = lazy(() => import('@/pages/Attendance/AttendancePage'))
const ActivityLogsPage = lazy(() => import('@/pages/ActivityLogs/ActivityLogsPage'))
const AnalyticsPage = lazy(() => import('@/pages/Analytics/AnalyticsPage'))
const ReportsPage = lazy(() => import('@/pages/Reports/ReportsPage'))
const SettingsPage = lazy(() => import('@/pages/Settings/SettingsPage'))

export default function App() {
  const initializeAuth = useAuthStore((s) => s.initializeAuth)
  useEffect(() => {
    void initializeAuth()
  }, [initializeAuth])

  return (
    <Suspense fallback={<p className="p-6 text-sm text-ink-muted">Loading…</p>}>
      <Routes>
        <Route element={<PublicRoute />}>
          <Route path="/login" element={<LoginPage />} />
        </Route>
        <Route element={<ProtectedRoute />}>
        <Route element={<AdminLayout />}>
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/live-monitoring" element={<LiveMonitoringPage />} />
          <Route path="/employees" element={<EmployeesPage />} />
          <Route path="/employees/:id" element={<EmployeeProfilePage />} />
          <Route path="/departments" element={<DepartmentsPage />} />
          <Route path="/screenshots" element={<ScreenshotsPage />} />
          <Route path="/recordings" element={<RecordingsPage />} />
          <Route path="/attendance" element={<AttendancePage />} />
          <Route path="/activity-logs" element={<ActivityLogsPage />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Route>
        </Route>
      </Routes>
    </Suspense>
  )
}
