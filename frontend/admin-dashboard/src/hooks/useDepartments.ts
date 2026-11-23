import { useCallback, useEffect, useState } from 'react'
import { departmentService } from '@/services/employeeService'
import type { Department } from '@/types/employee'
import { toUserMessage } from '@/utils/apiError'

interface Result {
  tick: number
  departments: Department[]
  error: string | null
}

/** Loads the organization's departments from the API; `reload` refreshes them on demand. */
export function useDepartments(enabled = true) {
  const [tick, setTick] = useState(0)
  const [result, setResult] = useState<Result | null>(null)

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    departmentService
      .listAll()
      .then((departments) => { if (!cancelled) setResult({ tick, departments, error: null }) })
      .catch((e: unknown) => { if (!cancelled) setResult({ tick, departments: [], error: toUserMessage(e) }) })
    return () => { cancelled = true }
  }, [tick, enabled])

  const reload = useCallback(() => setTick((t) => t + 1), [])
  return {
    departments: result?.departments ?? [],
    loading: enabled && result?.tick !== tick,
    error: result && result.tick === tick ? result.error : null,
    reload,
  }
}
