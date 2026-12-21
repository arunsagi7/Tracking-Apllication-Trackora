import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Track } from 'livekit-client'
import MembersPage from '@/pages/Rooms/MembersPage'
import MeetingRoomPage from '@/pages/Rooms/MeetingRoomPage'
import OfficePage from '@/pages/Rooms/OfficePage'
import RoomsPage from '@/pages/Rooms/RoomsPage'
import { CosmosCallSection } from '@/components/virtualOffice/CosmosCallSection'
import { RoomChatSidebar } from '@/components/virtualOffice/RoomChatSidebar'
import { CosmosPipCard } from '@/components/virtualOffice/CosmosPipCard'
import { presenceService } from '@/services/presenceService'
import { roomService } from '@/services/roomService'
import { useAuthStore } from '@/stores/authStore'

let fakeLiveKitRoomFactory: (() => unknown) | null = null

vi.mock('livekit-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('livekit-client')>()
  return {
    ...actual,
    Room: class extends actual.Room {
      constructor(...args: ConstructorParameters<typeof actual.Room>) {
        super(...args)
        if (fakeLiveKitRoomFactory) {
          return fakeLiveKitRoomFactory() as InstanceType<typeof actual.Room>
        }
      }
    },
  }
})

vi.mock('@/services/roomService', () => ({
  roomService: {
    list: vi.fn(),
    create: vi.fn(),
    remove: vi.fn(),
    contacts: vi.fn(),
    directMessages: vi.fn(),
    sendDirect: vi.fn(),
    messages: vi.fn(),
    sendMessage: vi.fn(),
    token: vi.fn(),
    end: vi.fn(),
    moderate: vi.fn(),
    locks: vi.fn(),
    toggleLock: vi.fn(),
    knock: vi.fn(),
    respondKnock: vi.fn(),
    createGuestInvite: vi.fn(),
    validateGuestInvite: vi.fn(),
    joinGuestInvite: vi.fn(),
    guestAccessStatus: vi.fn(),
    requestGuestAccess: vi.fn(),
    pendingGuestAccess: vi.fn(),
    respondGuestAccess: vi.fn(),
    joinStatus: vi.fn(),
    requestJoin: vi.fn(),
    incomingJoinRequests: vi.fn(),
    respondJoinRequest: vi.fn(),
  },
}))

vi.mock('@/services/presenceService', () => ({
  presenceService: {
    list: vi.fn(),
    update: vi.fn(),
    visit: vi.fn(),
  },
}))

const roomsMock = vi.mocked(roomService)
const presenceMock = vi.mocked(presenceService)

beforeEach(() => {
  vi.resetAllMocks()
  useAuthStore.setState({
    user: {
      id: 'u-admin',
      organization_id: 'org-1',
      email: 'admin@trackora.test',
      role: 'ADMIN',
      is_active: true,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      organization: { id: 'org-1', name: 'Trackora HQ', slug: 'trackora-hq' },
      employee_id: null,
      department_id: null,
    },
    organization: { id: 'org-1', name: 'Trackora HQ', slug: 'trackora-hq' },
    status: 'authenticated',
  })
  roomsMock.list.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 100, pages: 1 })
  roomsMock.create.mockResolvedValue({
    id: 'r-main',
    organization_id: 'org-1',
    name: 'Main Office',
    type: 'TEMPORARY',
    capacity: 50,
    description: 'Virtual office shared space',
    created_by_user_id: 'u-admin',
    scheduled_at: null,
    created_at: '2026-12-02T10:00:00Z',
    updated_at: '2026-12-02T10:00:00Z',
  })
  roomsMock.contacts.mockResolvedValue([
    { user_id: 'u-2', name: 'Charu Latha', email: 'charu@trackora.test', role: 'EMPLOYEE' },
  ])
  roomsMock.directMessages.mockResolvedValue([])
  roomsMock.messages.mockResolvedValue([])
  roomsMock.token.mockResolvedValue({
    token: '',
    server_url: '',
    room_name: 'Main Office',
    participant_identity: 'u-admin',
  })
  roomsMock.locks.mockResolvedValue({ locks: [], incoming_knocks: [], my_knocks: [] })
  roomsMock.toggleLock.mockResolvedValue({
    room_name: 'Cabin 1',
    is_locked: true,
    locked_by_user_id: 'u-admin',
    locked_by_name: 'Admin',
    locked_at: '2026-12-02T12:00:00Z',
  })
  roomsMock.knock.mockResolvedValue({
    id: 'k-1',
    room_name: 'Cabin 1',
    requester_user_id: 'u-admin',
    requester_name: 'Admin',
    status: 'PENDING',
    responded_by_user_id: null,
    responded_at: null,
    created_at: '2026-12-02T12:00:00Z',
  })
  roomsMock.respondKnock.mockResolvedValue({
    id: 'k-1',
    room_name: 'Cabin 1',
    requester_user_id: 'u-2',
    requester_name: 'Charu Latha',
    status: 'DECLINED',
    responded_by_user_id: 'u-admin',
    responded_at: '2026-12-02T12:00:05Z',
    created_at: '2026-12-02T12:00:00Z',
  })
  roomsMock.createGuestInvite.mockResolvedValue({
    token: 'inv-tok',
    room_id: 'cabin-1',
    room_name: 'Cabin 1',
    organization_name: 'Trackora HQ',
  })
  roomsMock.guestAccessStatus.mockResolvedValue({
    role: 'ADMIN',
    is_guest: false,
    access_mode: 'all_offices',
    allowed_rooms: [],
    latest_request: null,
  })
  roomsMock.requestGuestAccess.mockResolvedValue({
    id: 'ga-1',
    guest_user_id: 'u-guest',
    guest_name: 'Client Priya',
    requested_room: 'cabin-2',
    requested_room_name: 'Cabin 2',
    status: 'pending',
    responded_by_user_id: null,
    responded_at: null,
    created_at: '2026-12-02T12:00:00Z',
  })
  roomsMock.pendingGuestAccess.mockResolvedValue([])
  roomsMock.respondGuestAccess.mockResolvedValue({
    status: 'approved_room',
    action: 'approve_room',
    guest_name: 'Client Priya',
    requested_room: 'cabin-2',
    requested_room_name: 'Cabin 2',
    access_mode: 'specific_room',
    allowed_rooms: ['cabin-1', 'cabin-2'],
  })
  roomsMock.incomingJoinRequests.mockResolvedValue([])
  roomsMock.joinStatus.mockResolvedValue({
    room_id: 'r-main',
    room_name: 'Main Office',
    is_restricted: false,
    can_join: true,
    created_by_name: 'Admin',
    request: null,
  })
  roomsMock.requestJoin.mockResolvedValue({
    id: 'rj-1',
    room_id: 'r-1',
    room_name: 'Tech Team Weekly',
    requester_user_id: 'u-2',
    requester_name: 'Charu Latha',
    requester_email: 'charu@trackora.test',
    requester_department: 'Sales',
    status: 'PENDING',
    responded_by_user_id: null,
    responded_at: null,
    created_at: '2026-12-17T13:00:00Z',
  })
  roomsMock.respondJoinRequest.mockResolvedValue({
    id: 'rj-1',
    room_id: 'r-1',
    room_name: 'Tech Team Weekly',
    requester_user_id: 'u-2',
    requester_name: 'Charu Latha',
    requester_email: 'charu@trackora.test',
    requester_department: 'Sales',
    status: 'APPROVED',
    responded_by_user_id: 'u-admin',
    responded_at: '2026-12-17T13:01:00Z',
    created_at: '2026-12-17T13:00:00Z',
  })
  presenceMock.list.mockResolvedValue([
    {
      user_id: 'u-2',
      user_name: 'Charu Latha',
      user_email: 'charu@trackora.test',
      user_role: 'EMPLOYEE',
      status: 'ONLINE',
      current_desk: 'Cabin 1',
      x: 270,
      y: 440,
      is_camera_on: false,
      is_muted: true,
      updated_at: '2026-12-02T12:00:00Z',
    },
  ])
  presenceMock.update.mockResolvedValue({
    user_id: 'u-admin',
    user_name: 'Admin',
    user_email: 'admin@trackora.test',
    user_role: 'ADMIN',
    status: 'ONLINE',
    current_desk: 'Reception Area',
    x: 270,
    y: 725,
    is_camera_on: false,
    is_muted: true,
    updated_at: '2026-12-02T12:00:00Z',
  })
})

/** Clicks the office floor at floor coordinates (jsdom has no layout, so the floor's size is supplied). */
function clickFloorAt(container: HTMLElement, x: number, y: number) {
  const floor = container.querySelector<HTMLDivElement>('div[style*="width: 1360px"]')
  if (!floor) throw new Error('office floor not found')
  floor.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1360, height: 880, right: 1360, bottom: 880, x: 0, y: 0, toJSON: () => ({}) })
  fireEvent.click(floor, { clientX: x, clientY: y })
}

describe('Coming to you', () => {
  it('tells the colleague at the spot you click that you are coming', async () => {
    presenceMock.visit.mockResolvedValue({ notified: 1 })
    const { container } = render(<MemoryRouter><OfficePage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('Charu Latha')).toBeInTheDocument())
    clickFloorAt(container, 280, 450)   // next to Charu (270, 440)
    await waitFor(() => expect(presenceMock.visit).toHaveBeenCalledWith(['u-2']))
  })

  it('asks before turning the camera on when a colleague comes near (never switches it on by itself)', async () => {
    const getUserMedia = vi.fn().mockRejectedValue(new Error('not in tests'))
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } })
    presenceMock.visit.mockResolvedValue({ notified: 1 })
    const { container } = render(<MemoryRouter><OfficePage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('Charu Latha')).toBeInTheDocument())
    clickFloorAt(container, 280, 450)
    const prompt = await screen.findByRole('dialog', { name: 'Turn on camera?' })
    expect(prompt).toHaveTextContent(/Charu Latha is near you/)
    expect(getUserMedia).not.toHaveBeenCalled()
    await userEvent.click(within(prompt).getByRole('button', { name: 'Turn on camera' }))
    await waitFor(() => expect(getUserMedia).toHaveBeenCalled())
  })

  it('tells nobody when you walk to an empty spot', async () => {
    const { container } = render(<MemoryRouter><OfficePage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText('Charu Latha')).toBeInTheDocument())
    clickFloorAt(container, 1200, 150)
    await new Promise((r) => setTimeout(r, 50))
    expect(presenceMock.visit).not.toHaveBeenCalled()
  })
})

describe('Cosmos Virtual Office', () => {
  it('renders Cosmos Office header, rooms sidebar, floor zones, and switches to Call mode', async () => {
    render(
      <MemoryRouter>
        <OfficePage />
      </MemoryRouter>,
    )

    expect(screen.getByText('Trackora HQ')).toBeInTheDocument()
    expect(screen.getAllByText('War Room').length).toBeGreaterThanOrEqual(2)
    expect(screen.queryByRole('button', { name: /Start New Call/i })).not.toBeInTheDocument()
    expect(screen.getByText('Desk 1')).toBeInTheDocument()
    expect(screen.getByText('# announcements')).toBeInTheDocument()

    await waitFor(() => expect(screen.getByText('Charu Latha')).toBeInTheDocument())

    await userEvent.click(screen.getByRole('button', { name: 'Call' }))
    expect(screen.getAllByText(/Admin/i).length).toBeGreaterThan(0)

    await userEvent.click(screen.getByRole('button', { name: 'Chat' }))
    expect(screen.getByText('Room chat')).toBeInTheDocument()
  })

  it('opens direct messages drawer from Space mode dock', async () => {
    render(
      <MemoryRouter>
        <OfficePage />
      </MemoryRouter>,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Chat' }))
    expect(await screen.findByText('Office Messages')).toBeInTheDocument()
  })

  it('renders Rooms Directory and Members directory cleanly', async () => {
    roomsMock.list.mockResolvedValue({
      items: [
        {
          id: 'r-1',
          organization_id: 'org-1',
          name: 'All-Hands Auditorium',
          type: 'PERMANENT',
          capacity: 50,
          description: 'Main town hall',
          created_by_user_id: 'u-admin',
          scheduled_at: null,
          created_at: '2026-12-02T10:00:00Z',
          updated_at: '2026-12-02T10:00:00Z',
        },
      ],
      total: 1,
      page: 1,
      page_size: 100,
      pages: 1,
    })

    const { unmount } = render(
      <MemoryRouter>
        <RoomsPage />
      </MemoryRouter>,
    )
    expect(await screen.findByText('All-Hands Auditorium')).toBeInTheDocument()
    unmount()

    render(
      <MemoryRouter>
        <MembersPage />
      </MemoryRouter>,
    )
    expect(await screen.findByText('Charu Latha')).toBeInTheDocument()
    expect(screen.getByText('Cabin 1')).toBeInTheDocument()
  })

  it('auto-creates Main Office room when empty, hides OFFLINE avatars on floor, and marks OFFLINE on Leave', async () => {
    presenceMock.list.mockResolvedValue([
      {
        user_id: 'u-2',
        user_name: 'Charu Latha',
        user_email: 'charu@trackora.test',
        user_role: 'EMPLOYEE',
        status: 'ONLINE',
        current_desk: 'Cabin 1',
        x: 270,
        y: 440,
        is_camera_on: false,
        is_muted: true,
        updated_at: '2026-12-02T12:00:00Z',
      },
      {
        user_id: 'u-3',
        user_name: 'Offline User',
        user_email: 'offline@trackora.test',
        user_role: 'EMPLOYEE',
        status: 'OFFLINE',
        current_desk: 'Reception Area',
        x: 320,
        y: 720,
        is_camera_on: false,
        is_muted: true,
        updated_at: '2026-12-02T12:00:00Z',
      },
    ])

    render(
      <MemoryRouter>
        <OfficePage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Charu Latha')).toBeInTheDocument()
    expect(screen.queryByText('Offline User')).not.toBeInTheDocument()
    await waitFor(() =>
      expect(roomsMock.create).toHaveBeenCalledWith({
        name: 'Main Office',
        type: 'TEMPORARY',
        capacity: 50,
        description: 'Virtual office shared space',
      }),
    )

    await userEvent.click(screen.getByRole('button', { name: 'Leave' }))
    expect(presenceMock.update).toHaveBeenCalledWith({
      status: 'OFFLINE',
      is_camera_on: false,
      is_muted: true,
    })
  })

  it('auto-creates channel room when sending message in # announcements', async () => {
    roomsMock.create.mockImplementation(async (input) => ({
      id: input.name === '# announcements' ? 'r-ann' : 'r-main',
      organization_id: 'org-1',
      name: input.name,
      type: input.type ?? 'TEMPORARY',
      capacity: input.capacity ?? 20,
      description: input.description ?? '',
      created_by_user_id: 'u-admin',
      scheduled_at: null,
      created_at: '2026-12-02T10:00:00Z',
      updated_at: '2026-12-02T10:00:00Z',
    }))
    roomsMock.sendMessage.mockResolvedValue({
      id: 'm-1',
      room_id: 'r-ann',
      sender_user_id: 'u-admin',
      sender_name: 'Admin',
      recipient_user_id: null,
      text: 'Hello everyone',
      is_direct: false,
      created_at: '2026-12-02T12:00:00Z',
    })

    render(
      <MemoryRouter>
        <OfficePage />
      </MemoryRouter>,
    )

    await userEvent.click(screen.getByRole('button', { name: '# announcements' }))
    await waitFor(() =>
      expect(roomsMock.create).toHaveBeenCalledWith(
        expect.objectContaining({ name: '# announcements', type: 'TEMPORARY' }),
      ),
    )

    const textbox = document.querySelector('[contenteditable="true"]') as HTMLElement
    expect(textbox).toBeTruthy()
    textbox.innerText = 'Hello everyone'
    textbox.innerHTML = 'Hello everyone'
    fireEvent.input(textbox)
    await userEvent.click(screen.getByTitle('Send message'))

    await waitFor(() =>
      expect(roomsMock.sendMessage).toHaveBeenCalledWith('r-ann', 'Hello everyone'),
    )
  })

  it('supports Lock & Knock flow: blocks locked entry, sends knock, and shows owner-only incoming knock banner', async () => {
    roomsMock.locks.mockResolvedValue({
      locks: [
        {
          room_name: 'Cabin 2',
          is_locked: true,
          locked_by_user_id: 'u-2',
          locked_by_name: 'Charu Latha',
          locked_at: '2026-12-02T12:00:00Z',
        },
      ],
      incoming_knocks: [
        {
          id: 'k-in-1',
          room_name: 'Cabin 1',
          requester_user_id: 'u-3',
          requester_name: 'Pradeep',
          status: 'PENDING',
          responded_by_user_id: null,
          responded_at: null,
          created_at: '2026-12-02T12:00:00Z',
        },
      ],
      my_knocks: [],
    })

    render(
      <MemoryRouter>
        <OfficePage />
      </MemoryRouter>,
    )

    // Owner receives Someone is Knocking banner and can Decline
    const banner = await screen.findByRole('dialog', { name: 'Someone is Knocking' })
    expect(banner).toHaveTextContent(/Pradeep wants to enter Cabin 1/)
    await userEvent.click(within(banner).getByRole('button', { name: 'Decline' }))
    await waitFor(() => expect(roomsMock.respondKnock).toHaveBeenCalledWith('k-in-1', 'decline'))

    // Clicking locked Cabin 2 opens Knock modal instead of walking in
    const cabin2 = screen.getAllByRole('button', { name: /Cabin 2/i })[0]
    await userEvent.click(cabin2)
    const knockModal = await screen.findByRole('dialog', { name: 'Cabin 2 is locked' })
    await userEvent.click(within(knockModal).getByRole('button', { name: 'Knock to Enter' }))
    await waitFor(() => expect(roomsMock.knock).toHaveBeenCalledWith('Cabin 2'))
  })

  it('hides cabin lock and incoming knock controls from Employees while still allowing them to knock', async () => {
    presenceMock.visit.mockResolvedValue({ notified: 0 })
    useAuthStore.setState({
      user: {
        id: 'u-emp',
        organization_id: 'org-1',
        email: 'emp@trackora.test',
        role: 'EMPLOYEE',
        is_active: true,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
        organization: { id: 'org-1', name: 'Trackora HQ', slug: 'trackora-hq' },
        employee_id: null,
        department_id: null,
      },
    })
    roomsMock.locks.mockResolvedValue({
      locks: [
        {
          room_name: 'Cabin 2',
          is_locked: true,
          locked_by_user_id: 'u-tl',
          locked_by_name: 'Yogesh TL',
          locked_at: '2026-12-02T12:00:00Z',
        },
      ],
      incoming_knocks: [
        {
          id: 'k-hidden',
          room_name: 'Cabin 1',
          requester_user_id: 'u-3',
          requester_name: 'Pradeep',
          status: 'PENDING',
          responded_by_user_id: null,
          responded_at: null,
          created_at: '2026-12-02T12:00:00Z',
        },
      ],
      my_knocks: [],
    })

    render(
      <MemoryRouter>
        <OfficePage />
      </MemoryRouter>,
    )

    // Employee enters unlocked Cabin 1 -> no Lock button and no incoming knock banner
    const cabin1 = await screen.findByTitle('Click to enter Cabin 1')
    await userEvent.click(cabin1)
    expect(screen.queryByRole('button', { name: /Lock Cabin 1/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Someone is Knocking' })).not.toBeInTheDocument()

    // Employee clicking locked Cabin 2 can still knock for TL/Admin approval
    const cabin2 = screen.getByTitle(/Cabin 2 is locked by Yogesh TL/i)
    await userEvent.click(cabin2)
    expect(await screen.findByRole('dialog', { name: 'Cabin 2 is locked' })).toBeInTheDocument()
  })

  it('shows cabin lock and incoming knock controls for Team Leads', async () => {
    presenceMock.visit.mockResolvedValue({ notified: 0 })
    useAuthStore.setState({
      user: {
        id: 'u-tl',
        organization_id: 'org-1',
        email: 'tl@trackora.test',
        role: 'TEAM_LEAD',
        is_active: true,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
        organization: { id: 'org-1', name: 'Trackora HQ', slug: 'trackora-hq' },
        employee_id: null,
        department_id: null,
      },
    })
    roomsMock.locks.mockResolvedValue({
      locks: [],
      incoming_knocks: [
        {
          id: 'k-tl-1',
          room_name: 'Cabin 1',
          requester_user_id: 'u-3',
          requester_name: 'Pradeep',
          status: 'PENDING',
          responded_by_user_id: null,
          responded_at: null,
          created_at: '2026-12-02T12:00:00Z',
        },
      ],
      my_knocks: [],
    })

    render(
      <MemoryRouter>
        <OfficePage />
      </MemoryRouter>,
    )

    const cabin1ForTl = await screen.findByTitle('Click to enter Cabin 1')
    await userEvent.click(cabin1ForTl)
    expect(await screen.findByRole('button', { name: /Lock Cabin 1/i })).toBeInTheDocument()
    expect(await screen.findByRole('dialog', { name: 'Someone is Knocking' })).toBeInTheDocument()
  })

  it('removes Link toolbar button and renders link-type text as links plus lists and code cleanly', () => {
    render(
      <RoomChatSidebar
        roomName="Meeting Room 1"
        messages={[
          {
            id: 'm-1',
            room_id: 'r-1',
            sender_user_id: 'u-1',
            sender_name: 'Charulatha',
            recipient_user_id: null,
            text: 'Check http://localhost:5173/rooms and google.com please',
            is_direct: false,
            created_at: '2026-12-15T12:00:00Z',
          },
          {
            id: 'm-2',
            room_id: 'r-1',
            sender_user_id: 'u-1',
            sender_name: 'Charulatha',
            recipient_user_id: null,
            text: 'Plain text stays normal',
            is_direct: false,
            created_at: '2026-12-15T12:01:00Z',
          },
          {
            id: 'm-3',
            room_id: 'r-1',
            sender_user_id: 'u-1',
            sender_name: 'Charulatha',
            recipient_user_id: null,
            text: '<ul><li>First bullet</li><li>Second bullet</li></ul><ol><li>First num</li></ol><font face="monospace">dfdfdf</font>',
            is_direct: false,
            created_at: '2026-12-15T12:02:00Z',
          },
        ]}
        sending={false}
        onSendMessage={vi.fn().mockResolvedValue(undefined)}
        onClose={vi.fn()}
        onEnableNotifications={vi.fn()}
        onPreviewImage={vi.fn()}
      />,
    )

    expect(screen.queryByTitle('Link')).not.toBeInTheDocument()
    const localhostLink = screen.getByRole('link', { name: 'http://localhost:5173/rooms' })
    expect(localhostLink).toHaveAttribute('href', 'http://localhost:5173/rooms')
    const domainLink = screen.getByRole('link', { name: 'google.com' })
    expect(domainLink).toHaveAttribute('href', 'https://google.com')
    expect(screen.queryByRole('link', { name: /Plain text/i })).not.toBeInTheDocument()
    expect(screen.getByText('First bullet')).toBeInTheDocument()
    expect(screen.getByText('First num')).toBeInTheDocument()
    expect(screen.getByText('dfdfdf')).toBeInTheDocument()
  })

  it('creates separate list items on Shift+Enter and renders multi-image chat gallery messages', async () => {
    const onSendMessage = vi.fn().mockResolvedValue(undefined)
    const onPreviewImage = vi.fn()
    render(
      <RoomChatSidebar
        roomName="Desk 6"
        messages={[
          {
            id: 'm-multi',
            room_id: 'r-1',
            sender_user_id: 'u-1',
            sender_name: 'Sakthi',
            recipient_user_id: null,
            text: JSON.stringify({
              __cosmos_file__: true,
              text: 'Two screenshots',
              files: [
                { name: 'one.jpg', sizeStr: '20 KB', sizeBytes: 20480, type: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,AAA' },
                { name: 'two.jpg', sizeStr: '30 KB', sizeBytes: 30720, type: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,BBB' },
              ],
            }),
            is_direct: false,
            created_at: '2026-12-17T05:25:00Z',
          },
        ]}
        sending={false}
        onSendMessage={onSendMessage}
        onClose={vi.fn()}
        onEnableNotifications={vi.fn()}
        onPreviewImage={onPreviewImage}
      />,
    )

    // Multi-image gallery renders both images and passes full gallery on click
    const imgOne = screen.getByAltText('one.jpg')
    const imgTwo = screen.getByAltText('two.jpg')
    expect(imgOne).toBeInTheDocument()
    expect(imgTwo).toBeInTheDocument()
    await userEvent.click(imgTwo)
    expect(onPreviewImage).toHaveBeenCalledWith(
      'data:image/jpeg;base64,BBB',
      [
        { url: 'data:image/jpeg;base64,AAA', name: 'one.jpg' },
        { url: 'data:image/jpeg;base64,BBB', name: 'two.jpg' },
      ],
      1,
    )

    // Shift+Enter inside a <li> creates a second <li> in the same list instead of collapsing lines
    const editor = document.querySelector('[contenteditable="true"]') as HTMLElement
    editor.innerHTML = '<ul><li>First item</li></ul>'
    const liText = editor.querySelector('li')!.firstChild!
    const range = document.createRange()
    range.setStart(liText, 'First item'.length)
    range.collapse(true)
    const sel = window.getSelection()!
    sel.removeAllRanges()
    sel.addRange(range)

    fireEvent.keyDown(editor, { key: 'Enter', shiftKey: true })
    expect(editor.querySelectorAll('ul > li')).toHaveLength(2)
  })

  it('supports Option A Guest room restrictions and Team Lead approval flow', async () => {
    // 1. Admin / Team Lead sees pending guest request and can Approve This Room
    useAuthStore.setState({
      user: {
        id: 'u-tl',
        organization_id: 'org-1',
        email: 'tl@trackora.test',
        role: 'TEAM_LEAD',
        is_active: true,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
        organization: { id: 'org-1', name: 'Trackora HQ', slug: 'trackora-hq' },
        employee_id: null,
        department_id: null,
      },
      organization: { id: 'org-1', name: 'Trackora HQ', slug: 'trackora-hq' },
      status: 'authenticated',
    })
    roomsMock.pendingGuestAccess.mockResolvedValue([
      {
        id: 'req-guest-1',
        guest_user_id: 'u-guest',
        guest_name: 'Client Priya',
        requested_room: 'cabin-2',
        requested_room_name: 'Cabin 2',
        status: 'pending',
        responded_by_user_id: null,
        responded_at: null,
        created_at: '2026-12-16T12:00:00Z',
      },
    ])

    const { unmount } = render(
      <MemoryRouter>
        <OfficePage />
      </MemoryRouter>,
    )
    const reqDialog = await screen.findByRole('dialog', { name: 'Guest Access Request' })
    expect(reqDialog).toHaveTextContent(/Client Priya.*Cabin 2/i)
    await userEvent.click(within(reqDialog).getByRole('button', { name: 'Approve This Room' }))
    await waitFor(() => expect(roomsMock.respondGuestAccess).toHaveBeenCalledWith('req-guest-1', 'approve_room'))
    unmount()

    // 2. Guest restricted to cabin-1 sends request when clicking Cabin 2
    useAuthStore.setState({
      user: {
        id: 'u-guest',
        organization_id: 'org-1',
        email: 'guest@guest.trackora.local',
        role: 'GUEST',
        is_active: true,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
        organization: { id: 'org-1', name: 'Trackora HQ', slug: 'trackora-hq' },
        employee_id: null,
        department_id: null,
      },
      organization: { id: 'org-1', name: 'Trackora HQ', slug: 'trackora-hq' },
      status: 'authenticated',
    })
    roomsMock.guestAccessStatus.mockResolvedValue({
      role: 'GUEST',
      is_guest: true,
      access_mode: 'specific_room',
      allowed_rooms: ['cabin-1'],
      latest_request: null,
    })

    render(
      <MemoryRouter>
        <OfficePage />
      </MemoryRouter>,
    )
    await waitFor(() => expect(roomsMock.guestAccessStatus).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Invite' })).not.toBeInTheDocument()
    const cabin2 = screen.getAllByRole('button', { name: /Cabin 2/i })[0]
    await userEvent.click(cabin2)
    await waitFor(() => expect(roomsMock.requestGuestAccess).toHaveBeenCalledWith('cabin-2', 'Cabin 2'))
    expect(await screen.findByRole('dialog', { name: 'Guest Room Access' })).toBeInTheDocument()
  })

  it('enforces presenter-only stop control in CosmosPipCard during screen share', async () => {
    const onToggleScreenShare = vi.fn()
    const { rerender } = render(
      <CosmosPipCard
        userName="Guest Viewer"
        userAvatarSeed="guest"
        isCameraOff={true}
        isMuted={true}
        isScreenSharing={true}
        isLocalPresenter={false}
        presenterName="Charulatha"
        isHandRaised={false}
        onToggleMute={vi.fn()}
        onToggleCamera={vi.fn()}
        onToggleScreenShare={onToggleScreenShare}
        onToggleHand={vi.fn()}
      />,
    )

    expect(screen.getByText('Charulatha is presenting')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Stop presenting' })).not.toBeInTheDocument()
    const viewerShareBtn = screen.getByRole('button', { name: 'Only Charulatha can stop presenting' })
    expect(viewerShareBtn).toBeDisabled()
    fireEvent.click(viewerShareBtn)
    expect(onToggleScreenShare).not.toHaveBeenCalled()

    rerender(
      <CosmosPipCard
        userName="Charulatha"
        userAvatarSeed="charu"
        isCameraOff={true}
        isMuted={true}
        isScreenSharing={true}
        isLocalPresenter={true}
        presenterName="Charulatha"
        isHandRaised={false}
        onToggleMute={vi.fn()}
        onToggleCamera={vi.fn()}
        onToggleScreenShare={onToggleScreenShare}
        onToggleHand={vi.fn()}
      />,
    )

    expect(screen.getByText('You are presenting')).toBeInTheDocument()
    const stopBtn = screen.getByRole('button', { name: 'Stop presenting' })
    expect(stopBtn).toBeEnabled()
    await userEvent.click(stopBtn)
    expect(onToggleScreenShare).toHaveBeenCalledTimes(1)
  })

  it('renders dedicated presenter stage in Call View and allows only presenter to stop screen share', async () => {
    const fakeTrack = { stop: vi.fn(), onended: null as (() => void) | null }
    const fakeStream = {
      getVideoTracks: () => [fakeTrack],
      getTracks: () => [fakeTrack],
    } as unknown as MediaStream
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getDisplayMedia: vi.fn().mockResolvedValue(fakeStream),
      },
    })

    render(
      <MemoryRouter initialEntries={['/rooms?gallery=true']}>
        <OfficePage />
      </MemoryRouter>,
    )

    const shareBtn = await screen.findByRole('button', { name: 'Share screen' })
    await userEvent.click(shareBtn)

    await waitFor(() => {
      expect(screen.getByText("You're presenting to everyone")).toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: 'Stop sharing' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'View feed' })).toBeEnabled()

    const stopButtons = screen.getAllByRole('button', { name: 'Stop presenting' })
    await userEvent.click(stopButtons[0])

    await waitFor(() => {
      expect(screen.queryByText("You're presenting to everyone")).not.toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: 'Share screen' })).toBeEnabled()
    expect(fakeTrack.stop).toHaveBeenCalled()
  })

  it('filters internal floor chat rooms in Rooms Directory and creates scheduled team rooms with assigned members', async () => {
    roomsMock.contacts.mockResolvedValue([
      { user_id: 'u-2', name: 'Charu Latha', email: 'charu@trackora.test', role: 'EMPLOYEE', department_name: 'Tech Team' },
      { user_id: 'u-3', name: 'Rajesh Sales', email: 'rajesh@trackora.test', role: 'EMPLOYEE', department_name: 'Sales' },
    ])
    roomsMock.list.mockResolvedValue({
      items: [
        {
          id: 'r-floor',
          organization_id: 'org-1',
          name: 'Desk 6',
          type: 'TEMPORARY',
          capacity: 50,
          description: 'Virtual office space',
          created_by_user_id: 'u-admin',
          scheduled_at: null,
          created_at: '2026-12-17T09:00:00Z',
          updated_at: '2026-12-17T09:00:00Z',
        },
        {
          id: 'r-main',
          organization_id: 'org-1',
          name: 'Main Office',
          type: 'TEMPORARY',
          capacity: 50,
          description: 'Virtual office shared space',
          created_by_user_id: 'u-admin',
          scheduled_at: null,
          created_at: '2026-12-17T09:00:00Z',
          updated_at: '2026-12-17T09:00:00Z',
        },
        {
          id: 'r-sales',
          organization_id: 'org-1',
          name: 'Sales Pipeline Sync',
          type: 'TEMPORARY',
          capacity: 10,
          description: 'Weekly review',
          created_by_user_id: 'u-3',
          created_by_name: 'Rajesh Sales',
          scheduled_at: '2026-12-18T10:00:00Z',
          is_restricted: true,
          allowed_members: [],
          can_join_directly: false,
          created_at: '2026-12-17T10:00:00Z',
          updated_at: '2026-12-17T10:00:00Z',
        },
      ],
      total: 3,
      page: 1,
      page_size: 100,
      pages: 1,
    })

    render(
      <MemoryRouter>
        <RoomsPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Sales Pipeline Sync')).toBeInTheDocument()
    expect(screen.queryByText('Desk 6')).not.toBeInTheDocument()
    expect(screen.queryByText('Main Office')).not.toBeInTheDocument()
    expect(screen.queryByText(/Permanent/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Temporary/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Capacity/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Ask to Join/i })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /Create Room/i }))
    expect(screen.queryByLabelText(/Capacity/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Temporary \(ad-hoc huddle\)/i)).not.toBeInTheDocument()
    await userEvent.type(screen.getByPlaceholderText(/Engineering Huddle/i), 'Tech Sprint')
    await userEvent.click(screen.getByRole('button', { name: /Select team members from dropdown/i }))
    await userEvent.click(screen.getByRole('button', { name: /Charu Latha/i }))
    await userEvent.click(screen.getByRole('button', { name: 'Create room' }))

    await waitFor(() =>
      expect(roomsMock.create).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Tech Sprint',
          is_restricted: true,
          allowed_user_ids: ['u-2'],
        }),
      ),
    )
  })

  it('hides Create Room and Delete controls from Employees in Rooms Directory', async () => {
    useAuthStore.setState({
      user: {
        id: 'u-emp',
        organization_id: 'org-1',
        email: 'emp@trackora.test',
        role: 'EMPLOYEE',
        is_active: true,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
        organization: { id: 'org-1', name: 'Trackora HQ', slug: 'trackora-hq' },
        employee_id: null,
        department_id: null,
      },
    })
    roomsMock.list.mockResolvedValue({
      items: [
        {
          id: 'r-tech',
          organization_id: 'org-1',
          name: 'Tech Team Sync',
          type: 'TEMPORARY',
          capacity: 20,
          description: 'Allocated room',
          created_by_user_id: 'u-tl',
          created_by_name: 'Yogesh TL',
          scheduled_at: '2026-12-18T12:00:00Z',
          is_restricted: true,
          allowed_members: [{ user_id: 'u-emp', name: 'Emp', email: 'emp@trackora.test', role: 'EMPLOYEE' }],
          can_join_directly: true,
          created_at: '2026-12-18T09:00:00Z',
          updated_at: '2026-12-18T09:00:00Z',
        },
      ],
      total: 1,
      page: 1,
      page_size: 100,
      pages: 1,
    })

    render(
      <MemoryRouter>
        <RoomsPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Tech Team Sync')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Join Room/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Create Room/i })).not.toBeInTheDocument()
    expect(screen.queryByTitle('Delete room')).not.toBeInTheDocument()
  })

  it('blocks unassigned user in MeetingRoomPage behind Ask to Join and surfaces creator Let In approval in OfficePage', async () => {
    roomsMock.joinStatus.mockResolvedValue({
      room_id: 'r-tech',
      room_name: 'Tech Sprint',
      is_restricted: true,
      can_join: false,
      created_by_name: 'Yogesh TL',
      request: null,
    })

    const { unmount } = render(
      <MemoryRouter initialEntries={['/me/meet/r-tech']}>
        <MeetingRoomPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Tech Sprint')).toBeInTheDocument()
    expect(roomsMock.token).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Ask to Join' }))
    await waitFor(() => expect(roomsMock.requestJoin).toHaveBeenCalled())
    expect(await screen.findByText(/Waiting for Yogesh TL to approve/i)).toBeInTheDocument()
    unmount()

    roomsMock.incomingJoinRequests.mockResolvedValue([
      {
        id: 'rj-99',
        room_id: 'r-tech',
        room_name: 'Tech Sprint',
        requester_user_id: 'u-sales',
        requester_name: 'Rajesh Sales',
        requester_email: 'rajesh@trackora.test',
        requester_department: 'Sales',
        status: 'PENDING',
        responded_by_user_id: null,
        responded_at: null,
        created_at: '2026-12-17T13:10:00Z',
      },
    ])

    render(
      <MemoryRouter>
        <OfficePage />
      </MemoryRouter>,
    )

    const joinDlg = await screen.findByRole('dialog', { name: 'Meeting Join Request' })
    expect(joinDlg).toHaveTextContent(/Rajesh Sales.*Sales.*wants to join Tech Sprint/i)
    await userEvent.click(within(joinDlg).getByRole('button', { name: 'Let In' }))
    await waitFor(() => expect(roomsMock.respondJoinRequest).toHaveBeenCalledWith('rj-99', 'approve'))
  })

  it('mirrors local self-view camera video while keeping remote participant video unmirrored', () => {
    const fakeTrack = { attach: vi.fn(), detach: vi.fn() } as unknown as NonNullable<
      React.ComponentProps<typeof CosmosCallSection>['participants'][number]['videoTrack']
    >
    const { container } = render(
      <CosmosCallSection
        participants={[
          { id: 'u-me', name: 'Me', isLocal: true, isCameraOn: true, isMuted: true, videoTrack: fakeTrack },
          { id: 'u-other', name: 'Remote', isLocal: false, isCameraOn: true, isMuted: false, videoTrack: fakeTrack },
        ]}
      />,
    )
    const videos = container.querySelectorAll('video')
    expect(videos).toHaveLength(2)
    expect(videos[0].style.transform).toBe('scaleX(-1)')
    expect(videos[1].style.transform).toBe('none')
  })

  it('scopes remote screen share to nearby/same-cabin colleagues and hides it when walking away', async () => {
    presenceMock.visit.mockResolvedValue({ notified: 0 })
    useAuthStore.setState({
      user: {
        id: 'u-emp',
        organization_id: 'org-1',
        email: 'emp@trackora.test',
        role: 'EMPLOYEE',
        is_active: true,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
        organization: { id: 'org-1', name: 'Trackora HQ', slug: 'trackora-hq' },
        employee_id: null,
        department_id: null,
      },
    })
    presenceMock.list.mockResolvedValue([
      {
        user_id: 'u-admin',
        user_name: 'Admin User',
        user_email: 'admin@trackora.test',
        user_role: 'ADMIN',
        status: 'ONLINE',
        current_desk: 'Reception Area',
        x: 240,
        y: 710,
        is_camera_on: false,
        is_muted: true,
        updated_at: '2026-12-18T11:00:00Z',
      },
    ])
    roomsMock.list.mockResolvedValue({
      items: [
        {
          id: 'r-main',
          organization_id: 'org-1',
          name: 'Main Office',
          type: 'TEMPORARY',
          capacity: 50,
          description: 'Virtual office shared space',
          created_by_user_id: 'u-admin',
          scheduled_at: null,
          created_at: '2026-12-18T10:00:00Z',
          updated_at: '2026-12-18T10:00:00Z',
        },
      ],
      total: 1,
      page: 1,
      page_size: 100,
      pages: 1,
    })
    roomsMock.token.mockResolvedValue({
      token: 'lk-live-token',
      server_url: 'wss://lk.example.test',
      room_name: 'Main Office',
      participant_identity: 'u-emp',
    })

    const fakeScreenTrack = { attach: vi.fn(), detach: vi.fn() }
    const fakeParticipant = {
      identity: 'u-admin',
      name: 'Admin User',
      trackPublications: new Map([
        ['pub-scr', { source: Track.Source.ScreenShare, isSubscribed: true, isMuted: false, track: fakeScreenTrack }],
      ]),
    }
    fakeLiveKitRoomFactory = () => ({
      state: 'connected',
      localParticipant: {
        getTrackPublication: vi.fn(),
        videoTrackPublications: new Map(),
        audioTrackPublications: new Map(),
        publishTrack: vi.fn().mockResolvedValue(undefined),
        unpublishTrack: vi.fn().mockResolvedValue(undefined),
        publishData: vi.fn().mockResolvedValue(undefined),
        setScreenShareEnabled: vi.fn().mockResolvedValue(undefined),
      },
      remoteParticipants: new Map([['u-admin', fakeParticipant]]),
      on: vi.fn(),
      connect: vi.fn().mockResolvedValue(undefined),
      disconnect: vi.fn().mockResolvedValue(undefined),
    })

    try {
      render(
        <MemoryRouter>
          <OfficePage />
        </MemoryRouter>,
      )

      // Both u-emp and u-admin are in Reception Area -> screen share IS visible
      expect(await screen.findByText('Admin User is presenting')).toBeInTheDocument()

      // u-emp walks into Cabin 1 while Admin stays in Reception Area sharing screen ->
      // screen share immediately hides for u-emp and Share button is unlocked
      await userEvent.click(screen.getByTitle('Click to enter Cabin 1'))
      await waitFor(() => {
        expect(screen.queryByText('Admin User is presenting')).not.toBeInTheDocument()
      })
      expect(screen.getByRole('button', { name: 'Share screen' })).toBeEnabled()

      // Walking back to Reception Area restores the live screen share automatically
      await userEvent.click(screen.getByRole('button', { name: /Reception Area/i }))
      expect(await screen.findByText('Admin User is presenting')).toBeInTheDocument()
    } finally {
      fakeLiveKitRoomFactory = null
    }
  })

  it('closes and re-opens the Virtual Office left sidebar via X and Open buttons', async () => {
    render(
      <MemoryRouter>
        <OfficePage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('# announcements')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Close office sidebar' }))

    expect(screen.queryByText('# announcements')).not.toBeInTheDocument()
    const openBtn = screen.getByRole('button', { name: 'Open office sidebar' })
    await userEvent.click(openBtn)

    expect(await screen.findByText('# announcements')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open office sidebar' })).not.toBeInTheDocument()
  })

  it('opens live Activities, Meeting Chats picker, and Today’s Schedule (9:30 AM – 6:30 PM) from sidebar', async () => {
    const todaySchedule = new Date()
    todaySchedule.setHours(todaySchedule.getHours() + 1)
    roomsMock.list.mockResolvedValue({
      items: [
        {
          id: 'r-main',
          organization_id: 'org-1',
          name: 'Main Office',
          type: 'TEMPORARY',
          capacity: 50,
          description: 'Virtual office shared space',
          created_by_user_id: 'u-admin',
          scheduled_at: null,
          created_at: '2026-12-21T09:00:00Z',
          updated_at: '2026-12-21T09:00:00Z',
        },
        {
          id: 'r-team',
          organization_id: 'org-1',
          name: 'Tech Sync',
          type: 'TEMPORARY',
          capacity: 20,
          description: 'Daily review',
          created_by_user_id: 'u-admin',
          created_by_name: 'Admin User',
          scheduled_at: todaySchedule.toISOString(),
          is_restricted: false,
          can_join_directly: true,
          created_at: '2026-12-21T09:30:00Z',
          updated_at: '2026-12-21T09:30:00Z',
        },
      ],
      total: 2,
      page: 1,
      page_size: 100,
      pages: 1,
    })

    render(
      <MemoryRouter>
        <OfficePage />
      </MemoryRouter>,
    )

    // 1. Activities opens live feed (not static "Office Zones: 37")
    await userEvent.click(await screen.findByRole('button', { name: /Activities/i }))
    const actDialog = await screen.findByRole('dialog', { name: 'Office Activity' })
    expect(within(actDialog).getByText(/Charu Latha/)).toBeInTheDocument()
    await userEvent.click(within(actDialog).getByRole('button', { name: 'Close' }))

    // 2. Today's Schedule shows 9:30 AM – 6:30 PM hours + scheduled room
    await userEvent.click(screen.getByRole('button', { name: /Today's Schedule/i }))
    const calDialog = await screen.findByRole('dialog', { name: "Today's Schedule" })
    expect(within(calDialog).getByText(/9:30 AM – 6:30 PM/)).toBeInTheDocument()
    expect(within(calDialog).getByText('Tech Sync')).toBeInTheDocument()
    await userEvent.click(within(calDialog).getByRole('button', { name: 'Close' }))

    // 3. Meeting Chats lets user select a channel or meeting room, while hiding floor cabins
    await userEvent.click(screen.getByRole('button', { name: /Meeting Chats/i }))
    const chatPicker = await screen.findByRole('dialog', { name: 'Meeting & Room Chats' })
    expect(within(chatPicker).getByRole('button', { name: '# announcements' })).toBeInTheDocument()
    expect(within(chatPicker).queryByText('Office Cabins')).not.toBeInTheDocument()
    expect(within(chatPicker).queryByRole('button', { name: /Cabin 3/ })).not.toBeInTheDocument()
    await userEvent.click(within(chatPicker).getByRole('button', { name: /Tech Sync/i }))
    expect(await screen.findByText('Message Tech Sync')).toBeInTheDocument()
  })

  it('keeps Space floor view when opening Channels and makes # announcements read-only for Employees', async () => {
    useAuthStore.setState({
      user: {
        id: 'u-emp',
        organization_id: 'org-1',
        email: 'charu@trackora.test',
        role: 'EMPLOYEE',
        is_active: true,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
        organization: { id: 'org-1', name: 'Trackora HQ', slug: 'trackora-hq' },
        employee_id: null,
        department_id: null,
      },
    })

    render(
      <MemoryRouter>
        <OfficePage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('# announcements')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '# announcements' }))

    // Floor map stays visible (no automatic switch to Call avatar stage)
    expect(screen.getByText('Desk 1')).toBeInTheDocument()
    expect(await screen.findByText('Only Admins, Managers, and Team Leads can post in # announcements.')).toBeInTheDocument()
    expect(document.querySelector('[contenteditable="true"]')).toBeNull()

    // Employees can still post normally in # general while staying in Space view
    await userEvent.click(screen.getByRole('button', { name: '# general' }))
    expect(screen.getByText('Desk 1')).toBeInTheDocument()
    expect(await screen.findByText('Message # general')).toBeInTheDocument()
    expect(document.querySelector('[contenteditable="true"]')).toBeTruthy()
  })

  it('shows Sent tick, Seen text without double tick, unread badges, and latest-message sorting in Direct Messages', async () => {
    roomsMock.contacts.mockResolvedValue([
      {
        user_id: 'u-3',
        name: 'Yogesh Kumar',
        email: 'yogesh@trackora.test',
        role: 'EMPLOYEE',
        department_name: 'Tech',
        unread_count: 2,
        last_message_at: '2026-12-21T12:20:00Z',
      },
      {
        user_id: 'u-2',
        name: 'Charu Latha',
        email: 'charu@trackora.test',
        role: 'EMPLOYEE',
        department_name: 'Sales',
        unread_count: 0,
        last_message_at: '2026-12-21T12:35:00Z',
      },
    ])
    roomsMock.directMessages.mockResolvedValue([
      {
        id: 'dm-1',
        room_id: null,
        sender_user_id: 'u-admin',
        sender_name: 'Admin User',
        recipient_user_id: 'u-2',
        text: 'Already read',
        is_direct: true,
        created_at: '2026-12-21T12:30:00Z',
        read_at: '2026-12-21T12:31:00Z',
      },
      {
        id: 'dm-2',
        room_id: null,
        sender_user_id: 'u-admin',
        sender_name: 'Admin User',
        recipient_user_id: 'u-2',
        text: 'Just sent',
        is_direct: true,
        created_at: '2026-12-21T12:32:00Z',
        read_at: null,
      },
    ])

    render(
      <MemoryRouter>
        <OfficePage />
      </MemoryRouter>,
    )

    // Bottom dock Chat icon surfaces total unread DM count
    expect(await screen.findByLabelText('2 unread direct messages')).toBeInTheDocument()

    // Open Office Messages drawer
    await userEvent.click(screen.getByRole('button', { name: /Chat$/i }))
    expect(await screen.findByText('Already read')).toBeInTheDocument()

    // Seen renders text only (no double-tick SVG), while Sent keeps single tick SVG
    const seenEl = screen.getByLabelText('Seen')
    expect(seenEl).toHaveTextContent('Seen')
    expect(seenEl.querySelector('svg')).toBeNull()
    expect(screen.getByLabelText('Sent')).toBeInTheDocument()

    // Teammate with newer last_message_at (Charu) appears ABOVE older chat (Yogesh)
    const teammatesCol = screen.getByText('TEAMMATES').closest('div')?.parentElement as HTMLElement
    const charuBtn = within(teammatesCol).getByRole('button', { name: /Charu Latha/i })
    const yogeshBtn = within(teammatesCol).getByRole('button', { name: /Yogesh Kumar/i })
    expect(charuBtn.compareDocumentPosition(yogeshBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(teammatesCol).getByTitle('2 unread messages')).toBeInTheDocument()
  })
})
