import { describe, expect, it } from 'vitest'
import { pickOfficeRoomId } from '@/components/virtualOffice/officeRoom'
import type { Room } from '@/types/room'

const room = (id: string, name: string, created_at: string): Room => ({
  id, name, created_at, organization_id: 'o', type: 'TEMPORARY', capacity: 50, description: '',
  created_by_user_id: null, scheduled_at: null, updated_at: created_at,
})

describe('pickOfficeRoomId: everyone joins the same video room', () => {
  const main = room('m', 'Main Office', '2026-12-01T09:00:00Z')
  const zone = room('z', 'Meeting Room 2', '2026-12-05T09:00:00Z')
  const newest = room('n', 'Game Room', '2026-12-07T09:00:00Z')

  it('prefers "Main Office" even when newer rooms come first in the list', () => {
    expect(pickOfficeRoomId([newest, zone, main])).toBe('m')
  })

  it('gives the same answer whatever order or subset of later rooms a person has loaded', () => {
    expect(pickOfficeRoomId([main])).toBe(pickOfficeRoomId([newest, main, zone]))
  })

  it('falls back to the oldest room when there is no "Main Office"', () => {
    expect(pickOfficeRoomId([newest, zone])).toBe('z')
  })

  it('breaks ties deterministically and copes with duplicates of "Main Office"', () => {
    const twinA = room('a', 'main office', '2026-12-01T09:00:00Z')
    const twinB = room('b', 'Main Office ', '2026-12-01T09:00:00Z')
    expect(pickOfficeRoomId([twinB, twinA])).toBe('a')
  })

  it('returns null when there are no rooms', () => {
    expect(pickOfficeRoomId([])).toBeNull()
  })
})
