import { AlertCircle, Loader2 } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Modal } from '@/components/common/Modal'
import { departmentService } from '@/services/employeeService'
import type { Department } from '@/types/employee'
import { toFieldErrors, toUserMessage } from '@/utils/apiError'
import { cn } from '@/utils/cn'
import { isAxiosError } from 'axios'

interface Props {
  /** Present = edit; absent = create. */
  department?: Department
  onClose: () => void
  onSaved: (saved: Department) => void
}

const fieldClass = (invalid: boolean) =>
  cn(
    'w-full rounded-lg border bg-white px-3 py-2 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:ring-2',
    invalid ? 'border-red-400 focus:ring-red-200' : 'border-line focus:border-brand-500 focus:ring-brand-100',
  )

export function DepartmentFormModal({ department, onClose, onSaved }: Props) {
  const creating = !department
  const [name, setName] = useState(department?.name ?? '')
  const [description, setDescription] = useState(department?.description ?? '')
  const [errors, setErrors] = useState<{ name?: string; description?: string }>({})
  const [apiError, setApiError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    const cleanName = name.trim()
    const cleanDescription = description.trim()
    const found: typeof errors = {}
    if (!cleanName) found.name = 'Department name is required.'
    else if (cleanName.length > 120) found.name = 'Use 120 characters or fewer.'
    setErrors(found)
    setApiError(null)
    if (found.name) return

    setSaving(true)
    try {
      let saved: Department
      if (creating) {
        saved = await departmentService.create({ name: cleanName, description: cleanDescription || null })
      } else {
        const changes: { name?: string; description?: string | null } = {}
        if (cleanName !== department.name) changes.name = cleanName
        if (cleanDescription !== (department.description ?? '')) changes.description = cleanDescription || null
        if (Object.keys(changes).length === 0) {
          setApiError('Nothing was changed.')
          setSaving(false)
          return
        }
        saved = await departmentService.update(department.id, changes)
      }
      onSaved(saved)
    } catch (error) {
      const message = toUserMessage(error)
      const fieldErrors = toFieldErrors(error)
      if (isAxiosError(error) && error.response?.status === 409) {
        // Duplicate name: attach the backend's message to the name input.
        setErrors({ name: message })
        setApiError(null)
      } else if (Object.keys(fieldErrors).length > 0) {
        setErrors(fieldErrors)
        setApiError('Please fix the highlighted fields.')
      } else {
        setApiError(message)
      }
      setSaving(false)
    }
  }

  return (
    <Modal title={creating ? 'Add department' : 'Edit department'} description={creating ? 'Department names must be unique in your organization.' : department.name} onClose={onClose} busy={saving}>
      <form onSubmit={handleSubmit} noValidate>
        <div className="space-y-4 px-6 py-5">
          {apiError && (
            <div role="alert" className="flex gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800">
              <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden />
              <p>{apiError}</p>
            </div>
          )}
          <div>
            <label htmlFor="dept_name" className="mb-1 block text-sm font-medium text-ink">Department name *</label>
            <input id="dept_name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} aria-invalid={!!errors.name} aria-describedby={errors.name ? 'dept_name-error' : undefined} className={fieldClass(!!errors.name)} placeholder="Engineering" autoComplete="off" />
            {errors.name && <p id="dept_name-error" className="mt-1 text-xs text-red-600">{errors.name}</p>}
          </div>
          <div>
            <label htmlFor="dept_description" className="mb-1 block text-sm font-medium text-ink">Description</label>
            <textarea id="dept_description" value={description} onChange={(e) => setDescription(e.target.value)} rows={4} className={fieldClass(!!errors.description)} placeholder="What this department does (optional)" />
            {errors.description && <p className="mt-1 text-xs text-red-600">{errors.description}</p>}
          </div>
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-6 py-4">
          <button type="button" onClick={onClose} disabled={saving} className="rounded-lg border border-line bg-white px-4 py-2 text-sm font-medium text-ink hover:bg-slate-50 disabled:opacity-50">Cancel</button>
          <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-70">
            {saving && <Loader2 size={16} className="animate-spin" aria-hidden />}
            {creating ? 'Add department' : 'Save changes'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
