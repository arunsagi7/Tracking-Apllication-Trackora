import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import LiveMonitoringPage from '@/pages/LiveMonitoring/LiveMonitoringPage'
import { screenShareService } from '@/services/screenShareService'
import { useAuthStore } from '@/stores/authStore'
import type { AuthUser } from '@/types/auth'
import type { DirectState, MonitorList, MonitorRow, ShareRequest, ShareSession } from '@/types/screenShare'

vi.mock('@/services/screenShareService', () => ({
  screenShareService: { employees: vi.fn(), request: vi.fn(), startDirect: vi.fn(), get: vi.fn(), viewerToken: vi.fn(), stop: vi.fn(), sessions: vi.fn() },
}))
// The real viewer opens a WebRTC connection; here we only check that it is mounted with the server's token.
vi.mock('@/components/liveMonitoring/LiveViewer', () => ({
  LiveViewer: ({ url, token }: { url: string; token: string }) => <div data-testid="live-viewer">{url}|{token}</div>,
}))

const svc = vi.mocked(screenShareService)

function user(role: AuthUser['role']): AuthUser {
  return { id: 'u', organization_id: 'o', email: 'a@b.c', role, is_active: true, created_at: '', updated_at: '',
    organization: { id: 'o', name: 'Org', slug: 'org' }, employee_id: null, department_id: null }
}

const row = (over: Partial<MonitorRow> = {}): MonitorRow => ({
  employee_id: 'e1', employee_code: 'ENG-001', employee_name: 'Ann Lee', department: 'Engineering',
  attendance_status: 'PRESENT', work_session_status: 'WORKING', online: true, state: 'WORKING',
  request_id: null, request_status: null, end_reason: null, can_request: true, cannot_request_reason: null, ...over,
})

const list = (items: MonitorRow[], configured = true, direct_state: DirectState = 'CONSENT_ONLY', direct_effective_at: string | null = null): MonitorList => ({
  configured, online_count: items.filter((i) => i.online).length, sharing_count: items.filter((i) => i.state === 'SHARING').length, items,
  direct_state, direct_effective_at,
})

const REASON = 'Checking the stuck deployment the employee reported'

const directReq = (status: ShareRequest['status'], end_reason: string | null = null): ShareRequest => ({
  ...req(status, end_reason), mode: 'DIRECT', reason: REASON,
})

const historyRow = (over: Partial<ShareSession> = {}): ShareSession => ({
  id: 'h1', mode: 'DIRECT', status: 'ENDED', organization_id: 'o', employee_id: 'e1', employee_name: 'Ann Lee', employee_code: 'ENG-001',
  department: 'Engineering', requested_by_user_id: 'u', requested_by_name: 'Priya Admin', requested_by_role: 'ADMIN', reason: REASON,
  authorization_reference: 'AUTH-1', policy_version: '2026-12-v4', requested_at: '2026-11-23T09:00:00Z',
  started_at: '2026-11-23T09:00:05Z', ended_at: '2026-11-23T09:02:05Z', end_reason: 'ADMIN_STOPPED', viewers: [], ...over,
})

const req = (status: ShareRequest['status'], end_reason: string | null = null): ShareRequest => ({
  id: 'r1', employee_id: 'e1', status, requested_at: '2026-11-17T09:00:00Z', expires_at: new Date(Date.now() + 120_000).toISOString(),
  responded_at: null, started_at: null, ended_at: null, end_reason,
})

beforeEach(() => {
  vi.resetAllMocks()
  useAuthStore.setState({ user: user('ADMIN') })
  svc.stop.mockResolvedValue(req('ENDED', 'ADMIN_STOPPED'))
  svc.sessions.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 10, pages: 0 })
})
afterEach(() => vi.useRealTimers())

describe('Live Monitoring', () => {
  it('lists employees with their real states and counts, and no placeholder text', async () => {
    svc.employees.mockResolvedValue(list([
      row(),
      row({ employee_id: 'e2', employee_name: 'Bob Rao', state: 'OFFLINE', online: false, can_request: false,
        cannot_request_reason: "The employee's desktop app is offline, so live sharing cannot start" }),
      row({ employee_id: 'e3', employee_name: 'Cara Singh', state: 'SESSION_ENDED', work_session_status: 'ENDED', online: false, can_request: false, cannot_request_reason: 'The work session has ended' }),
    ]))
    render(<LiveMonitoringPage />)
    expect(await screen.findByText('Ann Lee')).toBeInTheDocument()
    expect(screen.getByText('Working')).toBeInTheDocument()
    expect(screen.getByText('Offline')).toBeInTheDocument()
    expect(screen.getByText('Session ended')).toBeInTheDocument()
    expect(screen.getByText(/desktop app is offline, so live sharing cannot start/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /request screen sharing from bob rao/i })).toBeDisabled()
    expect(screen.queryByText(/not available|demo|sample/i)).not.toBeInTheDocument()
  })

  it('says when the server is not configured and disables requests', async () => {
    svc.employees.mockResolvedValue(list([row({ can_request: false, cannot_request_reason: 'Live sharing is not configured on this server' })], false))
    render(<LiveMonitoringPage />)
    expect(await screen.findByText(/not configured on this server yet/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /request screen sharing from ann lee/i })).toBeDisabled()
  })

  it('requests, waits for approval, then shows the live view with a server-issued token, and stops', async () => {
    svc.employees.mockResolvedValue(list([row()]))
    svc.request.mockResolvedValue(req('PENDING'))
    svc.get.mockResolvedValue(req('ACTIVE'))
    svc.viewerToken.mockResolvedValue({ url: 'wss://p.livekit.cloud', token: 'view-only-token', room: 'ss-1', expires_in: 300, request: req('ACTIVE') })
    render(<LiveMonitoringPage />)
    await userEvent.click(await screen.findByRole('button', { name: /request screen sharing from ann lee/i }))
    expect(svc.request).toHaveBeenCalledWith('e1')
    expect(screen.getByTestId('request-status')).toHaveTextContent(/waiting for ann lee to approve/i)
    expect(svc.viewerToken).not.toHaveBeenCalled() // nothing to view before approval
    expect(screen.queryByTestId('live-viewer')).not.toBeInTheDocument()

    await waitFor(() => expect(screen.getByTestId('live-viewer')).toHaveTextContent('wss://p.livekit.cloud|view-only-token'), { timeout: 4000 })
    expect(svc.viewerToken).toHaveBeenCalledWith('r1')

    await userEvent.click(screen.getByRole('button', { name: /stop viewing/i }))
    expect(svc.stop).toHaveBeenCalledWith('r1')
    await waitFor(() => expect(screen.queryByTestId('live-viewer')).not.toBeInTheDocument())
    expect(screen.getByTestId('request-status')).toHaveTextContent('You stopped viewing.')
  })

  it('shows a clear rejection', async () => {
    svc.employees.mockResolvedValue(list([row()]))
    svc.request.mockResolvedValue(req('PENDING'))
    svc.get.mockResolvedValue(req('REJECTED', 'EMPLOYEE_REJECTED'))
    render(<LiveMonitoringPage />)
    await userEvent.click(await screen.findByRole('button', { name: /request screen sharing from ann lee/i }))
    await waitFor(() => expect(screen.getByTestId('request-status')).toHaveTextContent(/request rejected/i), { timeout: 4000 })
    expect(svc.viewerToken).not.toHaveBeenCalled()
  })

  it('shows the server reason when a request is refused', async () => {
    svc.employees.mockResolvedValue(list([row()]))
    const err = Object.assign(new Error('x'), { isAxiosError: true, response: { status: 422, data: { error: { message: 'The employee is on a break' } } } })
    svc.request.mockRejectedValue(err)
    render(<LiveMonitoringPage />)
    await userEvent.click(await screen.findByRole('button', { name: /request screen sharing from ann lee/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The employee is on a break')
  })

  it('ends the view when the page is left', async () => {
    svc.employees.mockResolvedValue(list([row()]))
    svc.request.mockResolvedValue(req('PENDING'))
    svc.get.mockResolvedValue(req('PENDING'))
    const { unmount } = render(<LiveMonitoringPage />)
    await userEvent.click(await screen.findByRole('button', { name: /request screen sharing from ann lee/i }))
    await act(async () => { unmount() })
    expect(svc.stop).toHaveBeenCalledWith('r1')
  })

  it('is closed to employees', () => {
    useAuthStore.setState({ user: user('EMPLOYEE') })
    render(<LiveMonitoringPage />)
    expect(screen.getByText('Access restricted')).toBeInTheDocument()
    expect(svc.employees).not.toHaveBeenCalled()
  })

  describe('direct viewing', () => {
    it('keeps Request and explains why while direct viewing is not authorized', async () => {
      svc.employees.mockResolvedValue(list([row({ direct_can_start: false, direct_unavailable_reason: 'Direct monitoring is not authorized for this organization; send a request instead' })]))
      render(<LiveMonitoringPage />)
      expect(await screen.findByTestId('direct-notice')).toHaveTextContent(/not switched on for your organization yet/i)
      expect(screen.getByRole('button', { name: /request screen sharing from ann lee/i })).toBeEnabled()
      expect(screen.queryByRole('button', { name: /view ann lee's screen/i })).not.toBeInTheDocument()
    })

    it('shows the start date during the notice period and still no View screen', async () => {
      svc.employees.mockResolvedValue(list([row()], true, 'NOTICE_PERIOD', '2026-11-30T09:00:00Z'))
      render(<LiveMonitoringPage />)
      expect(await screen.findByTestId('direct-notice')).toHaveTextContent(/direct viewing starts on .*2026/i)
      expect(screen.queryByRole('button', { name: /view ann lee's screen/i })).not.toBeInTheDocument()
    })

    it('replaces Request with View screen, requires a reason, then shows the live view and stops', async () => {
      svc.employees.mockResolvedValue(list([row({ direct_can_start: true })], true, 'DIRECT_ACTIVE'))
      svc.startDirect.mockResolvedValue(directReq('APPROVED'))
      svc.get.mockResolvedValue(directReq('ACTIVE'))
      svc.viewerToken.mockResolvedValue({ url: 'wss://p.livekit.cloud', token: 'view-only-token', room: 'ss-1', expires_in: 300, request: directReq('ACTIVE') })
      render(<LiveMonitoringPage />)
      expect(screen.queryByTestId('direct-notice')).not.toBeInTheDocument()
      await userEvent.click(await screen.findByRole('button', { name: /view ann lee's screen/i }))
      expect(screen.queryByRole('button', { name: /request screen sharing/i })).not.toBeInTheDocument()

      const dialog = screen.getByRole('dialog', { name: /view ann lee's screen/i })
      expect(dialog).toHaveTextContent(/will see a notice with your name and this reason/i)
      const start = screen.getByRole('button', { name: /start viewing/i })
      expect(start).toBeDisabled()
      await userEvent.type(screen.getByLabelText(/reason for viewing/i), 'too short')
      expect(start).toBeDisabled() // 9 characters: the server needs at least 10
      expect(svc.startDirect).not.toHaveBeenCalled()
      await userEvent.clear(screen.getByLabelText(/reason for viewing/i))
      await userEvent.type(screen.getByLabelText(/reason for viewing/i), `  ${REASON}  `)
      await userEvent.click(start)

      expect(svc.startDirect).toHaveBeenCalledWith('e1', REASON) // trimmed
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.getByTestId('view-reason')).toHaveTextContent(REASON)
      await waitFor(() => expect(screen.getByTestId('live-viewer')).toHaveTextContent('wss://p.livekit.cloud|view-only-token'), { timeout: 4000 })
      expect(svc.viewerToken).toHaveBeenCalledWith('r1')

      svc.stop.mockResolvedValue(directReq('ENDED', 'ADMIN_STOPPED'))
      await userEvent.click(screen.getByRole('button', { name: /stop viewing/i }))
      expect(svc.stop).toHaveBeenCalledWith('r1')
      await waitFor(() => expect(screen.queryByTestId('live-viewer')).not.toBeInTheDocument())
      expect(screen.getByTestId('request-status')).toHaveTextContent('You stopped viewing.')
    })

    it('shows the server refusal in the dialog and asks for no token', async () => {
      svc.employees.mockResolvedValue(list([row({ direct_can_start: true })], true, 'DIRECT_ACTIVE'))
      svc.startDirect.mockRejectedValue(Object.assign(new Error('x'), { isAxiosError: true, response: { status: 422, data: { error: { message: 'The employee is on a break' } } } }))
      render(<LiveMonitoringPage />)
      await userEvent.click(await screen.findByRole('button', { name: /view ann lee's screen/i }))
      await userEvent.type(screen.getByLabelText(/reason for viewing/i), REASON)
      await userEvent.click(screen.getByRole('button', { name: /start viewing/i }))
      expect(await screen.findByRole('alert')).toHaveTextContent('The employee is on a break')
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(svc.viewerToken).not.toHaveBeenCalled()
      expect(screen.queryByTestId('live-viewer')).not.toBeInTheDocument()
    })

    it('disables View screen with the server reason when an employee cannot be viewed', async () => {
      svc.employees.mockResolvedValue(list([row({ state: 'OFFLINE', online: false, direct_can_start: false,
        direct_unavailable_reason: "The employee's desktop app is offline, so live sharing cannot start" })], true, 'DIRECT_ACTIVE'))
      render(<LiveMonitoringPage />)
      expect(await screen.findByRole('button', { name: /view ann lee's screen/i })).toBeDisabled()
      expect(screen.getByText(/desktop app is offline/)).toBeInTheDocument()
    })

    it('tells the viewer when the organization switches direct viewing off mid-view', async () => {
      svc.employees.mockResolvedValue(list([row({ direct_can_start: true })], true, 'DIRECT_ACTIVE'))
      svc.startDirect.mockResolvedValue(directReq('APPROVED'))
      svc.viewerToken.mockResolvedValue({ url: 'wss://p.livekit.cloud', token: 't', room: 'ss-1', expires_in: 300, request: directReq('APPROVED') })
      svc.get.mockResolvedValue(directReq('ENDED', 'AUTHORIZATION_REVOKED'))
      render(<LiveMonitoringPage />)
      await userEvent.click(await screen.findByRole('button', { name: /view ann lee's screen/i }))
      await userEvent.type(screen.getByLabelText(/reason for viewing/i), REASON)
      await userEvent.click(screen.getByRole('button', { name: /start viewing/i }))
      await waitFor(() => expect(screen.getByTestId('request-status')).toHaveTextContent(/switched off for this organization/i), { timeout: 4000 })
      expect(screen.queryByTestId('live-viewer')).not.toBeInTheDocument()
    })

    it('ends a direct view when the page is left', async () => {
      svc.employees.mockResolvedValue(list([row({ direct_can_start: true })], true, 'DIRECT_ACTIVE'))
      svc.startDirect.mockResolvedValue(directReq('APPROVED'))
      svc.get.mockResolvedValue(directReq('APPROVED'))
      svc.viewerToken.mockResolvedValue({ url: 'wss://x', token: 't', room: 'ss-1', expires_in: 300, request: directReq('APPROVED') })
      const { unmount } = render(<LiveMonitoringPage />)
      await userEvent.click(await screen.findByRole('button', { name: /view ann lee's screen/i }))
      await userEvent.type(screen.getByLabelText(/reason for viewing/i), REASON)
      await userEvent.click(screen.getByRole('button', { name: /start viewing/i }))
      await act(async () => { unmount() })
      expect(svc.stop).toHaveBeenCalledWith('r1')
    })
  })

  describe('viewing history', () => {
    it('shows administrators who viewed whom, why, for how long and how it ended', async () => {
      svc.employees.mockResolvedValue(list([row()], true, 'DIRECT_ACTIVE'))
      svc.sessions.mockResolvedValue({ items: [historyRow()], total: 1, page: 1, page_size: 10, pages: 1 })
      render(<LiveMonitoringPage />)
      const history = await screen.findByTestId('viewing-history')
      await waitFor(() => expect(history).toHaveTextContent(REASON))
      expect(history).toHaveTextContent('Priya Admin')
      expect(history).toHaveTextContent('Direct view')
      expect(history).toHaveTextContent('2 min 0 s')
      expect(history).toHaveTextContent('Stopped by the viewer')
      expect(svc.sessions).toHaveBeenCalledWith({ page: 1, page_size: 10 })
    })

    it('says so when nothing has been viewed', async () => {
      svc.employees.mockResolvedValue(list([row()]))
      render(<LiveMonitoringPage />)
      expect(await screen.findByText('No screens have been viewed yet.')).toBeInTheDocument()
    })

    it('is not shown to managers and not requested for them', async () => {
      useAuthStore.setState({ user: user('MANAGER') })
      svc.employees.mockResolvedValue(list([row()], true, 'DIRECT_ACTIVE'))
      render(<LiveMonitoringPage />)
      expect(await screen.findByText('Ann Lee')).toBeInTheDocument()
      expect(screen.queryByTestId('viewing-history')).not.toBeInTheDocument()
      expect(svc.sessions).not.toHaveBeenCalled()
    })
  })
})
