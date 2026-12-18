import type { TaskQuality } from '@/types/task'

/** HRMS review scale (5 levels, each with its default rating). Shown when reviewing new work. */
export const QUALITY_LEVELS: { value: TaskQuality; label: string; rating: number; color: string; pill: string }[] = [
  { value: 'EXCELLENT', label: 'Excellent', rating: 5, color: '#0d9488', pill: 'bg-[#dcfce7] border-[#bbf7d0] text-[#15803d]' },
  { value: 'GOOD', label: 'Good', rating: 4, color: '#14b8a6', pill: 'bg-[#dcfce7] border-[#bbf7d0] text-[#15803d]' },
  { value: 'SATISFACTORY', label: 'Satisfactory', rating: 3, color: '#2563eb', pill: 'bg-[#eff6ff] border-[#bfdbfe] text-[#1d4ed8]' },
  { value: 'BELOW_EXPECTATIONS', label: 'Below Expectations', rating: 2, color: '#d97706', pill: 'bg-[#fef3c7] border-[#fde68a] text-[#b45309]' },
  { value: 'UNSATISFACTORY', label: 'Unsatisfactory', rating: 1, color: '#dc2626', pill: 'bg-[#fef2f2] border-[#fecaca] text-[#dc2626]' },
]

/** Labels for every stored value, including reviews recorded before the HRMS scale. */
export const QUALITY_LABELS: Record<TaskQuality, string> = {
  EXCELLENT: 'Excellent',
  GOOD: 'Good',
  SATISFACTORY: 'Satisfactory',
  BELOW_EXPECTATIONS: 'Below Expectations',
  UNSATISFACTORY: 'Unsatisfactory',
  NEEDS_IMPROVEMENT: 'Needs Improvement',
  REWORK_NEEDED: 'Rework Needed',
  REJECTED: 'Rejected',
}

export const QUALITY_COLORS: Record<TaskQuality, string> = {
  EXCELLENT: '#0d9488',
  GOOD: '#14b8a6',
  SATISFACTORY: '#2563eb',
  BELOW_EXPECTATIONS: '#d97706',
  UNSATISFACTORY: '#dc2626',
  NEEDS_IMPROVEMENT: '#f59e0b',
  REWORK_NEEDED: '#d9469b',
  REJECTED: '#ef4444',
}
