import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import MembersPage from '@/pages/Rooms/MembersPage'
import OfficePage from '@/pages/Rooms/OfficePage'
import RoomsPage from '@/pages/Rooms/RoomsPage'
import { presenceService } from '@/services/presenceService'
import { roomService } from '@/services/roomService'
import { useAuthStore } from '@/stores/authStore'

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
      type: input.type,
      capacity: input.capacity,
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
})
