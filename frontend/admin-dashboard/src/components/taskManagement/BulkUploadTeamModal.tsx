import { type ChangeEvent, useMemo, useState } from 'react'
import {
  ArrowLeft,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileSpreadsheet,
  Link2,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react'
import { employeeService } from '@/services/employeeService'
import type {
  AdminMember,
  Department,
  EmployeeBulkItemInput,
  EmployeeBulkRowResult,
  EmployeeRecord,
} from '@/types/employee'
import { toUserMessage } from '@/utils/apiError'
import { fullName } from '@/utils/employee'

interface BulkRow {
  key: string
  employee_code: string
  first_name: string
  last_name: string
  email: string
  department_name: string
  designation: string
  role: 'EMPLOYEE' | 'TEAM_LEAD' | 'MANAGER'
  reports_to_user_id: string
  password: string
  is_active: boolean
}

interface ValidatedRow extends BulkRow {
  isValid: boolean
  errorMsg: string
  serverOutcome?: EmployeeBulkRowResult
}

interface Props {
  open: boolean
  departments: Department[]
  existingMembers: EmployeeRecord[]
  admins: AdminMember[]
  onClose: () => void
  onSuccess: () => void
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const CODE_RE = /^[A-Za-z0-9._-]+$/

function emptyRow(idx: number, defaultDept: string, defaultAdminId: string): BulkRow {
  return {
    key: `row-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    employee_code: `TM-${100 + idx}`,
    first_name: '',
    last_name: '',
    email: '',
    department_name: defaultDept,
    designation: '',
    role: 'EMPLOYEE',
    reports_to_user_id: defaultAdminId,
    password: '',
    is_active: true,
  }
}

function sampleRows(defaultDept: string, defaultAdminId: string): BulkRow[] {
  return [
    {
      key: `sample-1-${Date.now()}`,
      employee_code: 'TM-101',
      first_name: 'Priya',
      last_name: 'Patel',
      email: 'priya.patel@company.com',
      department_name: defaultDept,
      designation: 'Developer',
      role: 'EMPLOYEE',
      reports_to_user_id: defaultAdminId,
      password: 'Welcome@123',
      is_active: true,
    },
    {
      key: `sample-2-${Date.now()}`,
      employee_code: 'TM-102',
      first_name: 'Arun',
      last_name: 'Kumar',
      email: 'arun.kumar@company.com',
      department_name: defaultDept,
      designation: 'Designer',
      role: 'EMPLOYEE',
      reports_to_user_id: defaultAdminId,
      password: 'Welcome@123',
      is_active: true,
    },
  ]
}

function splitDelimitedLine(line: string, delimiter: '\t' | ','): string[] {
  if (delimiter === '\t') return line.split('\t').map((c) => c.trim())
  const cells: string[] = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"'
        i += 1
      } else {
        inQuotes = !inQuotes
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  cells.push(current.trim())
  return cells
}

export function BulkUploadTeamModal({
  open,
  departments,
  existingMembers,
  admins,
  onClose,
  onSuccess,
}: Props) {
  const defaultDept = departments[0]?.name ?? ''
  const defaultAdminId = admins[0]?.id ?? ''

  const [viewMode, setViewMode] = useState<'sheet' | 'preview'>('sheet')
  const [rows, setRows] = useState<BulkRow[]>(() => sampleRows(defaultDept, defaultAdminId))
  const [selectedKeys, setSelectedKeys] = useState<string[]>([])
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const [sheetLinkOpen, setSheetLinkOpen] = useState(false)
  const [sheetUrl, setSheetUrl] = useState('')
  const [fetchingSheet, setFetchingSheet] = useState(false)
  const [importing, setImporting] = useState(false)
  const [banner, setBanner] = useState<{ tone: 'info' | 'error' | 'success'; text: string } | null>(null)
  const [serverResults, setServerResults] = useState<Record<string, EmployeeBulkRowResult>>({})

  const existingEmails = useMemo(
    () => new Set(existingMembers.map((m) => m.user.email.toLowerCase())),
    [existingMembers],
  )
  const existingCodes = useMemo(
    () => new Set(existingMembers.map((m) => m.employee_code.toLowerCase())),
    [existingMembers],
  )
  const teamLeads = useMemo(
    () => existingMembers.filter((m) => m.user.role === 'TEAM_LEAD' || m.user.role === 'MANAGER'),
    [existingMembers],
  )
  const reporterNameLookup = useMemo(() => {
    const map = new Map<string, string>()
    for (const a of admins) {
      if (a.full_name) map.set(a.full_name.trim().toLowerCase(), a.id)
      map.set(a.email.trim().toLowerCase(), a.id)
    }
    for (const tl of teamLeads) {
      map.set(fullName(tl).trim().toLowerCase(), tl.user_id)
      map.set(tl.user.email.trim().toLowerCase(), tl.user_id)
    }
    return map
  }, [admins, teamLeads])

  const deptByName = useMemo(() => {
    const map = new Map<string, string>()
    for (const d of departments) {
      map.set(d.name.trim().toLowerCase(), d.id)
    }
    return map
  }, [departments])

  const validatedRows = useMemo<ValidatedRow[]>(() => {
    const seenEmails = new Set<string>()
    const seenCodes = new Set<string>()
    const tlIds = new Set(teamLeads.map((t) => t.user_id))

    return rows.map((row) => {
      const code = row.employee_code.trim()
      const first = row.first_name.trim()
      const mail = row.email.trim().toLowerCase()
      let isValid = true
      let errorMsg = ''

      if (!code) {
        isValid = false
        errorMsg = 'Member ID is required'
      } else if (!CODE_RE.test(code)) {
        isValid = false
        errorMsg = 'Member ID must use letters, numbers, ., _, -'
      } else if (!first) {
        isValid = false
        errorMsg = 'First name is required'
      } else if (!mail || !EMAIL_RE.test(mail)) {
        isValid = false
        errorMsg = 'Valid email is required'
      } else if (seenCodes.has(code.toLowerCase()) || existingCodes.has(code.toLowerCase())) {
        isValid = false
        errorMsg = `Duplicate Member ID "${code}"`
      } else if (seenEmails.has(mail) || existingEmails.has(mail)) {
        isValid = false
        errorMsg = `Email "${mail}" already exists`
      } else if (
        row.password &&
        (row.password.length < 8 || !/[A-Za-z]/.test(row.password) || !/\d/.test(row.password))
      ) {
        isValid = false
        errorMsg = 'Password needs 8+ chars with a letter & digit'
      } else if (row.role !== 'EMPLOYEE' && row.reports_to_user_id && tlIds.has(row.reports_to_user_id)) {
        isValid = false
        errorMsg = 'Managers and Team Leads must report to an Admin'
      }

      if (code) seenCodes.add(code.toLowerCase())
      if (mail) seenEmails.add(mail)

      return {
        ...row,
        isValid,
        errorMsg,
        serverOutcome: serverResults[row.key],
      }
    })
  }, [rows, existingCodes, existingEmails, teamLeads, serverResults])

  if (!open) return null

  const updateRow = (key: string, patch: Partial<BulkRow>) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  }

  const removeRow = (key: string) => {
    setRows((prev) =>
      prev.length <= 1 ? [emptyRow(1, defaultDept, defaultAdminId)] : prev.filter((r) => r.key !== key),
    )
  }

  const parseDelimitedText = (text: string, replaceExisting = false) => {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
    if (lines.length === 0) {
      setBanner({ tone: 'error', text: 'No rows found in the provided data.' })
      return
    }

    const delimiter: '\t' | ',' = lines[0].includes('\t') ? '\t' : ','
    const parsed: BulkRow[] = []

    lines.forEach((line, idx) => {
      const cols = splitDelimitedLine(line, delimiter)
      const c0 = (cols[0] ?? '').toLowerCase()
      const c1 = (cols[1] ?? '').toLowerCase()
      const c2 = (cols[2] ?? '').toLowerCase()
      if (
        idx === 0 &&
        (c0.includes('id') || c0.includes('code') || c1.includes('name') || c2.includes('email'))
      ) {
        return
      }

      const [
        code = '',
        firstOrFull = '',
        third = '',
        fourth = '',
        fifth = '',
        sixth = '',
        seventh = '',
        eighth = '',
        ninth = '',
      ] = cols

      // Support both 8-col HRMS format (Member ID, Full Name, Email, Dept, Role, Reporting To, Password, Active)
      // and 9-col explicit format (Code, First Name, Last Name, Email, Dept, Designation, Role, Reporting To, Password)
      let firstName = firstOrFull
      let lastName = ''
      let mail = third
      let deptName = fourth
      let designation = ''
      let roleRaw = fifth
      let reporterRaw = sixth
      let pwd = seventh
      let activeRaw = eighth

      if (!EMAIL_RE.test(third) && EMAIL_RE.test(fourth)) {
        lastName = third
        mail = fourth
        deptName = fifth
        designation = sixth
        roleRaw = seventh
        reporterRaw = eighth
        pwd = ninth
        activeRaw = 'true'
      } else if (firstOrFull.includes(' ')) {
        const parts = firstOrFull.trim().split(/\s+/)
        firstName = parts[0]
        lastName = parts.slice(1).join(' ')
      }

      const cleanRole = roleRaw.trim().toUpperCase()
      const role: 'EMPLOYEE' | 'TEAM_LEAD' | 'MANAGER' =
        cleanRole === 'TL' || cleanRole === 'TEAM_LEAD' || cleanRole.includes('TEAM LEAD')
          ? 'TEAM_LEAD'
          : cleanRole === 'MANAGER'
            ? 'MANAGER'
            : 'EMPLOYEE'
      const reporterId =
        reporterNameLookup.get(reporterRaw.trim().toLowerCase()) ?? defaultAdminId
      const isActive = !['false', '0', 'no', 'inactive'].includes((activeRaw || 'true').toLowerCase())

      parsed.push({
        key: `imp-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
        employee_code: code || `TM-${100 + idx + 1}`,
        first_name: firstName,
        last_name: lastName,
        email: mail,
        department_name: deptName || defaultDept,
        designation,
        role,
        reports_to_user_id: reporterId,
        password: pwd,
        is_active: isActive,
      })
    })

    if (parsed.length === 0) {
      setBanner({ tone: 'error', text: 'Could not parse any member rows.' })
      return
    }

    setRows((prev) => (replaceExisting ? parsed : [...prev, ...parsed]))
    setServerResults({})
    setBanner({ tone: 'success', text: `Loaded ${parsed.length} row(s) into the editor.` })
  }

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        parseDelimitedText(reader.result, true)
      }
    }
    reader.readAsText(file)
    e.target.value = ''
  }

  const handleGoogleSheetImport = async () => {
    const match = sheetUrl.match(/spreadsheets\/d\/([a-zA-Z0-9-_]+)/)
    if (!match?.[1]) {
      setBanner({
        tone: 'error',
        text: 'Invalid Google Sheet link. Use https://docs.google.com/spreadsheets/d/.../edit',
      })
      return
    }
    setFetchingSheet(true)
    setBanner(null)
    try {
      const csvUrl = `https://docs.google.com/spreadsheets/d/${match[1]}/gviz/tq?tqx=out:csv`
      const resp = await fetch(csvUrl)
      if (!resp.ok) {
        throw new Error('Failed to fetch Google Sheet. Share it as "Anyone with the link can view".')
      }
      const csvText = await resp.text()
      parseDelimitedText(csvText, true)
      setSheetLinkOpen(false)
      setSheetUrl('')
    } catch (err) {
      setBanner({ tone: 'error', text: toUserMessage(err) })
    } finally {
      setFetchingSheet(false)
    }
  }

  const downloadTemplate = () => {
    const sampleDept = defaultDept || 'Engineering'
    const sampleAdmin = admins[0]?.full_name || admins[0]?.email || 'Admin'
    const csv = [
      'Member ID,First Name,Last Name,Email,Department,Designation,Role,Reporting To,Password',
      `TM-101,Priya,Patel,priya.tl@company.com,${sampleDept},Team Lead,MANAGER,${sampleAdmin},Welcome@123`,
      `TM-102,Arun,Kumar,arun.dev@company.com,${sampleDept},Developer,EMPLOYEE,Priya Patel,Welcome@123`,
    ].join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'trackora-team-template.csv'
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }

  const openPreview = () => {
    setServerResults({})
    const validKeys = validatedRows.filter((r) => r.isValid).map((r) => r.key)
    setSelectedKeys(validKeys)
    setViewMode('preview')
    setBanner(null)
  }

  const validPreviewCount = validatedRows.filter((r) => r.isValid).length
  const invalidPreviewCount = validatedRows.length - validPreviewCount
  const selectedValidRows = validatedRows.filter(
    (r) => selectedKeys.includes(r.key) && r.isValid && r.serverOutcome?.status !== 'created',
  )

  const handleConfirmImport = async () => {
    if (selectedValidRows.length === 0 || importing) return
    setImporting(true)
    setBanner(null)
    try {
      const payload: EmployeeBulkItemInput[] = selectedValidRows.map((row) => {
        const deptName = row.department_name.trim()
        const deptId = deptName ? deptByName.get(deptName.toLowerCase()) : undefined
        return {
          employee_code: row.employee_code.trim(),
          first_name: row.first_name.trim(),
          last_name: row.last_name.trim() || null,
          email: row.email.trim(),
          ...(deptId ? { department_id: deptId } : deptName ? { department_name: deptName } : {}),
          reports_to_user_id: row.reports_to_user_id || null,
          designation: row.designation.trim() || null,
          employment_status: row.is_active ? 'ACTIVE' : 'INACTIVE',
          role: row.role,
          ...(row.password.trim() ? { password: row.password.trim() } : {}),
        }
      })

      const resp = await employeeService.bulkCreate({
        employees: payload,
        create_missing_departments: true,
      })

      const nextMap: Record<string, EmployeeBulkRowResult> = { ...serverResults }
      resp.results.forEach((result) => {
        const row = selectedValidRows[result.index]
        if (row) nextMap[row.key] = result
      })
      setServerResults(nextMap)

      setBanner({
        tone: resp.failed_count > 0 ? 'info' : 'success',
        text: `Imported ${resp.created_count} member(s)${
          resp.failed_count > 0 ? `, ${resp.failed_count} failed — check row status below.` : '!'
        }`,
      })
      if (resp.created_count > 0) onSuccess()
    } catch (err) {
      setBanner({ tone: 'error', text: toUserMessage(err) })
    } finally {
      setImporting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]">
      <div className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-[#EAECEF] bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#EAECEF] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#D14E9A]/10 text-[#D14E9A]">
              <FileSpreadsheet size={18} />
            </div>
            <div>
              <h2 className="text-[16px] font-bold text-[#1F2937]">
                Bulk Upload Team Members{' '}
                <span className="ml-1 rounded-full bg-[#FDF2F8] px-2.5 py-0.5 text-[11px] font-bold text-[#D14E9A]">
                  {viewMode === 'sheet' ? 'Step 1 · Sheet Editor' : 'Step 2 · Preview & Import'}
                </span>
              </h2>
              <p className="text-xs text-[#6B7280]">
                Upload CSV, paste from Excel, or link a public Google Sheet, then preview & import.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={importing}
            className="rounded-lg p-1.5 text-[#6B7280] hover:bg-slate-100"
            aria-label="Close bulk upload"
          >
            <X size={18} />
          </button>
        </div>

        {/* Step 1 Toolbar */}
        {viewMode === 'sheet' ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-[#EAECEF] bg-[#F8F9FA] px-6 py-3">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#D14E9A] bg-white px-3 py-1.5 text-xs font-semibold text-[#D14E9A] hover:bg-[#FDF2F8]">
              <Upload size={13} />
              Upload CSV
              <input type="file" accept=".csv,.tsv,.txt" onChange={handleFileUpload} className="hidden" />
            </label>

            <button
              type="button"
              onClick={() => {
                setPasteOpen((v) => !v)
                setSheetLinkOpen(false)
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#EAECEF] bg-white px-3 py-1.5 text-xs font-semibold text-[#1F2937] hover:border-[#D14E9A] hover:text-[#D14E9A]"
            >
              <ClipboardPaste size={13} />
              Paste from Sheet
            </button>

            <button
              type="button"
              onClick={() => {
                setSheetLinkOpen((v) => !v)
                setPasteOpen(false)
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#EAECEF] bg-white px-3 py-1.5 text-xs font-semibold text-[#1F2937] hover:border-[#D14E9A] hover:text-[#D14E9A]"
            >
              <Link2 size={13} />
              Google Sheet URL
            </button>

            <button
              type="button"
              onClick={downloadTemplate}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#EAECEF] bg-white px-3 py-1.5 text-xs font-semibold text-[#6B7280] hover:text-[#1F2937]"
            >
              <Download size={13} />
              Sample CSV
            </button>

            <button
              type="button"
              onClick={() => {
                setRows(sampleRows(defaultDept, defaultAdminId))
                setServerResults({})
                setBanner({ tone: 'info', text: 'Reset to sample rows.' })
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#EAECEF] bg-white px-3 py-1.5 text-xs font-semibold text-[#6B7280] hover:text-[#1F2937]"
            >
              <RotateCcw size={13} />
              Reset Sample
            </button>

            <button
              type="button"
              onClick={() =>
                setRows((prev) => [...prev, emptyRow(prev.length + 1, defaultDept, defaultAdminId)])
              }
              className="ml-auto inline-flex items-center gap-1 rounded-lg bg-[#D14E9A]/10 px-3 py-1.5 text-xs font-semibold text-[#D14E9A] hover:bg-[#D14E9A]/20"
            >
              <Plus size={13} /> Add Row
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EAECEF] bg-[#F8F9FA] px-6 py-3">
            <button
              type="button"
              onClick={() => setViewMode('sheet')}
              disabled={importing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#EAECEF] bg-white px-3 py-1.5 text-xs font-semibold text-[#1F2937] hover:border-[#D14E9A] hover:text-[#D14E9A]"
            >
              <ArrowLeft size={13} /> Back to Sheet Editor
            </button>
            <div className="flex items-center gap-2 text-xs font-semibold">
              <span className="rounded-full bg-emerald-50 px-3 py-1 text-emerald-700">
                {validPreviewCount} Valid
              </span>
              {invalidPreviewCount > 0 && (
                <span className="rounded-full bg-rose-50 px-3 py-1 text-rose-700">
                  {invalidPreviewCount} Invalid
                </span>
              )}
              <span className="rounded-full bg-[#FDF2F8] px-3 py-1 text-[#D14E9A]">
                {selectedValidRows.length} Selected
              </span>
            </div>
          </div>
        )}

        {/* Clipboard Paste Drawer */}
        {pasteOpen && viewMode === 'sheet' && (
          <div className="border-b border-[#EAECEF] bg-[#FDF2F8]/60 px-6 py-3">
            <p className="mb-1.5 text-xs font-semibold text-[#1F2937]">
              Paste rows from Excel or Google Sheets (Code, First Name, Last Name, Email, Department, Designation, Role, Reporting To, Password):
            </p>
            <textarea
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              rows={3}
              placeholder="TM-201,John,Doe,john@company.com,Engineering,Developer,EMPLOYEE,Admin,Welcome@123"
              className="w-full rounded-lg border border-[#FBCFE8] bg-white p-2 text-xs text-[#1F2937] outline-none focus:border-[#D14E9A]"
            />
            <div className="mt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setPasteOpen(false)
                  setPasteText('')
                }}
                className="rounded-lg border border-[#EAECEF] bg-white px-3 py-1 text-xs font-medium text-[#6B7280]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  parseDelimitedText(pasteText, false)
                  setPasteOpen(false)
                  setPasteText('')
                }}
                className="rounded-lg bg-[#D14E9A] px-3 py-1 text-xs font-semibold text-white"
              >
                Add Pasted Rows
              </button>
            </div>
          </div>
        )}

        {/* Google Sheet URL Drawer */}
        {sheetLinkOpen && viewMode === 'sheet' && (
          <div className="border-b border-[#EAECEF] bg-[#FDF2F8]/60 px-6 py-3">
            <p className="mb-1.5 text-xs font-semibold text-[#1F2937]">
              Paste public Google Sheet URL (share setting must be &ldquo;Anyone with the link can view&rdquo;):
            </p>
            <div className="flex flex-wrap gap-2">
              <input
                value={sheetUrl}
                onChange={(e) => setSheetUrl(e.target.value)}
                placeholder="https://docs.google.com/spreadsheets/d/..."
                className="flex-1 rounded-lg border border-[#FBCFE8] bg-white px-3 py-1.5 text-xs outline-none focus:border-[#D14E9A]"
              />
              <button
                type="button"
                onClick={() => setSheetLinkOpen(false)}
                className="rounded-lg border border-[#EAECEF] bg-white px-3 py-1.5 text-xs font-medium text-[#6B7280]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={fetchingSheet}
                onClick={() => void handleGoogleSheetImport()}
                className="rounded-lg bg-[#D14E9A] px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                {fetchingSheet ? 'Loading…' : 'Load Sheet'}
              </button>
            </div>
          </div>
        )}

        {banner && (
          <div
            className={`border-b border-[#EAECEF] px-6 py-2 text-xs font-semibold ${
              banner.tone === 'error'
                ? 'bg-rose-50 text-rose-700'
                : banner.tone === 'success'
                  ? 'bg-emerald-50 text-emerald-800'
                  : 'bg-blue-50 text-blue-700'
            }`}
          >
            {banner.text}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-auto p-4">
          {viewMode === 'sheet' ? (
            <table className="w-full min-w-[1040px] border-collapse text-xs">
              <thead>
                <tr className="bg-[#F3F4F6] text-left text-[10px] font-bold uppercase tracking-[0.05em] text-[#6B7280]">
                  <th className="px-2 py-2">Member ID *</th>
                  <th className="px-2 py-2">First Name *</th>
                  <th className="px-2 py-2">Last Name</th>
                  <th className="px-2 py-2">Email *</th>
                  <th className="px-2 py-2">Department</th>
                  <th className="px-2 py-2">Designation</th>
                  <th className="px-2 py-2">Role</th>
                  <th className="px-2 py-2">Reporting To</th>
                  <th className="px-2 py-2">Password</th>
                  <th className="px-2 py-2">Active</th>
                  <th className="px-2 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EAECEF]">
                {rows.map((row) => {
                  const inputCls =
                    'w-full rounded-md border border-[#EAECEF] bg-white px-2 py-1.5 text-xs text-[#1F2937] outline-none focus:border-[#D14E9A]'
                  return (
                    <tr key={row.key}>
                      <td className="p-1.5">
                        <input
                          value={row.employee_code}
                          onChange={(e) => updateRow(row.key, { employee_code: e.target.value })}
                          className={inputCls}
                        />
                      </td>
                      <td className="p-1.5">
                        <input
                          value={row.first_name}
                          onChange={(e) => updateRow(row.key, { first_name: e.target.value })}
                          placeholder="First name"
                          className={inputCls}
                        />
                      </td>
                      <td className="p-1.5">
                        <input
                          value={row.last_name}
                          onChange={(e) => updateRow(row.key, { last_name: e.target.value })}
                          placeholder="Last name"
                          className={inputCls}
                        />
                      </td>
                      <td className="p-1.5">
                        <input
                          value={row.email}
                          onChange={(e) => updateRow(row.key, { email: e.target.value })}
                          placeholder="name@company.com"
                          className={inputCls}
                        />
                      </td>
                      <td className="p-1.5">
                        <input
                          list="trackora-bulk-depts"
                          value={row.department_name}
                          onChange={(e) => updateRow(row.key, { department_name: e.target.value })}
                          placeholder="Department"
                          className={inputCls}
                        />
                      </td>
                      <td className="p-1.5">
                        <input
                          value={row.designation}
                          onChange={(e) => updateRow(row.key, { designation: e.target.value })}
                          placeholder="Developer"
                          className={inputCls}
                        />
                      </td>
                      <td className="p-1.5">
                        <select
                          value={row.role}
                          onChange={(e) => {
                            const nextRole = e.target.value as 'EMPLOYEE' | 'TEAM_LEAD' | 'MANAGER'
                            updateRow(row.key, {
                              role: nextRole,
                              reports_to_user_id:
                                nextRole !== 'EMPLOYEE' &&
                                teamLeads.some((t) => t.user_id === row.reports_to_user_id)
                                  ? defaultAdminId
                                  : row.reports_to_user_id,
                            })
                          }}
                          className={inputCls}
                        >
                          <option value="EMPLOYEE">Employee</option>
                          <option value="TEAM_LEAD">Team Lead (TL)</option>
                          <option value="MANAGER">Manager</option>
                        </select>
                      </td>
                      <td className="p-1.5">
                        <select
                          value={row.reports_to_user_id}
                          onChange={(e) => updateRow(row.key, { reports_to_user_id: e.target.value })}
                          className={inputCls}
                        >
                          <option value="">Unassigned</option>
                          {admins.map((a) => (
                            <option key={a.id} value={a.id}>
                              Admin: {a.full_name || a.email}
                            </option>
                          ))}
                          {row.role === 'EMPLOYEE' &&
                            teamLeads.map((tl) => (
                              <option key={tl.user_id} value={tl.user_id}>
                                {tl.user.role === 'TEAM_LEAD' ? 'TL' : 'Manager'}: {fullName(tl)}
                              </option>
                            ))}
                        </select>
                      </td>
                      <td className="p-1.5">
                        <input
                          type="password"
                          value={row.password}
                          onChange={(e) => updateRow(row.key, { password: e.target.value })}
                          placeholder="Optional"
                          className={inputCls}
                        />
                      </td>
                      <td className="p-1.5 text-center">
                        <input
                          type="checkbox"
                          checked={row.is_active}
                          onChange={(e) => updateRow(row.key, { is_active: e.target.checked })}
                          className="accent-[#D14E9A]"
                        />
                      </td>
                      <td className="p-1.5 text-center">
                        <button
                          type="button"
                          onClick={() => removeRow(row.key)}
                          className="rounded p-1 text-[#9CA3AF] hover:bg-rose-50 hover:text-rose-600"
                          title="Remove row"
                        >
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          ) : (
            <table className="w-full min-w-[880px] border-collapse text-xs">
              <thead>
                <tr className="bg-[#F3F4F6] text-left text-[10px] font-bold uppercase tracking-[0.05em] text-[#6B7280]">
                  <th className="px-2.5 py-2">
                    <input
                      type="checkbox"
                      aria-label="Select all valid rows"
                      checked={
                        validPreviewCount > 0 &&
                        validatedRows
                          .filter((r) => r.isValid)
                          .every((r) => selectedKeys.includes(r.key))
                      }
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedKeys(validatedRows.filter((r) => r.isValid).map((r) => r.key))
                        } else {
                          setSelectedKeys([])
                        }
                      }}
                      className="accent-[#D14E9A]"
                    />
                  </th>
                  <th className="px-2.5 py-2">Member ID</th>
                  <th className="px-2.5 py-2">Name</th>
                  <th className="px-2.5 py-2">Email</th>
                  <th className="px-2.5 py-2">Department</th>
                  <th className="px-2.5 py-2">Role</th>
                  <th className="px-2.5 py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EAECEF]">
                {validatedRows.map((row) => {
                  const checked = selectedKeys.includes(row.key)
                  return (
                    <tr key={row.key} className={!row.isValid ? 'bg-rose-50/40' : undefined}>
                      <td className="px-2.5 py-2.5">
                        <input
                          type="checkbox"
                          disabled={!row.isValid || row.serverOutcome?.status === 'created'}
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) setSelectedKeys((p) => [...p, row.key])
                            else setSelectedKeys((p) => p.filter((k) => k !== row.key))
                          }}
                          className="accent-[#D14E9A]"
                        />
                      </td>
                      <td className="px-2.5 py-2.5 font-mono font-semibold text-[#D97706]">
                        {row.employee_code}
                      </td>
                      <td className="px-2.5 py-2.5 font-semibold text-[#1F2937]">
                        {`${row.first_name} ${row.last_name}`.trim() || '—'}
                      </td>
                      <td className="px-2.5 py-2.5 text-[#6B7280]">{row.email || '—'}</td>
                      <td className="px-2.5 py-2.5 text-[#0284C7]">
                        {row.department_name || 'None'}
                      </td>
                      <td className="px-2.5 py-2.5 text-[#8B5CF6]">
                        {row.role === 'TEAM_LEAD' ? 'Team Lead (TL)' : row.role === 'MANAGER' ? 'Manager' : 'Employee'}
                      </td>
                      <td className="px-2.5 py-2.5">
                        {row.serverOutcome?.status === 'created' ? (
                          <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
                            <CheckCircle2 size={13} /> Created
                          </span>
                        ) : row.serverOutcome?.status === 'failed' ? (
                          <span className="inline-flex items-center gap-1 font-bold text-rose-700">
                            <XCircle size={13} /> {row.serverOutcome.error}
                          </span>
                        ) : row.isValid ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                            <CheckCircle2 size={13} /> Ready
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-semibold text-rose-700">
                            <XCircle size={13} /> {row.errorMsg}
                          </span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
          <datalist id="trackora-bulk-depts">
            {departments.map((d) => (
              <option key={d.id} value={d.name} />
            ))}
          </datalist>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[#EAECEF] bg-[#F8F9FA] px-6 py-3.5">
          <span className="text-xs text-[#6B7280]">
            {viewMode === 'sheet'
              ? `${rows.length} row(s) in editor`
              : `${selectedValidRows.length} member(s) selected for import`}
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={importing}
              className="rounded-lg border border-[#EAECEF] bg-white px-4 py-2 text-xs font-semibold text-[#4B5563] hover:bg-slate-50"
            >
              Close
            </button>
            {viewMode === 'sheet' ? (
              <button
                type="button"
                onClick={openPreview}
                className="rounded-lg bg-[#D14E9A] px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#B83681]"
              >
                Validate &amp; Preview →
              </button>
            ) : (
              <button
                type="button"
                disabled={importing || selectedValidRows.length === 0}
                onClick={() => void handleConfirmImport()}
                className="rounded-lg bg-[#D14E9A] px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#B83681] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {importing
                  ? 'Importing…'
                  : `Confirm & Import ${selectedValidRows.length} Member(s)`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
