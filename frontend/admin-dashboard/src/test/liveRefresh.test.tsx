import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LIVE_REFRESH_MS } from '@/hooks/useLive'
import { useRemote } from '@/hooks/useRemote'

function Probe({ load, live }: { load: () => Promise<string[]>; live?: boolean }) {
  const { data, loading, error } = useRemote('probe', load, true, live === false ? { live: false } : {})
  return (
    <div>
      <p data-testid="state">{loading ? 'loading' : 'idle'}</p>
      <p data-testid="data">{data?.join(',') ?? ''}</p>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve() })

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('live data (useRemote)', () => {
  it('refreshes quietly in the background without a loading state', async () => {
    const load = vi.fn().mockResolvedValueOnce(['a']).mockResolvedValueOnce(['a', 'b'])
    render(<Probe load={load} />)
    await flush()
    expect(screen.getByTestId('data')).toHaveTextContent('a')

    await act(async () => { vi.advanceTimersByTime(LIVE_REFRESH_MS) })
    expect(screen.getByTestId('state')).toHaveTextContent('idle') // no spinner while refreshing
    await flush()
    expect(load).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('data')).toHaveTextContent('a,b')
    expect(screen.getByTestId('state')).toHaveTextContent('idle')
  })

  it('keeps the last good data when a background refresh fails', async () => {
    const load = vi.fn().mockResolvedValueOnce(['a']).mockRejectedValueOnce(new Error('offline'))
    render(<Probe load={load} />)
    await flush()
    await act(async () => { vi.advanceTimersByTime(LIVE_REFRESH_MS) })
    await flush()
    expect(screen.getByTestId('data')).toHaveTextContent('a')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('does not poll while the tab is hidden, and refreshes on coming back', async () => {
    const load = vi.fn().mockResolvedValue(['a'])
    render(<Probe load={load} />)
    await flush()
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    await act(async () => { vi.advanceTimersByTime(LIVE_REFRESH_MS * 3) })
    expect(load).toHaveBeenCalledTimes(1)

    visibility.mockReturnValue('visible')
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await flush()
    expect(load).toHaveBeenCalledTimes(2)
    visibility.mockRestore()
  })

  it('can be switched off', async () => {
    const load = vi.fn().mockResolvedValue(['a'])
    render(<Probe load={load} live={false} />)
    await flush()
    await act(async () => { vi.advanceTimersByTime(LIVE_REFRESH_MS * 2) })
    expect(load).toHaveBeenCalledTimes(1)
  })
})
