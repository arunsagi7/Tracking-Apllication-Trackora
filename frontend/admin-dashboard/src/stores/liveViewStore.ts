import { create } from 'zustand'
import type { ViewerConnection } from '@/components/liveMonitoring/LiveViewer'
import { screenShareService } from '@/services/screenShareService'
import type { MonitorRow, ShareRequest, ViewerToken } from '@/types/screenShare'
import { toUserMessage } from '@/utils/apiError'

/**
 * The one live view an administrator or manager has open. It lives outside any page, so the view keeps running
 * while the viewer moves around the dashboard, and ends only when they press Stop, the employee stops, the server
 * ends it, or the viewer signs out.
 */
export interface LiveSession {
  employee: MonitorRow
  request: ShareRequest
}

export type ViewerSize = 'mini' | 'large'

const OPEN_STATUSES: ShareRequest['status'][] = ['PENDING', 'APPROVED', 'ACTIVE']

export function isOpenRequest(request: ShareRequest | null | undefined): boolean {
  return Boolean(request && OPEN_STATUSES.includes(request.status))
}

interface LiveViewState {
  session: LiveSession | null
  viewer: ViewerToken | null
  connection: ViewerConnection | null
  error: string | null
  size: ViewerSize
  begin: (employee: MonitorRow, request: ShareRequest) => void
  update: (request: ShareRequest) => void
  setViewer: (viewer: ViewerToken | null) => void
  setConnection: (connection: ViewerConnection | null) => void
  setError: (error: string | null) => void
  setSize: (size: ViewerSize) => void
  stop: () => Promise<void>
}

const INITIAL = { session: null, viewer: null, connection: null, error: null, size: 'large' as ViewerSize }

export const useLiveViewStore = create<LiveViewState>((set, get) => ({
  ...INITIAL,
  begin: (employee, request) => set({ session: { employee, request }, viewer: null, connection: null, error: null, size: 'large' }),
  update: (request) => set((s) => (s.session && s.session.request.id === request.id
    ? { session: { ...s.session, request }, ...(isOpenRequest(request) ? {} : { viewer: null }) }
    : {})),
  setViewer: (viewer) => set({ viewer }),
  setConnection: (connection) => set({ connection }),
  setError: (error) => set({ error }),
  setSize: (size) => set({ size }),
  async stop() {
    const session = get().session
    if (!session || !isOpenRequest(session.request)) return
    set({ error: null })
    try {
      get().update(await screenShareService.stop(session.request.id))
    } catch (e) {
      set({ error: toUserMessage(e) })
    }
    set({ viewer: null })
  },
}))

/** For tests: forget any open view. */
export function resetLiveView(): void {
  useLiveViewStore.setState({ ...INITIAL })
}
