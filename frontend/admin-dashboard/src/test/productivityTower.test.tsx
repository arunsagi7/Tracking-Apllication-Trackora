import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { ProductivityTower } from '@/components/analytics/ProductivityTower'
import * as fx from '@/test/fixtures'
import type { AppsResponse, TrendPoint } from '@/types/analytics'

const days: TrendPoint[] = [
  { bucket: '2026-11-03', attendance_seconds: 24000, active_seconds: 12000, idle_seconds: 2400, break_seconds: 1200, app_seconds: 12000 },
  { bucket: '2026-11-04', attendance_seconds: 12000, active_seconds: 6000, idle_seconds: 1200, break_seconds: 600, app_seconds: 5000 },
]
const apps: AppsResponse = {
  ...fx.apps, total_seconds: 10000,
  categories: [{ category: 'Development', total_seconds: 6000, percent: 60 }, { category: null, total_seconds: 4000, percent: 40 }],
}
const tower = () => screen.getByTestId('productivity-tower')
const openTower = () => userEvent.click(screen.getByRole('button', { name: /^tower$/i }))

describe('ProductivityTower', () => {
  it('draws only real layers with real numbers (animation off for exact values)', async () => {
    render(<MemoryRouter><ProductivityTower overview={fx.overview} trendPoints={days} appsData={apps} /></MemoryRouter>)
    await openTower()
    await userEvent.click(screen.getByRole('button', { name: /animation on/i }))
    // overview: attendance 10h, active 5h, idle 1h, break 30m -> not recorded = 10h - 5h - 1h = 4h; total 10h 30m
    const svg = within(tower()).getByRole('img')
    expect(svg).toHaveAccessibleName(/10h 30m recorded time: Active Time 5h 0m, Idle Time 1h 0m, No Activity Data 4h 0m, Break Time 30m/)
    expect(within(tower()).getByRole('button', { name: 'Active Time: 5h 0m, 48%' })).toBeInTheDocument()
    expect(within(tower()).getAllByText('10h 30m').length).toBeGreaterThan(0)
    // nothing invented: no productivity score, meetings or attendance percentage layers
    expect(screen.queryByText(/productivity score|meetings|unproductive|96%|97%/i)).not.toBeInTheDocument()
  })

  it('leaves out layers that have no data', async () => {
    const o = { ...fx.overview, attendance_seconds: 3600, active_seconds: 3600, idle_seconds: 0, break_seconds: 0 }
    render(<MemoryRouter><ProductivityTower overview={o} trendPoints={days} appsData={apps} /></MemoryRouter>)
    await openTower()
    const names = within(tower()).getAllByRole('button').map((b) => b.getAttribute('aria-label'))
    expect(names).toEqual(['Active Time: 1h 0m, 100%'])
  })

  it('per-day average and single days use the daily numbers', async () => {
    render(<MemoryRouter><ProductivityTower overview={fx.overview} trendPoints={days} appsData={apps} /></MemoryRouter>)
    await openTower()
    await userEvent.click(screen.getByRole('button', { name: /animation on/i }))
    await userEvent.click(screen.getByRole('button', { name: 'Per-day average' }))
    expect(within(tower()).getByRole('img')).toHaveAccessibleName(/^Tower of 5h 15m/) // (36000+1800)/2 s
    expect(screen.getByText(/Average per day \(2 days with data\)/)).toBeInTheDocument()
    const dayChip = screen.getAllByRole('button').find((b) => b.textContent?.includes('4'))!
    await userEvent.click(dayChip)
    expect(within(tower()).getByRole('img')).toHaveAccessibleName(/^Tower of 3h 30m/) // 12000 + 600 s
  })

  it('shows only administrator-assigned categories and says when none are assigned', async () => {
    const { rerender } = render(<MemoryRouter><ProductivityTower overview={fx.overview} trendPoints={days} appsData={apps} /></MemoryRouter>)
    await openTower()
    expect(screen.getByText('Development')).toBeInTheDocument()
    expect(screen.getByText('Uncategorised')).toBeInTheDocument()
    rerender(<MemoryRouter><ProductivityTower overview={fx.overview} trendPoints={days}
      appsData={{ ...apps, categories: [{ category: null, total_seconds: 10000, percent: 100 }] }} /></MemoryRouter>)
    expect(screen.getByText(/No categories are assigned yet/)).toBeInTheDocument()
  })

  it('switches to the bar chart and back', async () => {
    render(<MemoryRouter><ProductivityTower overview={fx.overview} trendPoints={days} appsData={apps} /></MemoryRouter>)
    await userEvent.click(screen.getByRole('button', { name: /bar chart/i }))
    expect(screen.getByTestId('overview-chart')).toBeInTheDocument()
    await openTower()
    expect(screen.getByTestId('productivity-tower')).toBeInTheDocument()
  })

  it('says so when there is nothing to show', () => {
    render(<MemoryRouter><ProductivityTower overview={fx.emptyOverview} trendPoints={[]} appsData={null} /></MemoryRouter>)
    expect(screen.getByText('Nothing to chart yet')).toBeInTheDocument()
    expect(screen.queryByTestId('productivity-tower')).not.toBeInTheDocument()
    // The 3D office design stays visible for a new organization, with the note above it.
    expect(screen.getByTestId('ops-center')).toBeInTheDocument()
  })

  it('opens on the operations center with real numbers in its panels', async () => {
    render(<MemoryRouter><ProductivityTower overview={fx.overview} trendPoints={days} appsData={apps} departments={fx.departments.items} /></MemoryRouter>)
    const ops = screen.getByTestId('ops-center')
    await userEvent.click(screen.getByRole('button', { name: /animation on/i }))
    // active share = 5h / (5h + 1h) = 83 %; working now 5, on break 1
    expect(within(ops).getByText('83%')).toBeInTheDocument()
    expect(within(ops).getByText('Working Now').previousElementSibling).toHaveTextContent('5')
    expect(within(ops).getByText('On a Break Now').previousElementSibling).toHaveTextContent('1')
    // 10h 30m recorded over 4 employees with activity = 2.6 hrs each
    expect(within(ops).getByText('2.6 hrs')).toBeInTheDocument()
    expect(within(ops).getByText('Top app: chrome')).toBeInTheDocument()
    expect(within(ops).getByText('Most active: Engineering')).toBeInTheDocument()
    // no data source -> said plainly, no sample figures
    expect(within(ops).getAllByText('Not set up yet').length).toBe(3)
    expect(screen.queryByText(/87%|96%|97%|\+12%|\+6%|Productivity Score/)).not.toBeInTheDocument()
    expect(within(ops).getByText(/needs WebGL/)).toBeInTheDocument()
  })
})
