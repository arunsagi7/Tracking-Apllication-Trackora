import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { SuperAdminRoute } from '@/components/auth/SuperAdminRoute'
import { Sidebar } from '@/layouts/Sidebar'
import AddOrganizationPage from '@/pages/Platform/AddOrganizationPage'
import OrganizationDetailPage from '@/pages/Platform/OrganizationDetailPage'
import OrganizationsPage from '@/pages/Platform/OrganizationsPage'
import { platformService } from '@/services/platformService'
import { useAuthStore } from '@/stores/authStore'
import type { AuthUser } from '@/types/auth'
import type {
  PlatformOrganizationDetail,
  PlatformOrganizationItem,
  PlatformOrganizationListResponse,
} from '@/types/platform'

vi.mock('@/services/platformService', () => ({
  platformService: {
    list: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateStatus: vi.fn(),
  },
}))

const svc = vi.mocked(platformService)

function mockUser(role: AuthUser['role']): AuthUser {
  return {
    id: 'user-1',
    organization_id: 'org-1',
    email: 'test@example.com',
    role,
    is_active: true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    organization: { id: 'org-1', name: 'Test Org', slug: 'test-org' },
    employee_id: null,
    department_id: null,
  }
}

const mockOrgItem: PlatformOrganizationItem = {
  id: 'org-101',
  name: 'Acme Innovations',
  slug: 'acme-innovations',
  email: 'contact@acme.com',
  phone: '+1 555-0100',
  country: 'United States',
  timezone: 'America/New_York',
  is_active: true,
  status: 'ACTIVE',
  created_at: '2026-02-15T10:00:00Z',
  updated_at: '2026-02-15T10:00:00Z',
  employee_count: 42,
  department_count: 5,
  admin: {
    id: 'user-admin-1',
    name: 'Alice Vance',
    email: 'alice@acme.com',
    phone: '+1 555-0101',
  },
}

const mockListResponse: PlatformOrganizationListResponse = {
  items: [mockOrgItem],
  total: 1,
  page: 1,
  page_size: 10,
  summary: {
    total_organizations: 12,
    active_organizations: 9,
    suspended_organizations: 2,
    pending_organizations: 1,
  },
}

const mockDetailResponse: PlatformOrganizationDetail = {
  ...mockOrgItem,
  departments: [
    { id: 'dept-1', name: 'Engineering', employee_count: 24 },
    { id: 'dept-2', name: 'Product Design', employee_count: 8 },
  ],
  last_activity_at: '2026-02-20T16:30:00Z',
  account_history: [
    {
      id: 'evt-1',
      action: 'ORGANIZATION_CREATED',
      description: 'Organization registered on Trackora platform.',
      timestamp: '2026-02-15T10:00:00Z',
      actor: 'Platform SUPER_ADMIN',
    },
  ],
}

describe('Platform SUPER_ADMIN Organizations Page', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    useAuthStore.setState({ user: mockUser('SUPER_ADMIN'), status: 'authenticated' })
    svc.list.mockResolvedValue(mockListResponse)
  })

  it('renders summary cards with real backend metrics', async () => {
    render(
      <MemoryRouter>
        <OrganizationsPage />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Total Organizations')).toBeInTheDocument()
    expect(screen.getByText('12')).toBeInTheDocument()
    expect(screen.getByText('Active Organizations')).toBeInTheDocument()
    expect(screen.getByText('9')).toBeInTheDocument()
    expect(screen.getByText('Suspended Organizations')).toBeInTheDocument()
    expect(screen.getByText('2')).toBeInTheDocument()
    const pendingCard = screen.getByText('Pending Organizations').closest('section')!
    expect(within(pendingCard).getByText('1')).toBeInTheDocument()
  })

  it('renders organization table with details and action buttons', async () => {
    render(
      <MemoryRouter>
        <OrganizationsPage />
      </MemoryRouter>,
    )

    expect(await screen.findByRole('link', { name: 'Acme Innovations' })).toBeInTheDocument()
    expect(screen.getByText('acme-innovations')).toBeInTheDocument()
    expect(screen.getByText('contact@acme.com')).toBeInTheDocument()
    expect(screen.getByText('Alice Vance')).toBeInTheDocument()
    expect(screen.getByText('alice@acme.com')).toBeInTheDocument()
    expect(screen.getByText('42')).toBeInTheDocument()
    const table = screen.getByRole('table')
    expect(within(table).getByText('Active')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /suspend/i })).toBeInTheDocument()
  })

  it('opens confirmation modal before suspending an organization', async () => {
    render(
      <MemoryRouter>
        <OrganizationsPage />
      </MemoryRouter>,
    )

    const suspendBtn = await screen.findByRole('button', { name: /suspend/i })
    await userEvent.click(suspendBtn)

    expect(screen.getByText(/Are you sure you want to suspend Acme Innovations\?/i)).toBeInTheDocument()
    expect(screen.getByText(/Security & Operational Impact/i)).toBeInTheDocument()
    expect(screen.getByPlaceholderText(/Billing inquiry/i)).toBeInTheDocument()
  })
})

describe('Add Organization Flow', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    useAuthStore.setState({ user: mockUser('SUPER_ADMIN'), status: 'authenticated' })
  })

  it('auto-generates slug from organization name and renders all 3 sections', async () => {
    render(
      <MemoryRouter>
        <AddOrganizationPage />
      </MemoryRouter>,
    )

    expect(screen.getByText(/Section A – Organization Details/i)).toBeInTheDocument()
    expect(screen.getByText(/Section B – Initial Organization Administrator/i)).toBeInTheDocument()
    expect(screen.getByText(/Section C – Account Configuration/i)).toBeInTheDocument()

    const nameInput = screen.getByLabelText(/Organization Name/i)
    await userEvent.type(nameInput, 'Starlight Global Inc')

    const slugInput = screen.getByLabelText(/Organization Slug/i) as HTMLInputElement
    expect(slugInput.value).toBe('starlight-global-inc')
  })

  it('submits valid form and displays temporary credentials modal', async () => {
    svc.create.mockResolvedValue({
      organization: { ...mockOrgItem, name: 'Beta Labs', slug: 'beta-labs' },
      temporary_password: 'Test!TempPassword123',
    })

    render(
      <MemoryRouter>
        <AddOrganizationPage />
      </MemoryRouter>,
    )

    await userEvent.type(screen.getByLabelText(/Organization Name/i), 'Beta Labs')
    await userEvent.type(screen.getByLabelText(/Organization Contact Email/i), 'contact@beta.com')
    await userEvent.type(screen.getByLabelText(/Admin Full Name/i), 'Ben Admin')
    await userEvent.type(screen.getByLabelText(/Admin Email/i), 'ben@beta.com')

    await userEvent.click(screen.getByRole('button', { name: /create organization/i }))

    expect(await screen.findByText('Organization Created Successfully')).toBeInTheDocument()
    expect(screen.getByText('Test!TempPassword123')).toBeInTheDocument()
    expect(screen.getByText('Copy Credentials')).toBeInTheDocument()
    expect(svc.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Beta Labs',
        slug: 'beta-labs',
        email: 'contact@beta.com',
        admin_full_name: 'Ben Admin',
        admin_email: 'ben@beta.com',
      }),
    )
  })
})

describe('Organization Detail Page', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    useAuthStore.setState({ user: mockUser('SUPER_ADMIN'), status: 'authenticated' })
    svc.get.mockResolvedValue(mockDetailResponse)
  })

  it('displays organization details, departments, and audit timeline', async () => {
    render(
      <MemoryRouter initialEntries={['/platform/organizations/org-101']}>
        <Routes>
          <Route path="/platform/organizations/:id" element={<OrganizationDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('heading', { name: 'Acme Innovations' })).toBeInTheDocument()
    expect(screen.getByText('Engineering')).toBeInTheDocument()
    expect(screen.getByText('24 employees')).toBeInTheDocument()
    expect(screen.getByText('Product Design')).toBeInTheDocument()
    expect(screen.getByText('8 employees')).toBeInTheDocument()
    expect(screen.getByText('Account History & Audit')).toBeInTheDocument()
    expect(screen.getByText('ORGANIZATION_CREATED')).toBeInTheDocument()
  })
})

describe('Role-Based Visibility and Navigation', () => {
  it('shows Organizations menu in Sidebar ONLY for SUPER_ADMIN', () => {
    useAuthStore.setState({ user: mockUser('SUPER_ADMIN') })
    const { unmount } = render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>,
    )
    expect(screen.getByText('Organizations')).toBeInTheDocument()
    unmount()

    // Tenant ADMIN must NOT see Organizations
    useAuthStore.setState({ user: mockUser('ADMIN') })
    render(
      <MemoryRouter>
        <Sidebar />
      </MemoryRouter>,
    )
    expect(screen.queryByText('Organizations')).not.toBeInTheDocument()
  })

  it('blocks non-SUPER_ADMIN on SuperAdminRoute', () => {
    useAuthStore.setState({ user: mockUser('ADMIN') })
    render(
      <MemoryRouter initialEntries={['/test']}>
        <Routes>
          <Route element={<SuperAdminRoute />}>
            <Route path="/test" element={<div>Secret Content</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText('Access restricted')).toBeInTheDocument()
    expect(screen.queryByText('Secret Content')).not.toBeInTheDocument()
  })
})
