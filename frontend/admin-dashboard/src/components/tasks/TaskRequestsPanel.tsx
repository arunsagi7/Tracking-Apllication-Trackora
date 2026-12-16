import { useState } from 'react'
import { ChevronDown, ChevronUp, Download, Inbox, Plus } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { useRemote } from '@/hooks/useRemote'
import { departmentService, employeeService } from '@/services/employeeService'
import { taskService } from '@/services/taskService'
import { useAuthStore } from '@/stores/authStore'
import { toUserMessage } from '@/utils/apiError'
import type { TaskRequest } from '@/types/task'

const INPUT = 'w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-[#D14E9A] focus:ring-2 focus:ring-pink-100'

export function TaskRequestsPanel({ taskId }: { taskId: string }) {
  const user = useAuthStore((s) => s.user)
  const requests = useRemote(`task-requests-${taskId}`, () => taskService.listTaskRequests(taskId))
  const departments = useRemote('task-request-department-options', () => departmentService.listAll())
  const employees = useRemote('task-request-employee-options', () => employeeService.list({ page: 1, page_size: 100 }))
  const [targetType, setTargetType] = useState<'department' | 'employee'>('department')
  const [targetId, setTargetId] = useState('')
  const [content, setContent] = useState('')
  const [busy, setBusy] = useState(false)
  const [showForm, setShowForm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async () => {
    if (!content.trim() || !targetId) { setError('Choose a recipient and enter the request details.'); return }
    setBusy(true); setError(null)
    try {
      await taskService.createTaskRequest(taskId, {
        content: content.trim(),
        ...(targetType === 'department' ? { recipient_department_id: targetId } : { recipient_employee_id: targetId }),
      })
      setContent(''); setTargetId(''); setShowForm(false); requests.reload()
    } catch (err) { setError(toUserMessage(err)) } finally { setBusy(false) }
  }

  return <section className="overflow-hidden rounded-xl border border-[#F3E8EE] bg-white">
    <div className="flex items-center justify-between gap-3 border-b border-[#F3E8EE] bg-[#FFFBFE] px-4 py-3"><div className="flex items-center gap-2"><Inbox size={16} className="text-[#D14E9A]" /><h3 className="text-sm font-semibold text-ink">Task requests</h3><span className="rounded-full bg-[#FDF2F8] px-2 py-0.5 text-xs font-semibold text-[#B83681]">{requests.data?.length ?? 0}</span></div><Button variant="secondary" className="border-[#E9A8CF] text-[#B83681] hover:bg-[#FDF2F8]" onClick={() => setShowForm((v) => !v)}><Plus size={14} /> New request</Button></div>
    <div className="space-y-3 p-4">
      {showForm && <div className="space-y-3 rounded-xl border border-[#E9A8CF] bg-[#FFFBFE] p-3">
        <div className="grid gap-3 sm:grid-cols-[10rem_1fr]"><label className="sr-only" htmlFor="request-target-type">Recipient type</label><select id="request-target-type" className={INPUT} value={targetType} onChange={(e) => { setTargetType(e.target.value as typeof targetType); setTargetId('') }}><option value="department">Department</option><option value="employee">Employee</option></select><label className="sr-only" htmlFor="request-target">Recipient</label><select id="request-target" className={INPUT} value={targetId} onChange={(e) => setTargetId(e.target.value)}><option value="">Choose {targetType}…</option>{targetType === 'department' ? (departments.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>) : (employees.data?.items ?? []).filter((e) => e.user_id !== user?.id && e.employment_status === 'ACTIVE').map((e) => <option key={e.id} value={e.id}>{e.first_name} {e.last_name ?? ''} · {e.department?.name ?? 'No department'}</option>)}</select></div>
        <label htmlFor="task-request-content" className="block text-xs font-medium text-ink-muted">Request details</label><textarea id="task-request-content" className={INPUT} rows={3} maxLength={10000} value={content} onChange={(e) => setContent(e.target.value)} placeholder="Describe the help, information, or deliverable needed." />
        {error && <p role="alert" className="text-xs text-rose-600">{error}</p>}
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setShowForm(false)}>Cancel</Button><Button variant="primary" className="bg-[#D14E9A] hover:bg-[#B83681]" disabled={busy} onClick={() => void submit()}>{busy ? 'Sending…' : 'Send request'}</Button></div>
      </div>}
      {requests.loading && !requests.data ? <p className="py-5 text-center text-xs text-ink-muted">Loading requests…</p> : requests.error ? <p className="text-xs text-rose-600">{requests.error}</p> : (requests.data ?? []).length === 0 ? <p className="py-5 text-center text-xs text-ink-muted">No requests are linked to this task.</p> : (requests.data ?? []).map((request) => <RequestSummary key={request.id} request={request} onChanged={() => requests.reload()} />)}
    </div>
  </section>
}

function RequestSummary({ request, onChanged }: { request: TaskRequest; onChanged: () => void }) {
  const user = useAuthStore((s) => s.user)
  const [expanded, setExpanded] = useState(false)
  const [reply, setReply] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const received = request.created_by_user_id !== user?.id
  const sendReply = async () => {
    setBusy(true); setError(null)
    try { await taskService.respondToTaskRequest(request.id, reply); setReply(''); onChanged() }
    catch (err) { setError(toUserMessage(err)) } finally { setBusy(false) }
  }
  return <article className="rounded-lg border border-line">
    <button type="button" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)} className="flex w-full items-center justify-between gap-3 p-3 text-left"><span className="min-w-0"><span className="block truncate text-sm font-medium text-ink">{received ? `From ${request.created_by_name}` : `To ${request.recipient_name}`}</span><span className="mt-0.5 block truncate text-xs text-ink-muted">{request.content}</span></span><span className="flex shrink-0 items-center gap-2"><span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${request.decision_status === 'ACCEPTED' ? 'bg-emerald-50 text-emerald-700' : request.decision_status === 'REJECTED' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-700'}`}>{request.decision_status}</span>{expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}</span></button>
    {expanded && <div className="space-y-3 border-t border-line bg-[#FFFBFE] p-3">
      {request.response_content && <p className="whitespace-pre-wrap text-xs text-ink"><b>Response:</b> {request.response_content}</p>}
      {request.rounds.map((round) => <div key={round.id} className="rounded-lg bg-white p-2 text-xs"><p className="font-semibold text-[#B83681]">Follow-up {round.round_number}: {round.rework_content}</p><p className="mt-1 text-ink-muted">{round.response_content || 'Waiting for response'}</p></div>)}
      {request.attachments.map((file) => <button key={file.id} type="button" onClick={() => void taskService.downloadTaskRequestAttachment(request.id, file.id, file.filename)} className="mr-2 inline-flex items-center gap-1 text-xs text-[#B83681] hover:underline"><Download size={12} />{file.filename}</button>)}
      {request.decision_status === 'ACCEPTED' && received && <div className="flex gap-2"><textarea aria-label="Request response" className={INPUT} rows={2} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Write a response" /><Button variant="primary" className="self-end bg-[#D14E9A] hover:bg-[#B83681]" disabled={busy || !reply.trim()} onClick={() => void sendReply()}>{busy ? 'Sending…' : 'Respond'}</Button></div>}
      {error && <p className="text-xs text-rose-600">{error}</p>}
    </div>}
  </article>
}
