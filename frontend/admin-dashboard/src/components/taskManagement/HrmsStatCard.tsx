interface HrmsStatCardProps {
  label: string
  value: string | number
  changeLabel: string
  tone?: 'up' | 'down' | 'neutral'
}

/** White metric card with 3px #D14E9A gradient top accent bar matching HRMS_BillionMedia_Frontend. */
export function HrmsStatCard({
  label,
  value,
  changeLabel,
  tone = 'neutral',
}: HrmsStatCardProps) {
  const toneClass =
    tone === 'up' ? 'text-[#10B981]' : tone === 'down' ? 'text-[#D14E9A]' : 'text-[#6B7280]'

  return (
    <div className="group relative min-h-[122px] overflow-hidden rounded-[15px] border border-[#EAECEF] bg-white px-[22px] pt-[20px] pb-[18px] shadow-[0_3px_8px_rgba(15,23,42,0.035),0_10px_22px_rgba(15,23,42,0.035)] transition-all duration-200 hover:-translate-y-[3px] hover:border-[#D14E9A]/30 hover:shadow-[0_9px_24px_rgba(15,23,42,0.085)]">
      <div
        className="absolute inset-x-0 top-0 h-[3px]"
        style={{ background: 'linear-gradient(90deg, #D14E9A, rgba(209, 78, 154, 0.35))' }}
      />
      <div className="mb-3 text-[13px] font-semibold text-[#6B7280]">{label}</div>
      <div className="mb-2 text-[28px] font-extrabold leading-[1.05] tracking-[-0.03em] text-[#1F2937]">
        {value}
      </div>
      <div className={`text-[11px] font-semibold ${toneClass}`}>{changeLabel}</div>
    </div>
  )
}
