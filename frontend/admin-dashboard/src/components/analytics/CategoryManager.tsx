import { Tag, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/common/Button'
import { Card } from '@/components/common/Card'
import { useRemote } from '@/hooks/useRemote'
import { analyticsService } from '@/services/analyticsService'
import type { CategoryConfig } from '@/types/analytics'
import { toUserMessage } from '@/utils/apiError'

const field = 'rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink focus:border-brand-500 focus:outline-none'

interface Props {
  canEdit: boolean
  appNames: string[]
  onChanged: () => void
}

/**
 * Application categories are whatever the organization's administrator decides. Trackora does not label any
 * application productive or unproductive; the policy text below tells employees and managers how the
 * organization uses categories.
 */
export function CategoryManager({ canEdit, appNames, onChanged }: Props) {
  const remote = useRemote('categories', () => analyticsService.categories())
  const [saved, setSaved] = useState<CategoryConfig | null>(null)
  const config = saved ?? remote.data
  const [app, setApp] = useState('')
  const [category, setCategory] = useState('')
  const [policy, setPolicy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const run = async (action: () => Promise<CategoryConfig>, okText: string) => {
    setBusy(true)
    setMessage(null)
    try {
      setSaved(await action())
      setMessage({ ok: true, text: okText })
      onChanged()
    } catch (e: unknown) {
      setMessage({ ok: false, text: toUserMessage(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="p-5">
      <div className="flex items-center gap-2">
        <Tag size={16} className="text-brand-600" aria-hidden />
        <h2 className="text-base font-semibold text-ink">Application categories and classification policy</h2>
      </div>
      {remote.error && <p role="alert" className="mt-2 text-sm text-red-600">{remote.error}</p>}
      {config && (
        <div className="mt-3 space-y-4">
          <p className="text-sm text-ink-muted">{config.note}</p>
          <div>
            <h3 className="text-sm font-medium text-ink">Policy</h3>
            {canEdit ? (
              <>
                <textarea aria-label="Classification policy" rows={3} maxLength={4000} className={`${field} mt-1 w-full`}
                  placeholder="Explain what categories mean here and how they are (and are not) used."
                  value={policy ?? config.classification_policy} onChange={(e) => setPolicy(e.target.value)} />
                <Button className="mt-2" disabled={busy || policy === null} onClick={() => void run(() => analyticsService.setPolicy(policy ?? ''), 'Policy saved.')}>Save policy</Button>
              </>
            ) : (
              <p className="mt-1 whitespace-pre-line text-sm text-ink">{config.classification_policy || 'The administrator has not written a policy yet.'}</p>
            )}
          </div>
          <div>
            <h3 className="text-sm font-medium text-ink">Categories</h3>
            {config.categories.length === 0 ? (
              <p className="mt-1 text-sm text-ink-muted">No categories yet. Every application is shown as uncategorized.</p>
            ) : (
              <ul className="mt-1 divide-y divide-line rounded-lg border border-line">
                {config.categories.map((c) => (
                  <li key={c.app_name} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <span><span className="font-medium text-ink">{c.app_name}</span> <span className="text-ink-muted">→ {c.category}</span></span>
                    {canEdit && (
                      <button type="button" aria-label={`Remove category of ${c.app_name}`} disabled={busy} className="text-ink-muted hover:text-red-600"
                        onClick={() => void run(() => analyticsService.setCategory(c.app_name, null), 'Category removed.')}><Trash2 size={15} aria-hidden /></button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {canEdit && (
              <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (app.trim() && category.trim()) void run(() => analyticsService.setCategory(app.trim(), category.trim()), 'Category saved.').then(() => { setApp(''); setCategory('') }) }}>
                <label className="flex flex-col gap-1 text-xs font-medium text-ink-muted">Application
                  <input list="analytics-app-names" className={field} value={app} onChange={(e) => setApp(e.target.value)} maxLength={255} />
                  <datalist id="analytics-app-names">{appNames.map((n) => <option key={n} value={n} />)}</datalist>
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-ink-muted">Category
                  <input className={field} value={category} onChange={(e) => setCategory(e.target.value)} maxLength={60} placeholder="e.g. Communication" />
                </label>
                <Button type="submit" variant="primary" disabled={busy || !app.trim() || !category.trim()}>Save category</Button>
              </form>
            )}
          </div>
          {message && <p role={message.ok ? 'status' : 'alert'} className={message.ok ? 'text-sm text-ink-muted' : 'text-sm text-red-600'}>{message.text}</p>}
        </div>
      )}
    </Card>
  )
}
