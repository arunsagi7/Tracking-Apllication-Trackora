import type { Room } from '@/types/room'

/**
 * The organization's shared office room for live video: "Main Office" if it exists, else the oldest room
 * (ties broken by id). Every person must get the SAME answer, or colleagues end up in different LiveKit rooms
 * and cannot see each other's camera. Adding rooms (opening a zone's chat creates one) never changes it.
 */
export function pickOfficeRoomId(rooms: Room[]): string | null {
  if (rooms.length === 0) return null
  const main = rooms.filter((r) => r.name.trim().toLowerCase() === 'main office')
  const pool = main.length > 0 ? main : rooms
  const time = (r: Room) => {
    const t = Date.parse(r.created_at)
    return Number.isNaN(t) ? Number.MAX_SAFE_INTEGER : t
  }
  return [...pool].sort((a, b) => time(a) - time(b) || a.id.localeCompare(b.id))[0].id
}
