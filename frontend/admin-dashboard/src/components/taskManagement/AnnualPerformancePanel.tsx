import type { ReactNode } from 'react'
import { ChevronUp, Info, RefreshCw, Trophy } from 'lucide-react'
import { Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import type { AnnualPerformance, PerformancePieSlice } from '@/types/task'

export function BandTag({ annual }: { annual: AnnualPerformance }) {
  return <span className="rounded px-2.5 py-0.5 text-xs font-bold text-white" style={{ background: annual.band_color }}>{annual.band_name}</span>
}

function Pillar({ title, points, percent, color, detail }: { title: string; points: number; percent: number; color: string; detail: string }) {
  return (
    <div className="rounded-lg border border-[#EAECEF] bg-[#f8fafc] px-4 py-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase text-[#6B7280]">{title} (50 pts)</span>
        <strong className="text-sm" style={{ color }}>{points} / 50</strong>
      </div>
      <div className="my-2.5 h-1.5 overflow-hidden rounded-full bg-[#e2e8f0]">
        <div className="h-full rounded-full" style={{ width: `${Math.min(100, percent)}%`, background: color }} />
      </div>
      <p className="text-[11px] text-[#6B7280]">{detail}</p>
    </div>
  )
}

function PieCard({ title, subtitle, data, unit, innerRadius }: {
  title: string
  subtitle: string
  data: PerformancePieSlice[]
  unit: string
  innerRadius: number
}) {
  const slices = data.filter((slice) => slice.value > 0)
  return (
    <div className="rounded-lg border border-[#EAECEF] bg-white px-4 py-3.5">
      <h4 className="text-[13px] font-bold text-[#1F2937]">{title}</h4>
      <p className="mb-2 text-[11px] text-[#6B7280]">{subtitle}</p>
      {slices.length === 0 ? (
        <p className="flex h-[230px] items-center justify-center text-xs text-[#6B7280]">No closed months yet.</p>
      ) : (
        <div className="h-[230px]">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie data={slices} dataKey="value" nameKey="name" cx="50%" cy="46%" innerRadius={innerRadius} outerRadius={75} paddingAngle={slices.length > 1 ? 2 : 0} isAnimationActive={false}>
                {slices.map((slice) => <Cell key={slice.name} fill={slice.color} />)}
              </Pie>
              <Tooltip formatter={(value, name) => [`${value} ${unit}`, String(name)]} />
              <Legend verticalAlign="bottom" height={38} formatter={(value) => <span className="text-[11px] text-[#64748b]">{value}</span>} />
            </PieChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  )
}

function Indicator({ value, label }: { value: ReactNode; label: string }) {
  return (
    <div>
      <div className="text-[22px] font-extrabold text-[#6d28d9]">{value}</div>
      <div className="text-[10.5px] text-[#5b21b6]">{label}</div>
    </div>
  )
}

/** HRMS "Annual Performance Assessment", opened by an admin with "Calculate Annual Performance". */
export function AnnualPerformancePanel({ annual, employeeName, loading, onRecalculate, onHide }: {
  annual: AnnualPerformance
  employeeName: string
  loading: boolean
  onRecalculate: () => void
  onHide: () => void
}) {
  return (
    <section aria-label="Annual performance assessment" className="mb-5 rounded-xl border-2 border-[#6366f1] bg-white px-6 py-5 shadow-[0_10px_25px_-5px_rgba(99,102,241,0.15)]">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-[#EAECEF] pb-3.5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Trophy size={22} className="text-[#f59e0b]" aria-hidden />
            <h3 className="text-lg font-bold text-[#1F2937]">Annual Performance Assessment — {employeeName}</h3>
            <BandTag annual={annual} />
          </div>
          <p className="mt-1 text-xs text-[#6B7280]">
            Evaluated across <strong>{annual.evaluated_months_count} closed months</strong> ({annual.evaluated_period_label}) • Evaluation Year: <strong>{annual.evaluated_year}</strong>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" disabled={loading} onClick={onRecalculate} className="inline-flex items-center gap-1.5 rounded-md border border-[#dfe1e6] bg-white px-2.5 py-1 text-xs font-semibold text-[#1F2937] hover:border-[#D14E9A] disabled:opacity-60">
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} aria-hidden /> Recalculate
          </button>
          <button type="button" onClick={onHide} className="inline-flex items-center gap-1 px-2 py-1 text-xs text-[#6B7280] hover:text-[#1F2937]">
            <ChevronUp size={13} aria-hidden /> Hide
          </button>
        </div>
      </div>

      <div className="mb-4 rounded-lg bg-[#0f172a] px-[18px] py-3 font-mono">
        <p className="text-[11.5px] text-[#94a3b8]">We split the annual score into two 50% pillars:</p>
        <p className="mt-1 text-sm font-bold tracking-[0.02em] text-[#38bdf8]">Final Performance Score (100) = Capacity Score (50 pts) + Quality Score (50 pts)</p>
      </div>

      <div className="mb-5 grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-lg border border-[#bfdbfe] bg-gradient-to-br from-[#eff6ff] to-[#e0e7ff] px-4 py-3.5">
          <p className="text-[11px] font-semibold uppercase text-[#1e40af]">Final Performance Score</p>
          <p className="my-1 text-[26px] font-extrabold text-[#1e3a8a]">{annual.final_score} <span className="text-sm font-semibold text-[#475569]">/ 100</span></p>
          <p className="text-[11.5px] font-semibold" style={{ color: annual.band_color }}>{annual.assessment_summary}</p>
        </div>
        <div className="rounded-lg border border-[#ddd6fe] bg-gradient-to-br from-[#f5f3ff] to-[#ede9fe] px-4 py-3.5">
          <p className="text-[11px] font-semibold uppercase text-[#5b21b6]">Supporting Indicators</p>
          <div className="my-1.5 flex flex-wrap items-baseline gap-[18px]">
            <Indicator value={annual.overall_on_time_pct === null ? '—' : `${annual.overall_on_time_pct}%`} label="On time" />
            <Indicator value={annual.total_reworks} label="Rework rounds" />
          </div>
          <p className="text-[11px] text-[#6b7280]">Context metrics; not included in the score</p>
        </div>
        <Pillar
          title="Capacity Score" points={annual.capacity_score} percent={annual.capacity_percentage} color="#2563eb"
          detail={`${annual.total_completed_hours}h / ${annual.presented_target_hours}h completed (${annual.capacity_percentage}%)`}
        />
        <Pillar
          title="Quality Score" points={annual.quality_score} percent={annual.quality_percentage} color="#10b981"
          detail={`${annual.overall_avg_rating ?? '—'} / 5.0 Average Star Rating (${annual.quality_percentage}%)`}
        />
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <PieCard
          title="Score Composition (100-Point Split)" subtitle="50% Work Capacity + 50% Work Quality Pillar Contribution"
          data={annual.score_pie_data} unit="pts" innerRadius={45}
        />
        <PieCard
          title="Monthly Target Achievement Distribution" subtitle={`Consistency across ${annual.evaluated_months_count} closed months evaluated`}
          data={annual.target_met_pie_data} unit="months" innerRadius={0}
        />
      </div>

      <p className="flex items-start gap-2 rounded-md border border-dashed border-[#EAECEF] bg-[#f8fafc] px-3 py-2 text-[11.5px] text-[#6B7280]">
        <Info size={13} className="mt-0.5 shrink-0 text-[#4f46e5]" aria-hidden />
        <span>
          <strong>Dynamic Month Evaluation:</strong> Calculated for <strong>{annual.evaluated_months_count} closed months</strong> ({annual.evaluated_period_label}). When upcoming months finish and close, the annual target will use the configured daily target on each scheduled workday in those months and update the score charts.
        </span>
      </p>
    </section>
  )
}
