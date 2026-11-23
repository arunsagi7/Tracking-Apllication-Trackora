import { useMemo, useState } from 'react'
import type { AnalyticsParams } from '@/types/analytics'
import { type Preset, presetRange } from '@/utils/analytics'

/** The filters shared by every analytics tab. `params` is what is sent to the API; `key` changes when they do. */
export function useAnalyticsFilters(initialPreset: Preset = '7d') {
  const [preset, setPreset] = useState<Preset>(initialPreset)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [departmentId, setDepartmentId] = useState('')
  const [employeeId, setEmployeeId] = useState('')

  const customIncomplete = preset === 'custom' && (!from || !to || from > to)
  const params = useMemo<AnalyticsParams>(
    () => ({ ...presetRange(preset, from, to), department_id: departmentId || undefined, employee_id: employeeId || undefined }),
    [preset, from, to, departmentId, employeeId],
  )
  return {
    preset, from, to, departmentId, employeeId, params, customIncomplete,
    key: JSON.stringify(params),
    setPreset, setFrom, setTo,
    // changing the department invalidates a previously chosen employee
    setDepartmentId: (v: string) => { setDepartmentId(v); setEmployeeId('') },
    setEmployeeId,
  }
}

export type AnalyticsFilters = ReturnType<typeof useAnalyticsFilters>
