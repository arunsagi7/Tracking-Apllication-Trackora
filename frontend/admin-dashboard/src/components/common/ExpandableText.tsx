import { useState } from 'react'

export function ExpandableText({ text, className = '' }: { text?: string | null; className?: string }) {
  const [open, setOpen] = useState(false)
  if (!text) return <span className="text-[#94a3b8]">—</span>
  return (
    <>
      <button
        type="button"
        title={text}
        onClick={() => setOpen(true)}
        style={{ display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2, overflow: 'hidden', whiteSpace: 'normal', textOverflow: 'ellipsis' }}
        className={`w-full cursor-pointer text-left hover:text-[#0c66e4] ${className}`}
      >
        {text}
      </button>
      {open && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/40 p-4" onClick={() => setOpen(false)}>
          <section role="dialog" aria-modal="true" aria-label="Full message" className="max-h-[80vh] w-full max-w-2xl overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-white p-5 text-sm leading-6 text-slate-700 shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="font-semibold text-slate-900">Full message</h2>
              <button type="button" onClick={() => setOpen(false)} className="rounded-md px-2 py-1 text-slate-500 hover:bg-slate-100" aria-label="Close full message">×</button>
            </div>
            {text}
          </section>
        </div>
      )}
    </>
  )
}
