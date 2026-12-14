import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowRight,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Users,
  UserRound,
  X,
} from 'lucide-react'
import type { WeeklyAllocationEmployee } from '@/types/task'

export const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAY_HEADERS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']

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

interface CalendarCell {
  iso: string
  day: number
  inCurrentMonth: boolean
}

function buildMonthGrid(year: number, month: number): CalendarCell[] {
  const firstOfMonth = new Date(year, month, 1, 12, 0, 0)
  const startOffset = firstOfMonth.getDay()
  const gridStart = new Date(year, month, 1 - startOffset, 12, 0, 0)
  const cells: CalendarCell[] = []
  for (let i = 0; i < 42; i += 1) {
    const cellDate = new Date(gridStart)
    cellDate.setDate(gridStart.getDate() + i)
    cells.push({
      iso: localIso(cellDate),
      day: cellDate.getDate(),
      inCurrentMonth: cellDate.getMonth() === month,
    })
  }
  return cells
}

export function EmployeeScopeDropdown({
  value,
  allLabel,
  employees,
  onChange,
  triggerAriaLabel = 'Allocation scope',
}: {
  value: string
  allLabel: string
  employees: WeeklyAllocationEmployee[]
  onChange: (employeeId: string) => void
  triggerAriaLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const selectedEmployee = employees.find((emp) => emp.id === value)
  const triggerLabel = selectedEmployee
    ? `${selectedEmployee.name}${selectedEmployee.department ? ` (${selectedEmployee.department})` : ''}`
    : allLabel

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-label={triggerAriaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={`flex h-8 min-w-[175px] max-w-[230px] items-center justify-between gap-2 rounded-[10px] border bg-white px-3 text-xs font-medium transition-all ${
          open
            ? 'border-[#D14E9A] text-[#1F2937] ring-2 ring-[#D14E9A]/15'
            : 'border-[#EAECEF] text-[#4B5563] hover:border-[#D14E9A]'
        }`}
      >
        <span className="flex min-w-0 items-center gap-2">
          {value ? (
            <UserRound size={14} className="shrink-0 text-[#9CA3AF]" aria-hidden />
          ) : (
            <Users size={14} className="shrink-0 text-[#9CA3AF]" aria-hidden />
          )}
          <span className="truncate">{triggerLabel}</span>
        </span>
        <ChevronDown
          size={14}
          className={`shrink-0 text-[#9CA3AF] transition-transform ${open ? 'rotate-180' : ''}`}
          aria-hidden
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Select employee scope"
          className="absolute left-0 top-9 z-30 max-h-64 w-60 overflow-y-auto rounded-2xl border border-[#EAECEF] bg-white p-1.5 shadow-[0_14px_34px_rgba(15,23,42,0.14)]"
        >
          <button
            type="button"
            role="option"
            aria-selected={!value}
            onClick={() => {
              onChange('')
              setOpen(false)
            }}
            className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs transition-colors ${
              !value
                ? 'bg-[#FDF2F8] font-semibold text-[#D14E9A]'
                : 'font-medium text-[#1F2937] hover:bg-[#F8FAFC]'
            }`}
          >
            <Users size={14} className="shrink-0 text-[#5B21B6]" aria-hidden />
            <span className="truncate">{allLabel}</span>
          </button>

          {employees.map((employee) => {
            const isSelected = employee.id === value
            const displayName = `${employee.name}${employee.department ? ` (${employee.department})` : ''}`
            return (
              <button
                key={employee.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  onChange(employee.id)
                  setOpen(false)
                }}
                className={`mt-0.5 flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs transition-colors ${
                  isSelected
                    ? 'bg-[#FDF2F8] font-semibold text-[#D14E9A]'
                    : 'font-medium text-[#1F2937] hover:bg-[#F8FAFC]'
                }`}
              >
                <UserRound size={14} className="shrink-0 text-[#5B21B6]" aria-hidden />
                <span className="truncate">{displayName}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function DateCalendarInput({
  value,
  onChange,
  ariaLabel = 'Choose a date',
  buttonClassName = '',
  emptyLabel,
  onClear,
}: {
  value: string
  onChange: (nextIso: string) => void
  ariaLabel?: string
  buttonClassName?: string
  emptyLabel?: string
  onClear?: () => void
}) {
  const [open, setOpen] = useState(false)
  const fallbackIso = value || localIso(new Date())
  const selected = parseIsoDate(fallbackIso)
  const [viewYear, setViewYear] = useState(() => selected.getFullYear())
  const [viewMonth, setViewMonth] = useState(() => selected.getMonth())
  const containerRef = useRef<HTMLDivElement | null>(null)
  const portalRef = useRef<HTMLDivElement | null>(null)
  const [popupStyle, setPopupStyle] = useState<CSSProperties | null>(null)
  const todayIso = localIso(new Date())

  useEffect(() => {
    const next = parseIsoDate(value || localIso(new Date()))
    if (!Number.isNaN(next.getTime())) {
      setViewYear(next.getFullYear())
      setViewMonth(next.getMonth())
    }
  }, [value])

  useEffect(() => {
    if (!open) return
    const updatePosition = () => {
      if (!containerRef.current) return
      const rect = containerRef.current.getBoundingClientRect()
      const popupHeight = 320
      const popupWidth = 280
      const spaceBelow = window.innerHeight - rect.bottom
      const openUp = spaceBelow < popupHeight && rect.top > spaceBelow
      setPopupStyle({
        position: 'fixed',
        zIndex: 95,
        width: popupWidth,
        ...(openUp
          ? { bottom: window.innerHeight - rect.top + 6 }
          : { top: rect.bottom + 6 }),
        left: Math.max(8, Math.min(rect.right - popupWidth, window.innerWidth - popupWidth - 8)),
      })
    }
    updatePosition()
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        !portalRef.current?.contains(target)
      ) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    window.addEventListener('resize', updatePosition)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('resize', updatePosition)
    }
  }, [open])

  const cells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth])

  const shiftMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth + delta, 1, 12, 0, 0)
    setViewYear(d.getFullYear())
    setViewMonth(d.getMonth())
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={`flex min-w-[136px] items-center justify-between gap-2 rounded-lg border bg-white px-2.5 text-xs font-semibold text-[#1F2937] transition-all ${
          open
            ? 'border-[#D14E9A] ring-2 ring-[#D14E9A]/15'
            : 'border-[#F3C4DF] hover:border-[#D14E9A]'
        } ${buttonClassName || 'h-7'}`}
      >
        <span>{value ? formatDisplayDate(value) : (emptyLabel ?? '—')}</span>
        <span className="flex items-center gap-1">
          {onClear && value && (
            <span
              role="button"
              tabIndex={-1}
              aria-label="Clear date"
              onClick={(e) => {
                e.stopPropagation()
                onClear()
                setOpen(false)
              }}
              className="rounded p-0.5 text-[#9CA3AF] hover:bg-slate-100 hover:text-rose-600"
            >
              <X size={11} aria-hidden />
            </span>
          )}
          <Calendar size={13} className="text-[#9CA3AF]" aria-hidden />
        </span>
      </button>

      {open &&
        popupStyle &&
        createPortal(
          <div
            ref={portalRef}
            role="dialog"
            aria-label="Select week date"
            style={popupStyle}
            className="overflow-hidden rounded-2xl border border-[#EAECEF] bg-white shadow-[0_16px_38px_rgba(15,23,42,0.16)]"
          >
          <div className="flex items-center justify-between border-b border-[#F3F4F6] px-3 py-2.5">
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                aria-label="Previous year"
                onClick={() => setViewYear((y) => y - 1)}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[#9CA3AF] transition-colors hover:bg-[#F8FAFC] hover:text-[#1F2937]"
              >
                <ChevronsLeft size={14} />
              </button>
              <button
                type="button"
                aria-label="Previous month"
                onClick={() => shiftMonth(-1)}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[#9CA3AF] transition-colors hover:bg-[#F8FAFC] hover:text-[#1F2937]"
              >
                <ChevronLeft size={14} />
              </button>
            </div>
            <span className="text-[13px] font-bold text-[#1F2937]">
              {SHORT_MONTHS[viewMonth]}&nbsp;&nbsp;{viewYear}
            </span>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                aria-label="Next month"
                onClick={() => shiftMonth(1)}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[#9CA3AF] transition-colors hover:bg-[#F8FAFC] hover:text-[#1F2937]"
              >
                <ChevronRight size={14} />
              </button>
              <button
                type="button"
                aria-label="Next year"
                onClick={() => setViewYear((y) => y + 1)}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[#9CA3AF] transition-colors hover:bg-[#F8FAFC] hover:text-[#1F2937]"
              >
                <ChevronsRight size={14} />
              </button>
            </div>
          </div>

          <div className="px-3 pb-2 pt-2.5">
            <div className="mb-1.5 grid grid-cols-7 text-center">
              {WEEKDAY_HEADERS.map((wd) => (
                <span key={wd} className="py-1 text-[11px] font-medium text-[#374151]">
                  {wd}
                </span>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-y-1 text-center">
              {cells.map((cell) => {
                const isSelected = cell.iso === value
                const isToday = cell.iso === todayIso
                return (
                  <div key={cell.iso} className="flex items-center justify-center">
                    <button
                      type="button"
                      onClick={() => {
                        onChange(cell.iso)
                        setOpen(false)
                      }}
                      className={`flex h-7 w-7 items-center justify-center rounded-lg text-xs transition-colors ${
                        isSelected
                          ? 'bg-[#D14E9A] font-semibold text-white shadow-[0_2px_8px_rgba(209,78,154,0.35)]'
                          : isToday
                            ? 'border border-[#D14E9A] font-semibold text-[#D14E9A] hover:bg-[#FDF2F8]'
                            : cell.inCurrentMonth
                              ? 'text-[#374151] hover:bg-[#FDF2F8] hover:text-[#D14E9A]'
                              : 'text-[#9CA3AF] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      {cell.day}
                    </button>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="border-t border-[#F3F4F6] py-2 text-center">
            <button
              type="button"
              onClick={() => {
                onChange(todayIso)
                setOpen(false)
              }}
              className="text-xs font-medium text-[#2563EB] transition-colors hover:text-[#1D4ED8] hover:underline"
            >
              Today
            </button>
          </div>
        </div>,
          document.body,
        )}
    </div>
  )
}

export interface FilterOption {
  value: string
  label: string
}

export function FilterSelectDropdown({
  value,
  placeholder,
  options,
  onChange,
  ariaLabel,
  widthClassName = 'w-[165px]',
}: {
  value: string
  placeholder: string
  options: FilterOption[]
  onChange: (nextValue: string) => void
  ariaLabel: string
  widthClassName?: string
}) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const selected = options.find((opt) => opt.value === value)

  return (
    <div ref={containerRef} className="relative">
      <div
        className={`flex h-9 items-center justify-between gap-1.5 rounded-[10px] border bg-white px-3 text-xs transition-all ${widthClassName} ${
          open
            ? 'border-[#D14E9A] ring-2 ring-[#D14E9A]/15'
            : 'border-[#EAECEF] hover:border-[#D14E9A]'
        }`}
      >
        <button
          type="button"
          aria-label={ariaLabel}
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
        >
          <span className={`truncate ${selected ? 'font-medium text-[#1F2937]' : 'text-[#9CA3AF]'}`}>
            {selected ? selected.label : placeholder}
          </span>
          {!value && <ChevronDown size={13} className="shrink-0 text-[#9CA3AF]" aria-hidden />}
        </button>
        {value && (
          <button
            type="button"
            aria-label={`Clear ${ariaLabel}`}
            onClick={() => {
              onChange('')
              setOpen(false)
            }}
            className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[#9CA3AF] hover:bg-[#F3F4F6] hover:text-[#1F2937]"
          >
            <X size={11} />
          </button>
        )}
      </div>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className="absolute left-0 top-10 z-30 max-h-64 min-w-[200px] overflow-y-auto rounded-2xl border border-[#EAECEF] bg-white p-1.5 shadow-[0_14px_34px_rgba(15,23,42,0.14)]"
        >
          {options.length === 0 ? (
            <div className="px-3 py-2 text-xs text-[#9CA3AF]">No options</div>
          ) : (
            options.map((opt) => {
              const active = opt.value === value
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    onChange(opt.value)
                    setOpen(false)
                  }}
                  className={`flex w-full items-center rounded-xl px-3 py-2 text-left text-xs transition-colors ${
                    active
                      ? 'bg-[#FDF2F8] font-semibold text-[#D14E9A]'
                      : 'font-medium text-[#1F2937] hover:bg-[#F8FAFC]'
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                </button>
              )
            })
          )}
        </div>
      )}
    </div>
  )
}

export function DateRangeCalendarInput({
  startDate,
  endDate,
  onChange,
}: {
  startDate: string
  endDate: string
  onChange: (nextStart: string, nextEnd: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [selectingPhase, setSelectingPhase] = useState<'start' | 'end'>('start')
  const today = useMemo(() => new Date(), [])
  const todayIso = localIso(today)
  const initialBase = startDate ? parseIsoDate(startDate) : today
  const [leftYear, setLeftYear] = useState(() => initialBase.getFullYear())
  const [leftMonth, setLeftMonth] = useState(() => initialBase.getMonth())
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const rightDate = new Date(leftYear, leftMonth + 1, 1, 12, 0, 0)
  const rightYear = rightDate.getFullYear()
  const rightMonth = rightDate.getMonth()
  const leftCells = useMemo(() => buildMonthGrid(leftYear, leftMonth), [leftYear, leftMonth])
  const rightCells = useMemo(() => buildMonthGrid(rightYear, rightMonth), [rightYear, rightMonth])

  const shiftMonth = (delta: number) => {
    const next = new Date(leftYear, leftMonth + delta, 1, 12, 0, 0)
    setLeftYear(next.getFullYear())
    setLeftMonth(next.getMonth())
  }

  const handleDayClick = (iso: string) => {
    if (selectingPhase === 'start' || !startDate) {
      onChange(iso, '')
      setSelectingPhase('end')
      return
    }
    if (iso < startDate) {
      onChange(iso, startDate)
    } else {
      onChange(startDate, iso)
    }
    setSelectingPhase('start')
    setOpen(false)
  }

  const renderMonthPanel = (year: number, month: number, cells: CalendarCell[]) => (
    <div className="w-[248px] px-3 py-2.5">
      <div className="mb-1.5 grid grid-cols-7 text-center">
        {WEEKDAY_HEADERS.map((wd) => (
          <span key={wd} className="py-1 text-[11px] font-medium text-[#374151]">{wd}</span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-y-1 text-center">
        {cells.map((cell) => {
          const isStart = cell.iso === startDate
          const isEnd = cell.iso === endDate
          const inRange = Boolean(startDate && endDate && cell.iso > startDate && cell.iso < endDate)
          const isToday = cell.iso === todayIso
          return (
            <div
              key={`${year}-${month}-${cell.iso}`}
              className={`flex items-center justify-center ${inRange ? 'bg-[#FDF2F8]' : ''}`}
            >
              <button
                type="button"
                onClick={() => handleDayClick(cell.iso)}
                className={`flex h-7 w-7 items-center justify-center rounded-lg text-xs transition-colors ${
                  isStart || isEnd
                    ? 'bg-[#D14E9A] font-semibold text-white shadow-[0_2px_8px_rgba(209,78,154,0.35)]'
                    : isToday
                      ? 'border border-[#D14E9A] font-semibold text-[#D14E9A] hover:bg-[#FDF2F8]'
                      : cell.inCurrentMonth
                        ? 'text-[#374151] hover:bg-[#FDF2F8] hover:text-[#D14E9A]'
                        : 'text-[#9CA3AF] hover:bg-[#F8FAFC]'
                }`}
              >
                {cell.day}
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )

  return (
    <div ref={containerRef} className="relative">
      <div
        className={`flex h-9 items-center gap-2 rounded-[10px] border bg-white px-3 text-xs transition-all ${
          open
            ? 'border-[#D14E9A] ring-2 ring-[#D14E9A]/15'
            : 'border-[#EAECEF] hover:border-[#D14E9A]'
        }`}
      >
        <button
          type="button"
          aria-label="Filter by date range"
          aria-expanded={open}
          onClick={() => {
            setSelectingPhase('start')
            setOpen((prev) => !prev)
          }}
          className="flex items-center gap-2 text-left"
        >
          <span className={startDate ? 'font-medium text-[#1F2937]' : 'text-[#9CA3AF]'}>
            {startDate ? formatDisplayDate(startDate) : 'Start date'}
          </span>
          <ArrowRight size={12} className="text-[#9CA3AF]" aria-hidden />
          <span className={endDate ? 'font-medium text-[#1F2937]' : 'text-[#9CA3AF]'}>
            {endDate ? formatDisplayDate(endDate) : 'End date'}
          </span>
        </button>
        {(startDate || endDate) ? (
          <button
            type="button"
            aria-label="Clear date range"
            onClick={() => {
              onChange('', '')
              setSelectingPhase('start')
            }}
            className="ml-1 flex h-4 w-4 items-center justify-center rounded-full text-[#9CA3AF] hover:bg-[#F3F4F6] hover:text-[#1F2937]"
          >
            <X size={11} />
          </button>
        ) : (
          <Calendar size={13} className="ml-1 text-[#9CA3AF]" aria-hidden />
        )}
      </div>

      {open && (
        <div
          role="dialog"
          aria-label="Select date range"
          className="absolute left-0 top-10 z-30 overflow-hidden rounded-2xl border border-[#EAECEF] bg-white shadow-[0_16px_38px_rgba(15,23,42,0.14)]"
        >
          <div className="flex items-center justify-between border-b border-[#F3F4F6] px-3 py-2.5">
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                aria-label="Previous year"
                onClick={() => setLeftYear((y) => y - 1)}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[#9CA3AF] hover:bg-[#F8FAFC] hover:text-[#1F2937]"
              >
                <ChevronsLeft size={14} />
              </button>
              <button
                type="button"
                aria-label="Previous month"
                onClick={() => shiftMonth(-1)}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[#9CA3AF] hover:bg-[#F8FAFC] hover:text-[#1F2937]"
              >
                <ChevronLeft size={14} />
              </button>
            </div>
            <div className="flex flex-1 items-center justify-around text-[13px] font-bold text-[#1F2937]">
              <span>{SHORT_MONTHS[leftMonth]}&nbsp;&nbsp;{leftYear}</span>
              <span className="hidden sm:inline">{SHORT_MONTHS[rightMonth]}&nbsp;&nbsp;{rightYear}</span>
            </div>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                aria-label="Next month"
                onClick={() => shiftMonth(1)}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[#9CA3AF] hover:bg-[#F8FAFC] hover:text-[#1F2937]"
              >
                <ChevronRight size={14} />
              </button>
              <button
                type="button"
                aria-label="Next year"
                onClick={() => setLeftYear((y) => y + 1)}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[#9CA3AF] hover:bg-[#F8FAFC] hover:text-[#1F2937]"
              >
                <ChevronsRight size={14} />
              </button>
            </div>
          </div>
          <div className="flex flex-col divide-y divide-[#F3F4F6] sm:flex-row sm:divide-x sm:divide-y-0">
            {renderMonthPanel(leftYear, leftMonth, leftCells)}
            <div className="hidden sm:block">{renderMonthPanel(rightYear, rightMonth, rightCells)}</div>
          </div>
        </div>
      )}
    </div>
  )
}
