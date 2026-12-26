import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  Inbox,
  Paperclip,
  Send,
  XCircle,
} from 'lucide-react'
import { Modal } from '@/components/common/Modal'
import { HrmsSpinner } from '@/components/taskManagement/HrmsSpinner'
import { useRemote } from '@/hooks/useRemote'
import { taskService } from '@/services/taskService'
import { useAuthStore } from '@/stores/authStore'
import { toUserMessage } from '@/utils/apiError'
import { cn } from '@/utils/cn'
import type { TaskRequest, TaskRequestAttachment, TaskRequestAttachmentKind } from '@/types/task'

type Direction = 'sent' | 'received'
type RequestBucket = 'pending' | 'completed'

function isImageFilename(name: string): boolean {
  return /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(name)
}

function formatSubmittedAt(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const datePart = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
  const timePart = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
  return `${datePart}, ${timePart}`
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Could not read the selected file.'))
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.readAsDataURL(file)
  })
}

function isRequestCompleted(request: TaskRequest): boolean {
  return request.decision_status === 'ACCEPTED' || request.decision_status === 'REJECTED'
}

function isAwaitingResponse(request: TaskRequest): boolean {
  if (isRequestCompleted(request)) return false
  if (typeof request.awaiting_response === 'boolean') return request.awaiting_response
  const latestRound = request.rounds.at(-1)
  if (latestRound) return !latestRound.responded_at
  return !request.responded_at
}

function FileChipList({
  requestId,
  files,
  tone,
  onPreview,
}: {
  requestId: string
  files: TaskRequestAttachment[]
  tone: 'blue' | 'green' | 'red'
  onPreview: (requestId: string, file: TaskRequestAttachment) => void
}) {
  if (!files.length) return null
  const palette =
    tone === 'green'
      ? 'border-[#86dfbb] bg-[#effcf6] text-[#07845b]'
      : tone === 'red'
        ? 'border-[#f2a6a0] bg-[#fff3f2] text-[#b42318]'
        : 'border-[#b8d3ff] bg-[#f4f8ff] text-[#1764d1]'

  return (
    <div className="mt-1.5 flex flex-col items-start gap-1.5">
      {files.map((file) => (
        <div
          key={file.id}
          className={cn(
            'inline-flex max-w-full items-center gap-1.5 rounded-[7px] border px-2 py-0.5 text-[11.5px] font-semibold',
            palette,
          )}
        >
          <Paperclip size={11} className="shrink-0" aria-hidden />
          <span title={file.filename} className="max-w-[160px] truncate">
            {file.filename}
          </span>
          {isImageFilename(file.filename) && (
            <button
              type="button"
              title="Preview image"
              aria-label={`Preview ${file.filename}`}
              onClick={() => onPreview(requestId, file)}
              className="rounded p-0.5 hover:bg-black/5"
            >
              <Eye size={12} aria-hidden />
            </button>
          )}
          <button
            type="button"
            title="Download"
            aria-label={`Download ${file.filename}`}
            onClick={() => void taskService.downloadTaskRequestAttachment(requestId, file.id, file.filename)}
            className="rounded p-0.5 hover:bg-black/5"
          >
            <Download size={12} aria-hidden />
          </button>
        </div>
      ))}
    </div>
  )
}

function RequestRowItem({
  request,
  direction,
  bucket,
  role,
  onChanged,
  onPreview,
  onOpenDecision,
}: {
  request: TaskRequest
  direction: Direction
  bucket: RequestBucket
  role?: string
  onChanged: () => void
  onPreview: (requestId: string, file: TaskRequestAttachment) => void
  onOpenDecision: (request: TaskRequest) => void
}) {
  const navigate = useNavigate()
  const [draft, setDraft] = useState('')
  const [pendingFiles, setPendingFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [confirmAccept, setConfirmAccept] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const awaitingResponse = isAwaitingResponse(request)
  const reworkCount = request.rounds.length
  const openTaskPath = role === 'TEAM_LEAD' || role === 'EMPLOYEE' || role === 'CONSULTANT' || role === 'ACCOUNTANT' ? '/me/tasks' : '/tasks/list'

  const requestFiles = request.attachments.filter((f) => f.kind === 'REQUEST')
  const initialResponseFiles = request.attachments.filter((f) => f.kind === 'RESPONSE' && !f.round_id)
  const latestRound = request.rounds.at(-1)

  const submitResponse = async () => {
    const text = draft.trim()
    if (!text && pendingFiles.length === 0) {
      setError('Enter a response or attach at least one file.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      for (const file of pendingFiles) {
        if (file.size > 10 * 1024 * 1024) {
          throw new Error('Files must be 10 MB or smaller.')
        }
        await taskService.addTaskRequestAttachment(request.id, {
          filename: file.name,
          content_type: file.type || 'application/octet-stream',
          content_base64: await fileToBase64(file),
          kind: 'RESPONSE' as TaskRequestAttachmentKind,
          round_id: latestRound && !latestRound.responded_at ? latestRound.id : undefined,
        })
      }
      await taskService.respondToTaskRequest(request.id, text)
      setDraft('')
      setPendingFiles([])
      onChanged()
    } catch (err) {
      setError(toUserMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const acceptResponse = async () => {
    setBusy(true)
    setError(null)
    try {
      await taskService.decideTaskRequest(request.id, 'ACCEPT')
      setConfirmAccept(false)
      onChanged()
    } catch (err) {
      setError(toUserMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const personName = direction === 'sent' ? request.recipient_name : request.created_by_name
  const departmentLabel =
    (direction === 'sent' ? request.recipient_department : request.created_by_department) || 'Admin'

  const hasInitialResponse = Boolean(request.response_content || initialResponseFiles.length > 0)
  const respondedRounds = request.rounds.filter(
    (r) => r.response_content || request.attachments.some((a) => a.kind === 'RESPONSE' && a.round_id === r.id),
  )

  return (
    <tr className="border-b border-[#f0f0f0] align-top transition-colors hover:bg-[#fafafa]">
      {/* TASK ID */}
      <td className="whitespace-nowrap px-3 py-3.5">
        <div className="grid justify-items-start gap-1">
          <button
            type="button"
            onClick={() => navigate(`${openTaskPath}?task=${request.task_id}`)}
            className="rounded-[8px] border border-[#8db5ff] bg-[#eef4ff] px-2.5 py-0.5 text-[12px] font-bold text-[#2962ff] hover:bg-[#e0ebff]"
          >
            {request.task_code}
          </button>
          {reworkCount > 0 && (
            <span className="text-[10.5px] font-bold text-[#b42318]">Rework-{reworkCount}</span>
          )}
        </div>
      </td>

      {/* SUB TASK ID */}
      <td className="whitespace-nowrap px-3 py-3.5">
        <span className="inline-block rounded-[8px] border border-[#65d6ad] bg-[#e9fbf3] px-2.5 py-0.5 text-[12px] font-bold text-[#079669]">
          {request.sub_task_code || '—'}
        </span>
      </td>

      {/* TASK NAME */}
      <td className="min-w-[190px] max-w-[230px] px-3 py-3.5">
        <button
          type="button"
          onClick={() => navigate(`${openTaskPath}?task=${request.task_id}`)}
          className="text-left text-[13px] font-bold leading-[1.4] text-[#192b4d] hover:text-[#D14E9A]"
        >
          {request.task_name}
        </button>
      </td>

      {/* SENT TO / CREATED BY */}
      <td className="min-w-[140px] px-3 py-3.5">
        <div className="flex flex-col items-start gap-1">
          <span className="text-[13px] font-bold text-[#192b4d]">{personName}</span>
          <span className="inline-block rounded-[8px] border border-[#ffbb55] bg-[#fff7e8] px-2 py-0.5 text-[11.5px] font-bold text-[#bd7000]">
            {departmentLabel}
          </span>
        </div>
      </td>

      {/* CONTENT / ATTACHMENT */}
      <td className="min-w-[230px] max-w-[280px] px-3 py-3.5">
        <div className="grid gap-2">
          <div>
            <div className="whitespace-pre-wrap break-words text-[13px] leading-[1.45] text-[#192b4d]">
              {request.content}
            </div>
            <FileChipList requestId={request.id} files={requestFiles} tone="blue" onPreview={onPreview} />
          </div>

          {request.rounds.map((round) => {
            const roundReworkFiles = request.attachments.filter(
              (a) => a.kind === 'REWORK' && a.round_id === round.id,
            )
            return (
              <div
                key={`rework-${round.id}`}
                className="rounded-[6px] border border-[#f2a6a0] bg-[#fff3f2] p-2 text-[12.5px] text-[#b42318]"
              >
                <div className="mb-0.5 font-bold">Rework:</div>
                <div className="whitespace-pre-wrap break-words">{round.rework_content}</div>
                <FileChipList requestId={request.id} files={roundReworkFiles} tone="red" onPreview={onPreview} />
              </div>
            )
          })}
        </div>
      </td>

      {/* SUBMIT */}
      <td className="min-w-[260px] max-w-[300px] px-3 py-3.5">
        <div className="grid gap-2">
          {hasInitialResponse && (
            <div className="rounded-[6px] border border-[#bbf7d0] bg-[#f0fdf4] p-2 text-[12.5px] text-[#166534]">
              {initialResponseFiles.length > 0 && <div className="mb-0.5 font-medium">Attachment</div>}
              {request.response_content && (
                <div className="whitespace-pre-wrap break-words">{request.response_content}</div>
              )}
              <FileChipList
                requestId={request.id}
                files={initialResponseFiles}
                tone="green"
                onPreview={onPreview}
              />
              {request.responded_at && (
                <small className="mt-1 block text-[11px] text-[#4b8b69]">
                  Submitted {formatSubmittedAt(request.responded_at)}
                </small>
              )}
            </div>
          )}

          {respondedRounds.map((round) => {
            const roundRespFiles = request.attachments.filter(
              (a) => a.kind === 'RESPONSE' && a.round_id === round.id,
            )
            return (
              <div
                key={`resp-${round.id}`}
                className="rounded-[6px] border border-[#bbf7d0] bg-[#f0fdf4] p-2 text-[12.5px] text-[#166534]"
              >
                {roundRespFiles.length > 0 && <div className="mb-0.5 font-medium">Attachment</div>}
                {round.response_content && (
                  <div className="whitespace-pre-wrap break-words">{round.response_content}</div>
                )}
                <FileChipList requestId={request.id} files={roundRespFiles} tone="green" onPreview={onPreview} />
                {round.responded_at && (
                  <small className="mt-1 block text-[11px] text-[#4b8b69]">
                    Submitted {formatSubmittedAt(round.responded_at)}
                  </small>
                )}
              </div>
            )
          })}

          {direction === 'sent' || bucket === 'completed' ? (
            awaitingResponse &&
            direction === 'sent' && (
              <small className="text-[12px] text-[#94a3b8]">Awaiting recipient response</small>
            )
          ) : !awaitingResponse ? (
            <small className="text-[12px] text-[#64748b]">Awaiting requester review</small>
          ) : (
            <div className="grid gap-1.5">
              <textarea
                rows={2}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={reworkCount > 0 ? 'Submit rework response...' : 'Submit response / requirement...'}
                className="w-full rounded-[6px] border border-[#d9d9d9] bg-white px-2.5 py-1.5 text-[13px] text-[#192b4d] outline-none placeholder:text-[#94a3b8] focus:border-[#D14E9A]"
              />
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1 rounded-[6px] border border-[#d9d9d9] bg-white px-2.5 py-1 text-[12px] font-medium text-[#192b4d] hover:border-[#D14E9A] hover:text-[#D14E9A]">
                  <Paperclip size={12} aria-hidden />
                  Attach
                  <input
                    type="file"
                    multiple
                    className="sr-only"
                    onChange={(e) => {
                      const picked = Array.from(e.target.files || [])
                      setPendingFiles((cur) => [...cur, ...picked])
                      e.target.value = ''
                    }}
                  />
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void submitResponse()}
                  className="inline-flex items-center gap-1 rounded-[6px] bg-[#D14E9A] px-3 py-1 text-[12px] font-semibold text-white transition-colors hover:bg-[#B83681] disabled:opacity-60"
                >
                  {busy ? 'Submitting...' : reworkCount > 0 ? 'Submit rework' : 'Submit'}
                </button>
                {pendingFiles.map((file, index) => (
                  <span key={`${file.name}-${index}`} title={file.name} className="inline-flex max-w-44 items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700">
                    <Paperclip size={11} className="shrink-0" />
                    <span className="truncate">{file.name}</span>
                    <button type="button" aria-label={`Remove ${file.name}`} onClick={() => setPendingFiles((files) => files.filter((_, fileIndex) => fileIndex !== index))} className="text-slate-400 hover:text-rose-600">×</button>
                  </span>
                ))}
              </div>
            </div>
          )}

          {error && (
            <p role="alert" className="text-[11.5px] text-rose-600">
              {error}
            </p>
          )}
        </div>
      </td>

      {/* ACTIONS (hidden in External Request -> Pending, matching HRMS) */}
      {!(direction === 'received' && bucket === 'pending') && (
        <td className="whitespace-nowrap px-3 py-3.5 align-middle">
          {request.decision_status === 'REJECTED' ? (
            <span title={`Rejected${request.rejection_reason ? `: ${request.rejection_reason}` : ''}`}>
              <XCircle size={20} className="text-[#ef4444]" aria-label="Rejected" />
            </span>
          ) : request.decision_status === 'ACCEPTED' ? (
            <span title="Accepted">
              <CheckCircle2 size={20} className="text-[#16a34a]" aria-label="Accepted" />
            </span>
          ) : awaitingResponse ? (
            <span className="inline-block rounded-[6px] border border-[#ffe58f] bg-[#fffbe6] px-2 py-0.5 text-[11.5px] font-medium text-[#d48806]">
              Awaiting response
            </span>
          ) : confirmAccept ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => void acceptResponse()}
                className="rounded bg-[#16a34a] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#15803d]"
              >
                Accept
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmAccept(false)}
                className="rounded border border-[#d9d9d9] bg-white px-2 py-1 text-[11px] text-[#64748b]"
              >
                Cancel
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1">
              <button
                type="button"
                title="Accept response"
                aria-label="Accept response"
                disabled={busy}
                onClick={() => setConfirmAccept(true)}
                className="flex h-7 w-7 items-center justify-center rounded text-[#16a34a] hover:bg-emerald-50"
              >
                <CheckCircle2 size={19} aria-hidden />
              </button>
              <button
                type="button"
                title="Reject or request rework"
                aria-label="Reject or request rework"
                disabled={busy}
                onClick={() => onOpenDecision(request)}
                className="flex h-7 w-7 items-center justify-center rounded text-[#ef4444] hover:bg-rose-50"
              >
                <XCircle size={19} aria-hidden />
              </button>
            </div>
          )}
        </td>
      )}
    </tr>
  )
}

export default function TaskRequestsPage() {
  const currentUser = useAuthStore((s) => s.user)
  const [searchParams, setSearchParams] = useSearchParams()
  const [direction, setDirection] = useState<Direction>(
    searchParams.get('tab') === 'external' ? 'received' : 'sent',
  )
  const [bucket, setBucket] = useState<RequestBucket>(
    searchParams.get('bucket') === 'completed' ? 'completed' : 'pending',
  )
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)

  const [preview, setPreview] = useState<{
    url: string
    name: string
    requestId: string
    attachmentId: string
  } | null>(null)

  const [decisionDialog, setDecisionDialog] = useState<{
    row: TaskRequest
    step: 'choose' | 'rework' | 'close'
  } | null>(null)
  const [reworkContent, setReworkContent] = useState('')
  const [reworkFiles, setReworkFiles] = useState<File[]>([])
  const [closeReason, setCloseReason] = useState('')
  const [decisionBusy, setDecisionBusy] = useState(false)
  const [decisionError, setDecisionError] = useState<string | null>(null)

  const requests = useRemote(`task-request-inbox-${direction}-${bucket}`, () =>
    taskService.taskRequestInbox(direction, bucket),
  )
  const receivedPendingRemote = useRemote(
    'task-request-inbox-received-count',
    () => taskService.taskRequestInbox('received', 'pending'),
  )

  const urlView = `${searchParams.get('tab')}|${searchParams.get('bucket')}`
  const [shownUrlView, setShownUrlView] = useState(urlView)
  if (shownUrlView !== urlView) { // back/forward or a link changed the address
    setShownUrlView(urlView)
    setDirection(searchParams.get('tab') === 'external' ? 'received' : 'sent')
    setBucket(searchParams.get('bucket') === 'completed' ? 'completed' : 'pending')
  }

  useEffect(() => {
    return () => {
      if (preview?.url) URL.revokeObjectURL(preview.url)
    }
  }, [preview])

  const switchDirection = (next: Direction) => {
    setDirection(next)
    setPage(1)
    setSearchParams((prev) => {
      const nextParams = new URLSearchParams(prev)
      nextParams.set('tab', next === 'sent' ? 'my' : 'external')
      return nextParams
    })
  }

  const switchBucket = (next: RequestBucket) => {
    setBucket(next)
    setPage(1)
    setSearchParams((prev) => {
      const nextParams = new URLSearchParams(prev)
      nextParams.set('bucket', next)
      return nextParams
    })
  }

  const externalPendingCount = useMemo(
    () => (receivedPendingRemote.data ?? []).filter((r) => !isRequestCompleted(r)).length,
    [receivedPendingRemote.data],
  )

  const visibleRows = useMemo(() => {
    const list = requests.data ?? []
    return list.filter((r) => (bucket === 'completed' ? isRequestCompleted(r) : !isRequestCompleted(r)))
  }, [requests.data, bucket])

  const totalPages = Math.max(1, Math.ceil(visibleRows.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const paginatedRows = useMemo(
    () => visibleRows.slice((safePage - 1) * pageSize, safePage * pageSize),
    [visibleRows, safePage, pageSize],
  )

  const reloadAll = () => {
    void requests.reload()
    void receivedPendingRemote.reload()
  }

  const openPreview = async (requestId: string, file: TaskRequestAttachment) => {
    try {
      const url = await taskService.fetchTaskRequestAttachmentBlobUrl(requestId, file.id)
      if (preview?.url) URL.revokeObjectURL(preview.url)
      setPreview({ url, name: file.filename, requestId, attachmentId: file.id })
    } catch {
      // Fallback to direct download if preview blob fails
      void taskService.downloadTaskRequestAttachment(requestId, file.id, file.filename)
    }
  }

  const sendForRework = async () => {
    if (!decisionDialog || !reworkContent.trim()) return
    setDecisionBusy(true)
    setDecisionError(null)
    try {
      const updated = await taskService.decideTaskRequest(decisionDialog.row.id, 'REWORK', reworkContent.trim())
      const latestRound = updated.rounds.at(-1)
      for (const file of reworkFiles) {
        if (file.size > 10 * 1024 * 1024) {
          throw new Error('Files must be 10 MB or smaller.')
        }
        await taskService.addTaskRequestAttachment(decisionDialog.row.id, {
          filename: file.name,
          content_type: file.type || 'application/octet-stream',
          content_base64: await fileToBase64(file),
          kind: 'REWORK',
          round_id: latestRound?.id,
        })
      }
      setDecisionDialog(null)
      setReworkContent('')
      setReworkFiles([])
      reloadAll()
    } catch (err) {
      setDecisionError(toUserMessage(err))
    } finally {
      setDecisionBusy(false)
    }
  }

  const closeRequest = async () => {
    if (!decisionDialog || !closeReason.trim()) return
    setDecisionBusy(true)
    setDecisionError(null)
    try {
      await taskService.decideTaskRequest(decisionDialog.row.id, 'REJECT', closeReason.trim())
      setDecisionDialog(null)
      setCloseReason('')
      reloadAll()
    } catch (err) {
      setDecisionError(toUserMessage(err))
    } finally {
      setDecisionBusy(false)
    }
  }

  const showActionsColumn = !(direction === 'received' && bucket === 'pending')
  const columns = [
    'TASK ID',
    'SUB TASK ID',
    'TASK NAME',
    direction === 'sent' ? 'SENT TO' : 'CREATED BY',
    'CONTENT / ATTACHMENT',
    'SUBMIT',
    ...(showActionsColumn ? ['ACTIONS'] : []),
  ]

  return (
    <section className="min-h-[560px] rounded-[12px] bg-white p-[22px] shadow-[0_2px_10px_rgba(16,24,40,0.06)]">
      <div className="mb-[18px]">
        <h1 className="m-0 text-[20px] font-bold leading-[1.35] text-[#192b4d]">Requests</h1>
        <p className="text-[12px] tracking-[0.04em] text-[#8994a6]">
          SEND, RECEIVE, AND TRACK TASK REQUIREMENTS
        </p>
      </div>

      {/* Top direction tabs */}
      <div role="tablist" aria-label="Request direction" className="flex gap-6 border-b border-[#f0f0f0]">
        <button
          type="button"
          role="tab"
          aria-selected={direction === 'sent'}
          onClick={() => switchDirection('sent')}
          className={cn(
            '-mb-px inline-flex items-center gap-2 border-b-2 px-1 py-2.5 text-[13.5px] font-semibold transition-colors',
            direction === 'sent'
              ? 'border-[#D14E9A] text-[#D14E9A]'
              : 'border-transparent text-[#4b5563] hover:text-[#D14E9A]',
          )}
        >
          <Send size={14} aria-hidden />
          My Request
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={direction === 'received'}
          onClick={() => switchDirection('received')}
          className={cn(
            '-mb-px inline-flex items-center gap-2 border-b-2 px-1 py-2.5 text-[13.5px] font-semibold transition-colors',
            direction === 'received'
              ? 'border-[#D14E9A] text-[#D14E9A]'
              : 'border-transparent text-[#4b5563] hover:text-[#D14E9A]',
          )}
        >
          <Inbox size={14} aria-hidden />
          External Request{externalPendingCount > 0 ? ` (${externalPendingCount})` : ''}
        </button>
      </div>

      {/* Sub-tabs (Pending / Completed) + Refresh */}
      <div className="mb-4 mt-2 flex flex-wrap items-center justify-between gap-3 border-b border-[#f0f0f0]">
        <div role="tablist" aria-label="Request status" className="flex min-w-[210px] gap-6">
          <button
            type="button"
            role="tab"
            aria-selected={bucket === 'pending'}
            onClick={() => switchBucket('pending')}
            className={cn(
              '-mb-px border-b-2 px-2 py-2.5 text-[13.5px] font-semibold transition-colors',
              bucket === 'pending'
                ? 'border-[#D14E9A] text-[#D14E9A]'
                : 'border-transparent text-[#4b5563] hover:text-[#D14E9A]',
            )}
          >
            Pending{direction === 'received' && externalPendingCount > 0 ? ` (${externalPendingCount})` : ''}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={bucket === 'completed'}
            onClick={() => switchBucket('completed')}
            className={cn(
              '-mb-px border-b-2 px-2 py-2.5 text-[13.5px] font-semibold transition-colors',
              bucket === 'completed'
                ? 'border-[#D14E9A] text-[#D14E9A]'
                : 'border-transparent text-[#4b5563] hover:text-[#D14E9A]',
            )}
          >
            Completed
          </button>
        </div>

        <button
          type="button"
          onClick={reloadAll}
          className="mb-2 rounded-[6px] border border-[#d9d9d9] bg-white px-3.5 py-1.5 text-[13px] font-medium text-[#192b4d] transition-colors hover:border-[#D14E9A] hover:text-[#D14E9A]"
        >
          Refresh
        </button>
      </div>

      {requests.loading ? (
        <div className="flex min-h-[240px] items-center justify-center">
          <HrmsSpinner tip="Loading requests..." />
        </div>
      ) : requests.error ? (
        <p role="alert" className="py-12 text-center text-sm text-rose-600">
          {requests.error}
        </p>
      ) : visibleRows.length === 0 ? (
        <div className="py-14 text-center">
          <Inbox className="mx-auto text-[#D14E9A]" size={30} />
          <p className="mt-2 text-sm font-semibold text-[#192b4d]">
            No {bucket} {direction === 'sent' ? 'requests sent' : 'requests received'}.
          </p>
        </div>
      ) : (
        <>
          <div className="task-trello-scroll overflow-x-auto">
            <table className="w-full min-w-[1160px] border-collapse text-left">
              <thead>
                <tr className="border-b border-[#f0f0f0] bg-[#fafafa] text-[11px] font-semibold uppercase tracking-[0.04em] text-[#8994a6]">
                  {columns.map((col) => (
                    <th key={col} className="whitespace-nowrap px-3 py-3">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {paginatedRows.map((request) => (
                  <RequestRowItem
                    key={request.id}
                    request={request}
                    direction={direction}
                    bucket={bucket}
                    role={currentUser?.role}
                    onChanged={reloadAll}
                    onPreview={(reqId, file) => void openPreview(reqId, file)}
                    onOpenDecision={(row) => {
                      setDecisionDialog({ row, step: 'choose' })
                      setReworkContent('')
                      setReworkFiles([])
                      setCloseReason('')
                      setDecisionError(null)
                    }}
                  />
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination footer matching HRMS */}
          <div className="mt-4 flex flex-wrap items-center justify-end gap-3 text-[13px] text-[#4b5563]">
            <span>
              {visibleRows.length} {visibleRows.length === 1 ? 'request' : 'requests'}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                aria-label="Previous page"
                className="flex h-7 w-7 items-center justify-center rounded border border-transparent text-[#4b5563] hover:bg-slate-100 disabled:opacity-40"
              >
                <ChevronLeft size={14} />
              </button>
              <span className="flex h-7 min-w-[28px] items-center justify-center rounded-[6px] bg-[#D14E9A] px-2 text-[12px] font-semibold text-white">
                {safePage}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                aria-label="Next page"
                className="flex h-7 w-7 items-center justify-center rounded border border-transparent text-[#4b5563] hover:bg-slate-100 disabled:opacity-40"
              >
                <ChevronRight size={14} />
              </button>
            </div>
            <select
              aria-label="Rows per page"
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value))
                setPage(1)
              }}
              className="h-7 rounded-[6px] border border-[#d9d9d9] bg-white px-2 text-[12px] text-[#192b4d] outline-none focus:border-[#D14E9A]"
            >
              {[10, 20, 50].map((size) => (
                <option key={size} value={size}>
                  {size} / page
                </option>
              ))}
            </select>
          </div>
        </>
      )}

      {/* Image Preview Modal */}
      {preview && (
        <Modal
          title={preview.name || 'Image Preview'}
          onClose={() => {
            URL.revokeObjectURL(preview.url)
            setPreview(null)
          }}
        >
          <div className="space-y-4 p-5">
            <img
              src={preview.url}
              alt={preview.name}
              className="mx-auto block max-h-[65vh] max-w-full object-contain"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() =>
                  void taskService.downloadTaskRequestAttachment(
                    preview.requestId,
                    preview.attachmentId,
                    preview.name,
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#d9d9d9] bg-white px-3 py-1.5 text-xs font-medium text-[#192b4d] hover:border-[#D14E9A]"
              >
                <Download size={13} /> Download
              </button>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(preview.url)
                  setPreview(null)
                }}
                className="rounded-[6px] bg-[#D14E9A] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#B83681]"
              >
                Close
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Reject / Rework Decision Modal */}
      {decisionDialog && (
        <Modal
          title={
            decisionDialog.step === 'choose'
              ? 'Reject the submitted response?'
              : decisionDialog.step === 'rework'
                ? 'Send response for rework'
                : 'Close this request?'
          }
          busy={decisionBusy}
          onClose={() => setDecisionDialog(null)}
        >
          <div className="space-y-4 p-5">
            {decisionDialog.step === 'choose' && (
              <>
                <p className="text-sm text-[#64748b]">
                  Choose whether to ask the recipient for changes or close the request.
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setDecisionDialog(null)}
                    className="rounded-[6px] border border-[#d9d9d9] bg-white px-3 py-1.5 text-xs font-medium text-[#192b4d]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDecisionDialog((cur) => (cur ? { ...cur, step: 'rework' } : cur))
                    }
                    className="rounded-[6px] bg-[#D14E9A] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#B83681]"
                  >
                    Rework
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDecisionDialog((cur) => (cur ? { ...cur, step: 'close' } : cur))
                    }
                    className="rounded-[6px] bg-[#ef4444] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#dc2626]"
                  >
                    Close this request
                  </button>
                </div>
              </>
            )}

            {decisionDialog.step === 'rework' && (
              <>
                <textarea
                  rows={4}
                  autoFocus
                  value={reworkContent}
                  onChange={(e) => setReworkContent(e.target.value)}
                  placeholder="Describe the changes required..."
                  className="w-full rounded-[6px] border border-[#d9d9d9] p-2.5 text-sm text-[#192b4d] outline-none focus:border-[#D14E9A]"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-[6px] border border-[#d9d9d9] bg-white px-3 py-1.5 text-xs font-medium text-[#192b4d] hover:border-[#D14E9A]">
                    <Paperclip size={13} /> Attach files
                    <input
                      type="file"
                      multiple
                      className="sr-only"
                      onChange={(e) => {
                        const added = Array.from(e.target.files || [])
                        setReworkFiles((cur) => [...cur, ...added])
                        e.target.value = ''
                      }}
                    />
                  </label>
                  {reworkFiles.map((file, idx) => (
                    <span
                      key={`${file.name}-${idx}`}
                      className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs text-slate-700"
                    >
                      {file.name}
                      <button
                        type="button"
                        onClick={() =>
                          setReworkFiles((cur) => cur.filter((_, fileIdx) => fileIdx !== idx))
                        }
                        className="text-slate-400 hover:text-rose-600"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
                {decisionError && <p className="text-xs text-rose-600">{decisionError}</p>}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setDecisionDialog((cur) => (cur ? { ...cur, step: 'choose' } : cur))
                    }
                    className="rounded-[6px] border border-[#d9d9d9] bg-white px-3 py-1.5 text-xs font-medium text-[#192b4d]"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={decisionBusy || !reworkContent.trim()}
                    onClick={() => void sendForRework()}
                    className="rounded-[6px] bg-[#D14E9A] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#B83681] disabled:opacity-60"
                  >
                    {decisionBusy ? 'Sending...' : 'Send for rework'}
                  </button>
                </div>
              </>
            )}

            {decisionDialog.step === 'close' && (
              <>
                <p className="text-sm text-[#64748b]">
                  This permanently closes the request. Add a reason for the recipient.
                </p>
                <textarea
                  rows={3}
                  autoFocus
                  value={closeReason}
                  onChange={(e) => setCloseReason(e.target.value)}
                  placeholder="Reason for closing this request..."
                  className="w-full rounded-[6px] border border-[#d9d9d9] p-2.5 text-sm text-[#192b4d] outline-none focus:border-[#D14E9A]"
                />
                {decisionError && <p className="text-xs text-rose-600">{decisionError}</p>}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setDecisionDialog((cur) => (cur ? { ...cur, step: 'choose' } : cur))
                    }
                    className="rounded-[6px] border border-[#d9d9d9] bg-white px-3 py-1.5 text-xs font-medium text-[#192b4d]"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={decisionBusy || !closeReason.trim()}
                    onClick={() => void closeRequest()}
                    className="rounded-[6px] bg-[#ef4444] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#dc2626] disabled:opacity-60"
                  >
                    {decisionBusy ? 'Closing...' : 'Close request'}
                  </button>
                </div>
              </>
            )}
          </div>
        </Modal>
      )}
    </section>
  )
}
