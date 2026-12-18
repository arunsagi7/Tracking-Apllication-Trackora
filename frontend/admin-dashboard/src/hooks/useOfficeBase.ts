import { useLocation } from 'react-router-dom'

/** Virtual Office is served to staff at /rooms, employees at /me/rooms, and guests at /guest/rooms.
 *  This returns the right base so the shared pages link within their own area. */
export function useOfficeBase(): string {
  const { pathname } = useLocation()
  if (pathname.startsWith('/guest/rooms')) return '/guest/rooms'
  return pathname.startsWith('/me/rooms') ? '/me/rooms' : '/rooms'
}
