import { apiClient } from '@/services/apiClient'
import type { Presence, PresenceUpdateInput } from '@/types/room'

/** Live office presence (Cosmos port). The organization is always taken from the sign-in. */
export const presenceService = {
  list(): Promise<Presence[]> {
    return apiClient.get<Presence[]>('/presence/').then((r) => r.data)
  },
  update(input: PresenceUpdateInput): Promise<Presence> {
    return apiClient.post<Presence>('/presence/update', input).then((r) => r.data)
  },
}
