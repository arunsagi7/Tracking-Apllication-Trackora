import { isAxiosError } from 'axios'
import type { ApiErrorBody } from '@/types/auth'

const GENERIC = 'Something went wrong. Please try again.'

const cleanMessage = (m: string) => m.replace(/^Value error, /, '')

/**
 * Turns any thrown value into a short, user-safe sentence. Raw error objects, status text and
 * stack traces are never shown.
 */
export function toUserMessage(error: unknown): string {
  if (!isAxiosError<ApiErrorBody>(error)) return GENERIC

  if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
    return 'The server took too long to respond. Please try again.'
  }
  if (!error.response) {
    return 'Cannot reach the Trackora server. Check your connection or try again shortly.'
  }

  const { status, data } = error.response
  const message = data?.error?.message

  if (status === 429) return message ?? 'Too many attempts. Please wait a few minutes and try again.'
  if (status === 401) return message ?? 'Your session has expired. Please sign in again.'
  if (status === 403) return message ?? 'You do not have permission to do that.'
  if (status === 422) {
    const first = data?.error?.details?.[0]
    // Whole-body rules (e.g. password strength) arrive with field "body": show their message as-is.
    if (first?.message && (!first.field || first.field === 'body')) return cleanMessage(first.message)
    if (first?.field && first.message) {
      const field = first.field.replace(/^body\./, '').replace(/_/g, ' ')
      return `Please check the ${field}: ${first.message}`
    }
    return message ?? 'Some of the details you entered are not valid.'
  }
  if (status >= 500) return 'The server ran into a problem. Please try again in a moment.'
  return message ?? GENERIC
}

/** Maps backend 422 details (`body.employee_code`) to `{ employee_code: message }` so forms can mark the right field. */
export function toFieldErrors(error: unknown): Record<string, string> {
  if (!isAxiosError<ApiErrorBody>(error) || error.response?.status !== 422) return {}
  const out: Record<string, string> = {}
  for (const d of error.response.data?.error?.details ?? []) {
    let name = d.field?.split('.').pop()
    // The backend reports password-strength failures on the whole body; attach them to the password input.
    if ((!name || name === 'body') && d.message && /password/i.test(d.message)) name = 'password'
    if (name && name !== 'body' && d.message && !out[name]) out[name] = cleanMessage(d.message)
  }
  return out
}
