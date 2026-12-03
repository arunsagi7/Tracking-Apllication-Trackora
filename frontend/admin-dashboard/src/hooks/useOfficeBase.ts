import { useLocation } from 'react-router-dom'

/** Virtual Office is served to staff at /rooms and to employees at /me/rooms.
 *  This returns the right base so the shared pages link within their own area. */
export function useOfficeBase(): string {
  const { pathname } = useLocation()
  return pathname.startsWith('/me/rooms') ? '/me/rooms' : '/rooms'
}
