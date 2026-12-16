import { formatDisplayDate } from '@/utils/allocationDates'

export function formatReportHours(used: number, allotted: number | null | undefined): string {
  const usedStr = Number(used || 0).toFixed(2)
  const allottedStr = allotted == null ? '—' : Number(allotted).toFixed(2)
  return `${usedStr} / ${allottedStr}`
}

export function formatReportDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  return formatDisplayDate(iso)
}
