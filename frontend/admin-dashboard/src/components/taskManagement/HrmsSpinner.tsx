import { cn } from '@/utils/cn'

interface HrmsSpinnerProps {
  tip?: string
  size?: 'sm' | 'md' | 'lg'
  className?: string
}

export function HrmsSpinner({ tip, size = 'lg', className }: HrmsSpinnerProps) {
  const boxSize = size === 'sm' ? 'h-4 w-4' : size === 'md' ? 'h-6 w-6' : 'h-8 w-8'
  const dotSize = size === 'sm' ? 'h-1.5 w-1.5' : size === 'md' ? 'h-2.5 w-2.5' : 'h-3.5 w-3.5'

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn('flex flex-col items-center justify-center gap-3', className)}
    >
      <span
        aria-hidden
        className={cn('relative inline-block animate-spin [animation-duration:1.2s]', boxSize)}
      >
        <span className={cn('absolute left-0 top-0 rounded-full bg-[#D14E9A]', dotSize)} />
        <span className={cn('absolute right-0 top-0 rounded-full bg-[#D14E9A] opacity-75', dotSize)} />
        <span className={cn('absolute bottom-0 right-0 rounded-full bg-[#D14E9A] opacity-50', dotSize)} />
        <span className={cn('absolute bottom-0 left-0 rounded-full bg-[#D14E9A] opacity-30', dotSize)} />
      </span>
      {tip && (
        <span className="text-[13px] font-medium text-[#D14E9A]">{tip}</span>
      )}
    </div>
  )
}
