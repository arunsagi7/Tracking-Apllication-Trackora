import { useEffect, useState } from 'react'
import { useLiveTick } from '@/hooks/useLive'
import { Search, Users } from 'lucide-react'
import { Card } from '@/components/common/Card'
import { EmptyState } from '@/components/common/EmptyState'
import { PageHeader } from '@/components/common/PageHeader'
import { getAvatarUrl } from '@/components/virtualOffice/avatarUtils'
import { presenceService } from '@/services/presenceService'
import { roomService } from '@/services/roomService'
import type { Contact, Presence, PresenceStatus } from '@/types/room'
import { cn } from '@/utils/cn'

const STATUS_DOT: Record<PresenceStatus, string> = {
  ONLINE: 'bg-emerald-500',
  BUSY: 'bg-amber-500',
  IN_ROOM: 'bg-blue-500',
  OFFLINE: 'bg-slate-300',
}
const STATUS_LABEL: Record<PresenceStatus, string> = {
  ONLINE: 'Available',
  BUSY: 'Listening',
  IN_ROOM: 'In a room',
  OFFLINE: 'Away',
}
const ROLE_LABEL: Record<string, string> = {
  SUPER_ADMIN: 'Super Admin',
  ADMIN: 'Admin',
  MANAGER: 'Manager',
  TEAM_LEAD: 'Team Lead',
  EMPLOYEE: 'Employee',
  GUEST: 'Guest',
}

export default function MembersPage() {
  const [members, setMembers] = useState<Contact[]>([])
  const [presenceMap, setPresenceMap] = useState<Record<string, Presence>>({})
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('ALL')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const liveTick = useLiveTick()

  useEffect(() => {
    let active = true
    Promise.all([roomService.contacts(), presenceService.list()])
      .then(([contacts, pres]) => {
        if (!active) return
        setMembers(contacts)
        setPresenceMap(Object.fromEntries(pres.map((p) => [p.user_id, p])))
      })
      .catch(() => {
        if (active) setError('Could not load members.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [liveTick])

  const filtered = members.filter((m) => {
    const q = query.trim().toLowerCase()
    const matchesQ = !q || m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q)
    const matchesR = roleFilter === 'ALL' || m.role === roleFilter
    return matchesQ && matchesR
  })

  return (
    <>
      <PageHeader title="Space Members" description="Everyone in your organization's virtual office." />

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative max-w-sm flex-1">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name or email..."
            className="w-full rounded-lg border border-line bg-white py-2 pl-9 pr-3 text-sm text-ink focus:border-brand-500 focus:outline-none"
          />
        </div>
        <select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          className="rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink focus:border-brand-500 focus:outline-none"
        >
          <option value="ALL">All Roles</option>
          <option value="SUPER_ADMIN">Super Admin</option>
          <option value="ADMIN">Admin</option>
          <option value="MANAGER">Manager</option>
          <option value="TEAM_LEAD">Team Lead</option>
          <option value="EMPLOYEE">Employee</option>
          <option value="GUEST">Guest</option>
        </select>
      </div>

      {loading ? (
        <p className="px-6 py-10 text-center text-sm text-ink-muted">Loading…</p>
      ) : error ? (
        <p className="px-6 py-10 text-center text-sm text-rose-600">{error}</p>
      ) : filtered.length === 0 ? (
        <Card>
          <EmptyState icon={Users} title="No teammates found" description="Try adjusting your search or invite teammates." />
        </Card>
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-faint">
                  <th className="px-6 py-3 font-medium">Name</th>
                  <th className="px-6 py-3 font-medium">Email</th>
                  <th className="px-6 py-3 font-medium">Role</th>
                  <th className="px-6 py-3 font-medium">Location</th>
                  <th className="px-6 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((m) => {
                  const pres = presenceMap[m.user_id]
                  const st: PresenceStatus = pres?.status ?? 'OFFLINE'
                  return (
                    <tr key={m.user_id} className="border-b border-line/70 last:border-0">
                      <td className="px-6 py-3">
                        <div className="flex items-center gap-3">
                          <img
                            src={getAvatarUrl({ name: m.name, email: m.email })}
                            alt={m.name}
                            className="h-8 w-8 rounded-full border border-line bg-slate-100 object-cover"
                          />
                          <span className="font-semibold text-ink">{m.name}</span>
                        </div>
                      </td>
                      <td className="px-6 py-3 text-ink-muted">{m.email}</td>
                      <td className="px-6 py-3">
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-ink-muted">
                          {ROLE_LABEL[m.role] ?? m.role}
                        </span>
                      </td>
                      <td className="px-6 py-3 text-ink-muted">{pres?.current_desk || '—'}</td>
                      <td className="px-6 py-3">
                        <span className="inline-flex items-center gap-2 text-ink-muted">
                          <span className={cn('h-2.5 w-2.5 rounded-full', STATUS_DOT[st])} />
                          {STATUS_LABEL[st]}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  )
}
