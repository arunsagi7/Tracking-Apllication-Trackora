import { useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Modal } from '@/components/common/Modal'
import type { PlatformOrganizationItem } from '@/types/platform'

interface Props {
  organization: PlatformOrganizationItem | null
  onClose: () => void
  onConfirm: (reason: string) => Promise<void>
  busy?: boolean
}

export function SuspendConfirmModal({ organization, onClose, onConfirm, busy = false }: Props) {
  const [reason, setReason] = useState('')
  if (!organization) return null

  const handleConfirm = async () => {
    await onConfirm(reason)
  }

  return (
    <Modal
      title="Suspend Organization"
      description={`Are you sure you want to suspend ${organization.name}?`}
      onClose={onClose}
      busy={busy}
    >
      <div className="space-y-4 p-6">
        <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50/70 p-4 text-sm text-rose-800">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" aria-hidden />
          <div className="space-y-1">
            <p className="font-semibold text-rose-900">Security & Operational Impact</p>
            <p className="text-xs text-rose-700">
              Suspending <strong>{organization.name}</strong> ({organization.slug}) will immediately invalidate all active authentication tokens for all users in this tenant. Members will be blocked from logging in or tracking time until the organization is reactivated.
            </p>
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="suspend-reason" className="block text-sm font-medium text-ink">
            Reason for suspension <span className="text-xs font-normal text-ink-muted">(optional, logged for audit)</span>
          </label>
          <textarea
            id="suspend-reason"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g., Billing inquiry, administrative review, or requested by tenant owner"
            className="w-full rounded-xl border border-line p-3 text-sm text-ink placeholder:text-ink-faint focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
            disabled={busy}
          />
        </div>

        <div className="flex items-center justify-end gap-3 pt-3">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <button
            type="button"
            onClick={() => void handleConfirm()}
            disabled={busy}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white shadow-card transition-colors hover:bg-rose-700 disabled:opacity-50"
          >
            {busy ? 'Suspending…' : 'Suspend Organization'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
