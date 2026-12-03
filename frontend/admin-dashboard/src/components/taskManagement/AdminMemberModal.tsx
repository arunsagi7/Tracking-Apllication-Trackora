import { type FormEvent, useState } from 'react'
import { AlertCircle, ShieldCheck, X } from 'lucide-react'
import { adminService } from '@/services/employeeService'
import type { AdminMember } from '@/types/employee'
import { toUserMessage } from '@/utils/apiError'

interface Props {
  admin?: AdminMember
  isSelf?: boolean
  onClose: () => void
  onSaved: (saved: AdminMember) => void
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function AdminMemberModal({ admin, isSelf = false, onClose, onSaved }: Props) {
  const isEdit = Boolean(admin)
  const [fullName, setFullName] = useState(admin?.full_name ?? '')
  const [email, setEmail] = useState(admin?.email ?? '')
  const [password, setPassword] = useState('')
  const [isActive, setIsActive] = useState(admin?.is_active ?? true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (saving) return
    setError(null)

    const cleanName = fullName.trim()
    const cleanEmail = email.trim()

    if (!cleanName) {
      setError('Admin name is required.')
      return
    }
    if (!cleanEmail || !EMAIL_RE.test(cleanEmail)) {
      setError('Valid email address is required.')
      return
    }
    if (!isEdit) {
      if (!password || password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
        setError('Password must be 8+ characters and contain at least one letter and one digit.')
        return
      }
    }

    setSaving(true)
    try {
      const saved =
        isEdit && admin
          ? await adminService.update(admin.id, {
              full_name: cleanName,
              email: cleanEmail,
              is_active: isActive,
            })
          : await adminService.create({
              full_name: cleanName,
              email: cleanEmail,
              password,
              is_active: isActive,
            })
      onSaved(saved)
    } catch (err) {
      setError(toUserMessage(err))
      setSaving(false)
    }
  }

  const inputCls =
    'h-[38px] w-full rounded-lg border border-[#EAECEF] bg-[#F3F4F6] px-3 text-[13px] text-[#1F2937] outline-none placeholder:text-[#9CA3AF] focus:border-[#D14E9A] focus:bg-white'
  const labelCls =
    'mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.06em] text-[#1F2937]'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-[560px] overflow-hidden rounded-2xl border border-[#EAECEF] bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#EAECEF] px-6 py-4">
          <div className="flex items-center gap-2">
            <ShieldCheck size={18} className="text-[#D14E9A]" />
            <h2 className="text-[16px] font-bold text-[#1F2937]">
              {isEdit ? 'Edit Admin' : 'Add Admin'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg p-1 text-[#6B7280] hover:bg-slate-100"
            aria-label="Close modal"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate>
          <div className="space-y-4 px-6 py-5">
            {error && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700"
              >
                <AlertCircle size={15} className="shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className={labelCls}>Name *</label>
                <input
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Divya"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Email *</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@company.com"
                  className={inputCls}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {!isEdit ? (
                <div>
                  <label className={labelCls}>Password *</label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="8+ chars, letter & digit"
                    className={inputCls}
                  />
                </div>
              ) : (
                <div>
                  <label className={labelCls}>Password</label>
                  <div className="flex h-[38px] items-center rounded-lg border border-[#EAECEF] bg-[#F8F9FA] px-3 text-xs text-[#6B7280]">
                    Use table &ldquo;Password&rdquo; button to reset
                  </div>
                </div>
              )}

              <div>
                <label className={labelCls}>Is Active</label>
                <div className="flex h-[38px] items-center gap-3">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isActive}
                    disabled={isSelf}
                    onClick={() => setIsActive((v) => !v)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                      isActive ? 'bg-[#D14E9A]' : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                        isActive ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                  <span className="text-xs font-semibold text-[#1F2937]">
                    {isActive ? 'Active' : 'Inactive'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2.5 border-t border-[#EAECEF] bg-[#F8F9FA] px-6 py-3.5">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded-lg border border-[#EAECEF] bg-white px-4 py-2 text-xs font-semibold text-[#4B5563] hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-[#D14E9A] px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#B83681] disabled:opacity-50"
            >
              {saving ? 'Saving…' : isEdit ? 'Save Changes' : 'Add Admin'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
