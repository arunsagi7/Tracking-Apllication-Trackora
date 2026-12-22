import { type ChangeEvent, useMemo, useState } from 'react'
import { Download, FileUp } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { Modal } from '@/components/common/Modal'
import { taskService } from '@/services/taskService'
import { toUserMessage } from '@/utils/apiError'
import { HEADERS, parseTaskRows, SAMPLE } from '@/utils/taskBulkUpload'
import { toCsvCell } from '@/utils/taskWorkspace'
import type { EmployeeRecord } from '@/types/employee'

function downloadTemplate() {
  const csv = [HEADERS.join(','), ...SAMPLE.map((r) => r.map(toCsvCell).join(','))].join('\r\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'trackora-task-upload-template.csv'
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

type RowResult = 'pending' | 'ok' | string

interface Props {
  employees: EmployeeRecord[]
  onClose: () => void
  onDone: () => void
}

export function BulkUploadTasksModal({ employees, onClose, onDone }: Props) {
  const [fileName, setFileName] = useState('')
  const [text, setText] = useState('')
  const [readError, setReadError] = useState<string | null>(null)
  const [results, setResults] = useState<Record<number, RowResult>>({})
  const [busy, setBusy] = useState(false)
  const [finished, setFinished] = useState(false)

  const rows = useMemo(() => (text ? parseTaskRows(text, employees) : []), [text, employees])
  const valid = rows.filter((r) => r.input)
  const invalid = rows.length - valid.length
  const created = Object.values(results).filter((r) => r === 'ok').length

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setReadError(null)
    setResults({})
    setFinished(false)
    if (!/\.csv$/i.test(file.name)) {
      setReadError('Please choose a .csv file. In Excel use File → Save As → CSV (Comma delimited).')
      return
    }
    try {
      setFileName(file.name)
      setText(await file.text())
    } catch (err) {
      setReadError(toUserMessage(err))
    }
  }

  const upload = async () => {
    setBusy(true)
    for (const row of valid) {
      setResults((r) => ({ ...r, [row.line]: 'pending' }))
      try {
        await taskService.create(row.input!)
        setResults((r) => ({ ...r, [row.line]: 'ok' }))
      } catch (err) {
        setResults((r) => ({ ...r, [row.line]: toUserMessage(err) }))
      }
    }
    setBusy(false)
    setFinished(true)
    onDone()
  }

  return (
    <Modal title="Bulk upload tasks" description="Create many tasks at once from a CSV file." onClose={onClose} busy={busy}>
      <div className="space-y-4 px-6 py-5">
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[#D14E9A] px-3.5 py-2 text-sm font-medium text-white shadow-card hover:bg-[#B83681]">
            <FileUp size={16} aria-hidden /> Choose CSV file
            <input type="file" accept=".csv,text/csv" className="sr-only" aria-label="CSV file" onChange={(e) => void onFile(e)} disabled={busy} />
          </label>
          <Button variant="secondary" onClick={downloadTemplate}>
            <Download size={15} aria-hidden /> Download template
          </Button>
          {fileName && <span className="text-sm text-ink-muted">{fileName}</span>}
        </div>
        <p className="text-xs text-ink-muted">
          Columns: {HEADERS.join(', ')}. “Assign To” can be the employee code, email or full name.
        </p>
        {readError && <p className="text-sm text-rose-600">{readError}</p>}

        {rows.length > 0 && (
          <>
            <p className="text-sm text-ink">
              <strong>{valid.length}</strong> ready{invalid > 0 && <>, <strong className="text-rose-600">{invalid}</strong> with problems (skipped)</>}
              {finished && <> · <strong className="text-emerald-700">{created}</strong> created</>}
            </p>
            <div className="max-h-72 overflow-auto rounded-lg border border-line">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-50 text-left text-ink-faint">
                  <tr>
                    <th className="px-3 py-2 font-medium">Row</th>
                    <th className="px-3 py-2 font-medium">Task</th>
                    <th className="px-3 py-2 font-medium">Assignee</th>
                    <th className="px-3 py-2 font-medium">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const res = results[r.line]
                    return (
                      <tr key={r.line} className="border-t border-line/70">
                        <td className="px-3 py-1.5 text-ink-muted">{r.line}</td>
                        <td className="px-3 py-1.5 text-ink">{r.label}</td>
                        <td className="px-3 py-1.5 text-ink-muted">{r.assignee}</td>
                        <td className="px-3 py-1.5">
                          {r.error ? <span className="text-rose-600">{r.error}</span>
                            : res === 'ok' ? <span className="text-emerald-700">Created</span>
                              : res === 'pending' ? <span className="text-ink-muted">Creating…</span>
                                : res ? <span className="text-rose-600">{res}</span>
                                  : <span className="text-ink-muted">Ready</span>}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={onClose} disabled={busy}>{finished ? 'Close' : 'Cancel'}</Button>
          {!finished && (
            <Button variant="primary" className="!bg-[#D14E9A] hover:!bg-[#B83681]" disabled={busy || valid.length === 0} onClick={() => void upload()}>
              {busy ? 'Uploading…' : `Create ${valid.length} task${valid.length === 1 ? '' : 's'}`}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  )
}
