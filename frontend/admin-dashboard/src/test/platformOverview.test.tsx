import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import PlatformOverview from '@/pages/Dashboard/PlatformOverview'
import { platformService } from '@/services/platformService'
import type { PlatformOverviewResponse } from '@/types/platform'

vi.mock('@/services/platformService', () => ({ platformService: { overview: vi.fn() } }))
const svc = vi.mocked(platformService)

const DATA: PlatformOverviewResponse = {
  summary: { total_organizations: 4, active_organizations: 2, suspended_organizations: 1, pending_organizations: 1 },
  total_employees: 12,
  total_departments: 5,
  working_now: 3,
  on_break_now: 1,
  organizations: [
    { id: 'o1', name: 'Acme Corp', slug: 'acme', status: 'ACTIVE', employee_count: 9, department_count: 3, working_now: 3 },
    { id: 'o2', name: 'Globex', slug: 'globex', status: 'PENDING', employee_count: 3, department_count: 2, working_now: 0 },
  ],
  signups: Array.from({ length: 14 }, (_, i) => ({ date: `2026-11-${String(10 + i).padStart(2, '0')}`, count: i === 13 ? 2 : 0 })),
  recent: [
    { id: 'o2', name: 'Globex', slug: 'globex', status: 'PENDING', employee_count: 3, department_count: 2, working_now: 0 },
    { id: 'o1', name: 'Acme Corp', slug: 'acme', status: 'ACTIVE', employee_count: 9, department_count: 3, working_now: 3 },
  ],
}

describe('Platform Operations Center', () => {
  beforeEach(() => { svc.overview.mockReset() })

  it('shows platform counts in the 3D-office design (panels work without WebGL)', async () => {
    svc.overview.mockResolvedValue(DATA)
    render(<MemoryRouter><PlatformOverview /></MemoryRouter>)
    expect(await screen.findByText('Platform Operations Center')).toBeInTheDocument()
    expect(screen.getByTestId('platform-ops')).toBeInTheDocument()
    expect(screen.getByText(/needs WebGL/)).toBeInTheDocument()
    expect(screen.getByText('Workforce on the Platform')).toBeInTheDocument()
    expect(screen.getByText(/1 organization waiting for activation/)).toBeInTheDocument()
    expect(screen.getAllByText('Globex').length).toBeGreaterThan(0)
    expect(screen.getByText('2 new in the last 14 days')).toBeInTheDocument()
  })

  it('shows an error with a retry button when loading fails', async () => {
    svc.overview.mockRejectedValue(new Error('boom'))
    render(<MemoryRouter><PlatformOverview /></MemoryRouter>)
    expect(await screen.findByText('Could not load platform data')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument()
  })
})
