import { AlertCircle, Loader2 } from 'lucide-react'
import { Modal } from '@/components/common/Modal'

interface Props {
  title: string
  message: string
  confirmLabel: string
  tone?: 'danger' | 'primary'
  busy: boolean
  error: string | null
  onConfirm: () => void
  onClose: () => void
}

export function ConfirmDialog({ title, message, confirmLabel, tone = 'primary', busy, error, onConfirm, onClose }: Props) {
  return (
    <Modal title={title} onClose={onClose} busy={busy}>
      <div className="space-y-4 px-6 py-5">
        <p className="text-sm text-ink-muted">{message}</p>
        {error && (
          <div role="alert" className="flex gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800">
            <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden />
            <p>{error}</p>
          </div>
        )}
      </div>
      <div className="flex justify-end gap-2 border-t border-line px-6 py-4">
        <button type="button" onClick={onClose} disabled={busy} className="rounded-lg border border-line bg-white px-4 py-2 text-sm font-medium text-ink hover:bg-slate-50 disabled:opacity-50">Cancel</button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-70 ${tone === 'danger' ? 'bg-red-600 hover:bg-red-700' : 'bg-brand-600 hover:bg-brand-700'}`}
        >
          {busy && <Loader2 size={16} className="animate-spin" aria-hidden />}
          {confirmLabel}
        </button>
      </div>
    </Modal>
  )
}
