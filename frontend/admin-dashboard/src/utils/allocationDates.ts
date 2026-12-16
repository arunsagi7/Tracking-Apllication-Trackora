/** Date helpers shared by the task allocation, timeline and report views. */
export const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function localIso(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function parseIsoDate(value: string): Date {
  return new Date(`${value}T12:00:00`)
}

export function formatDisplayDate(value: string): string {
  const date = parseIsoDate(value)
  if (Number.isNaN(date.getTime())) return value
  const day = String(date.getDate()).padStart(2, '0')
  return `${day} ${SHORT_MONTHS[date.getMonth()]} ${date.getFullYear()}`
}

export function moveDate(value: string, days: number): string {
  const date = parseIsoDate(value)
  date.setDate(date.getDate() + days)
  return localIso(date)
}
