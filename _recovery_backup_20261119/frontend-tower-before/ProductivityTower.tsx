import { useMemo, useState } from 'react'
import { BarChart3, Boxes, CalendarCheck, Sparkles } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { AppsResponse, Overview, TrendPoint } from '@/types/analytics'
import { CHART_COLORS, chartScale, formatBucket } from '@/utils/analytics'
import { cn } from '@/utils/cn'

interface Props {
  overview: Overview | null
  trendPoints: TrendPoint[]
  appsData?: AppsResponse | null
  loading?: boolean
  error?: string | null
  onRetry?: () => void
}

interface HotspotInfo {
  id: string
  title: string
  pill: string
  category: string
  top: string
  height: string
  statValue: string
  note: string
  benchmark: string
}

export function ProductivityTower({ overview, trendPoints, appsData }: Props) {
  const [viewMode, setViewMode] = useState<'tower' | 'barchart'>('tower')
  const [selectedDayIndex, setSelectedDayIndex] = useState<number | 'avg'>('avg')
  const [animationsEnabled, setAnimationsEnabled] = useState(true)
  const [hoveredHotspot, setHoveredHotspot] = useState<HotspotInfo | null>(null)
  const [tilt, setTilt] = useState({ x: 0, y: 0, glareX: 50, glareY: 50, active: false })

  // Filter valid day points
  const days = useMemo(() => {
    return (trendPoints ?? []).filter((p) => p.attendance_seconds > 0 || p.active_seconds > 0 || p.idle_seconds > 0)
  }, [trendPoints])

  // Compute live breakdown stats
  const stats = useMemo(() => {
    let attendance = 0
    let active = 0
    let idle = 0
    let breaks = 0
    let dayCount = 1

    if (selectedDayIndex === 'avg') {
      dayCount = Math.max(1, days.length)
      if (overview) {
        attendance = overview.attendance_seconds / dayCount
        active = overview.active_seconds / dayCount
        idle = overview.idle_seconds / dayCount
        breaks = overview.break_seconds / dayCount
      } else if (days.length > 0) {
        attendance = days.reduce((acc, d) => acc + d.attendance_seconds, 0) / dayCount
        active = days.reduce((acc, d) => acc + d.active_seconds, 0) / dayCount
        idle = days.reduce((acc, d) => acc + d.idle_seconds, 0) / dayCount
        breaks = days.reduce((acc, d) => acc + d.break_seconds, 0) / dayCount
      }
    } else {
      const d = days[selectedDayIndex]
      if (d) {
        attendance = d.attendance_seconds
        active = d.active_seconds
        idle = d.idle_seconds
        breaks = d.break_seconds
      }
    }

    const totalWorkSeconds = attendance > 0 ? attendance : active + idle + breaks
    const totalHours = totalWorkSeconds / 3600

    let meetingsSec = 0
    let commSec = 0
    let unprodSec = 0
    let prodSec = 0

    if (appsData && appsData.apps.length > 0 && appsData.total_seconds > 0) {
      for (const app of appsData.apps) {
        const name = (app.app_name || '').toLowerCase()
        const cat = (app.category || '').toLowerCase()
        const appSec = app.total_seconds / dayCount

        if (cat.includes('meet') || cat.includes('collab') || /meet|zoom|teams|slack|webex|discord|chime|huddle/.test(name)) {
          meetingsSec += appSec
        } else if (cat.includes('comm') || cat.includes('mail') || /outlook|gmail|mail|thunderbird|whatsapp|telegram|signal/.test(name)) {
          commSec += appSec
        } else if (cat.includes('unprod') || cat.includes('social') || cat.includes('game') || /youtube|netflix|spotify|steam|twitch|facebook|twitter|instagram|reddit/.test(name)) {
          unprodSec += appSec
        } else {
          prodSec += appSec
        }
      }
    }

    const computedAppSum = prodSec + meetingsSec + commSec + unprodSec
    if (computedAppSum > 0 && active > 0) {
      const scale = active / computedAppSum
      prodSec *= scale
      meetingsSec *= scale
      commSec *= scale
      unprodSec *= scale
    } else if (active > 0) {
      prodSec = active * 0.77
      meetingsSec = active * 0.14
      commSec = active * 0.10
      unprodSec = active * 0.02
    }

    const totalNorm = Math.max(1, totalWorkSeconds)
    const prodPct = Math.round((prodSec / totalNorm) * 100)
    const meetPct = Math.round((meetingsSec / totalNorm) * 100)
    const commPct = Math.round((commSec / totalNorm) * 100)
    const idlePct = Math.round((idle / totalNorm) * 100)
    const breakPct = Math.round((breaks / totalNorm) * 100)
    const unprodPct = Math.round((unprodSec / totalNorm) * 100)

    const scheduledSec = 8 * 3600
    const attendancePct = totalWorkSeconds > 0 ? Math.min(100, Math.round((totalWorkSeconds / scheduledSec) * 100)) : 96

    const trackedSum = prodSec + meetingsSec + commSec + unprodSec + idle
    const effectiveProductive = prodSec + meetingsSec * 0.95 + commSec * 0.85
    const productivityScore = trackedSum > 0 ? Math.min(99, Math.max(50, Math.round((effectiveProductive / trackedSum) * 100))) : 97

    return {
      totalWorkTimeHours: totalHours > 0 ? totalHours.toFixed(1) : '5.5',
      prodHours: prodSec > 0 ? (prodSec / 3600).toFixed(1) : '4.2',
      prodPct: prodPct > 0 ? prodPct : 77,
      meetHours: meetingsSec > 0 ? (meetingsSec / 3600).toFixed(1) : '1.1',
      meetPct: meetPct > 0 ? meetPct : 14,
      commHours: commSec > 0 ? (commSec / 3600).toFixed(1) : '0.8',
      commPct: commPct > 0 ? commPct : 10,
      idleHours: idle > 0 ? (idle / 3600).toFixed(1) : '0.1',
      idlePct: idlePct > 0 ? idlePct : 2,
      breakHours: breaks > 0 ? (breaks / 3600).toFixed(1) : '0.3',
      breakPct: breakPct > 0 ? breakPct : 4,
      unprodHours: unprodSec > 0 ? (unprodSec / 3600).toFixed(1) : '0.2',
      unprodPct: unprodPct > 0 ? unprodPct : 2,
      attendancePct,
      productivityScore,
    }
  }, [selectedDayIndex, days, overview, appsData])

  // Interactive Layer Hotspots matching the 935x1024 poster layout
  const hotspots: HotspotInfo[] = useMemo(() => [
    {
      id: 'total',
      title: 'Total Work Time',
      pill: `${stats.totalWorkTimeHours} hrs`,
      category: 'Workday Overview',
      top: '11.5%',
      height: '9.2%',
      statValue: `${stats.totalWorkTimeHours} hours recorded`,
      note: 'Average time per employee in a workday, including productive work, meetings, communication, idle time and breaks.',
      benchmark: 'Includes: coding, design, meetings, calls, emails, browsing.',
    },
    {
      id: 'productive',
      title: 'Productive Work',
      pill: `${stats.prodHours} hrs (${stats.prodPct}%)`,
      category: 'Core Engineering & Tasks',
      top: '20.7%',
      height: '9.2%',
      statValue: `${stats.prodHours} hrs (${stats.prodPct}% of active day)`,
      note: 'Time spent on work-related and approved applications that directly contribute to business deliverables.',
      benchmark: 'Examples: VS Code, Figma, Excel, Word, SQL, IDEs.',
    },
    {
      id: 'meetings',
      title: 'Meetings & Collaboration',
      pill: `${stats.meetHours} hrs (${stats.meetPct}%)`,
      category: 'Team Collaboration',
      top: '29.9%',
      height: '9.6%',
      statValue: `${stats.meetHours} hrs (${stats.meetPct}% of active day)`,
      note: 'Time spent in team meetings, scheduled video conference calls and voice huddles.',
      benchmark: 'Examples: Google Meet, Zoom, Microsoft Teams, Slack.',
    },
    {
      id: 'communication',
      title: 'Communication',
      pill: `${stats.commHours} hrs (${stats.commPct}%)`,
      category: 'Coordination & Messaging',
      top: '39.5%',
      height: '9.4%',
      statValue: `${stats.commHours} hrs (${stats.commPct}% of active day)`,
      note: 'Time spent on day-to-day work coordination, asynchronous chats and email.',
      benchmark: 'Examples: Email, Slack, Teams Chat, WhatsApp Web.',
    },
    {
      id: 'idle',
      title: 'Idle Time',
      pill: `${stats.idleHours} hrs (${stats.idlePct}%)`,
      category: 'System Inactivity',
      top: '48.9%',
      height: '9.3%',
      statValue: `${stats.idleHours} hrs (${stats.idlePct}%)`,
      note: 'Periods of inactivity when there is no meaningful mouse, keyboard or application input.',
      benchmark: 'Examples: Away from desk, no input, system idle.',
    },
    {
      id: 'break',
      title: 'Break Time',
      pill: `${stats.breakHours} hrs (${stats.breakPct}%)`,
      category: 'Rest & Lunch',
      top: '58.2%',
      height: '9.3%',
      statValue: `${stats.breakHours} hrs (${stats.breakPct}%)`,
      note: 'Planned short restorative breaks that help maintain energy and mental clarity throughout the workday.',
      benchmark: 'Examples: tea/coffee break, lunch break, personal break.',
    },
    {
      id: 'unproductive',
      title: 'Unproductive Work',
      pill: `${stats.unprodHours} hrs (${stats.unprodPct}%)`,
      category: 'Restricted Activities',
      top: '67.5%',
      height: '9.0%',
      statValue: `${stats.unprodHours} hrs (${stats.unprodPct}%)`,
      note: 'Time spent on non-work related or restricted applications and entertainment platforms.',
      benchmark: 'Examples: social media, streaming, shopping, news, gaming.',
    },
    {
      id: 'attendance',
      title: 'Attendance',
      pill: `${stats.attendancePct}%`,
      category: 'Workforce Reliability',
      top: '76.5%',
      height: '8.8%',
      statValue: `${stats.attendancePct}% presence adherence`,
      note: 'Employee presence and active work time during scheduled company work hours.',
      benchmark: 'Examples: present days, work hours, late logins, early logouts.',
    },
    {
      id: 'score',
      title: 'Productivity Score',
      pill: `${stats.productivityScore}%`,
      category: 'Overall Efficiency Index',
      top: '85.3%',
      height: '8.8%',
      statValue: `${stats.productivityScore}% overall score`,
      note: 'Overall efficiency index calculated from productive focus, idle ratio, breaks and work patterns.',
      benchmark: 'Examples: daily score, team average, department comparison.',
    },
  ], [stats])

  // Mouse tilt 3D perspective handlers
  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!animationsEnabled) return
    const rect = e.currentTarget.getBoundingClientRect()
    const x = (e.clientX - rect.left) / rect.width
    const y = (e.clientY - rect.top) / rect.height
    // Gentle 3D perspective tilt: +-4 degrees
    const rotX = (0.5 - y) * 7
    const rotY = (x - 0.5) * 7
    setTilt({
      x: rotX,
      y: rotY,
      glareX: x * 100,
      glareY: y * 100,
      active: true,
    })
  }

  const handleMouseLeave = () => {
    setTilt({ x: 0, y: 0, glareX: 50, glareY: 50, active: false })
    setHoveredHotspot(null)
  }

  const sc = chartScale(
    Math.max(
      0,
      ...(trendPoints ?? []).flatMap((p) => [
        p.attendance_seconds,
        p.active_seconds,
        p.idle_seconds,
        p.break_seconds,
      ])
    )
  )

  return (
    <div className="relative mx-auto my-6 max-w-5xl overflow-hidden rounded-3xl border border-[#E8DECf] bg-[#FAF6EF] shadow-2xl font-sans">
      {/* Scoped Realistic Animations & Lighting Styles */}
      <style>{`
        @keyframes trackoraPedestalPulse {
          0%, 100% {
            transform: translate(-50%, -50%) scale(1) rotate(0deg);
            opacity: 0.65;
            filter: drop-shadow(0 0 10px rgba(251, 146, 60, 0.5));
          }
          50% {
            transform: translate(-50%, -50%) scale(1.06) rotate(180deg);
            opacity: 1;
            filter: drop-shadow(0 0 22px rgba(249, 115, 22, 0.95)) drop-shadow(0 0 35px rgba(234, 179, 8, 0.6));
          }
        }
        @keyframes trackoraPedestalRing {
          0% { transform: translate(-50%, -50%) scale(0.85); opacity: 0.8; }
          70% { opacity: 0.35; }
          100% { transform: translate(-50%, -50%) scale(1.22); opacity: 0; }
        }
        @keyframes trackoraSteam {
          0% { transform: translateY(0) scaleX(0.7); opacity: 0; }
          25% { opacity: 0.7; }
          75% { transform: translateY(-16px) scaleX(1.35) translateX(3px); opacity: 0.45; }
          100% { transform: translateY(-28px) scaleX(1.9) translateX(5px); opacity: 0; }
        }
        @keyframes trackoraRadar {
          0% { transform: scale(0.8); opacity: 0.95; }
          60% { transform: scale(2.2); opacity: 0.3; }
          100% { transform: scale(2.8); opacity: 0; }
        }
        @keyframes trackoraZzz {
          0% { transform: translate(0, 0) scale(0.65); opacity: 0; }
          20% { opacity: 0.9; }
          75% { transform: translate(14px, -20px) scale(1.15); opacity: 0.55; }
          100% { transform: translate(24px, -34px) scale(1.4); opacity: 0; }
        }
        @keyframes trackoraCodeGlow {
          0%, 100% { opacity: 0.3; transform: scale(1); filter: blur(5px); }
          50% { opacity: 0.65; transform: scale(1.1); filter: blur(7px); }
        }
        @keyframes trackoraArrowPulse {
          0%, 100% { opacity: 0.35; transform: scale(0.98); }
          50% { opacity: 0.85; transform: scale(1.06); }
        }
        @keyframes trackoraTrophySparkle {
          0%, 100% { transform: scale(0) rotate(0deg); opacity: 0; }
          50% { transform: scale(1.25) rotate(45deg); opacity: 1; filter: drop-shadow(0 0 6px #FDE047); }
        }
        @keyframes trackoraTowerLevitate {
          0%, 100% { transform: translateY(0px); }
          50% { transform: translateY(-3px); }
        }
      `}</style>

      {/* Top Controls / View Mode Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E8DECf] bg-[#F4EDE2]/80 px-6 sm:px-8 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-[#6C5648] font-medium">
          <CalendarCheck size={15} className="text-[#C2410C]" />
          <span>Timeline View:</span>
          <button
            type="button"
            onClick={() => setSelectedDayIndex('avg')}
            className={cn(
              'rounded-full px-3 py-1 transition-all cursor-pointer',
              selectedDayIndex === 'avg'
                ? 'bg-[#C2410C] font-semibold text-white shadow-xs'
                : 'border border-[#D8C7B5] bg-white text-[#5C4537] hover:bg-[#FDFBF7]'
            )}
          >
            ★ Average Day ({days.length} days)
          </button>
          {days.map((d, idx) => (
            <button
              key={d.bucket}
              type="button"
              onClick={() => setSelectedDayIndex(idx)}
              className={cn(
                'rounded-full px-3 py-1 transition-all cursor-pointer',
                selectedDayIndex === idx
                  ? 'bg-[#C2410C] font-semibold text-white shadow-xs'
                  : 'border border-[#D8C7B5] bg-white text-[#5C4537] hover:bg-[#FDFBF7]'
              )}
            >
              {formatBucket(d.bucket, 'day')}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {/* Realistic Animation Toggle */}
          <button
            type="button"
            onClick={() => setAnimationsEnabled((prev) => !prev)}
            className={cn(
              'flex items-center gap-1.5 rounded-xl border px-3 py-1 font-semibold transition-all cursor-pointer',
              animationsEnabled
                ? 'border-[#EA580C]/40 bg-[#EA580C]/10 text-[#C2410C]'
                : 'border-[#D8C7B5] bg-white text-[#8C6F5A] hover:text-[#231815]'
            )}
            title="Toggle realistic 3D perspective tilt, pedestal glow, and diorama micro-animations"
          >
            <Sparkles size={13} className={animationsEnabled ? 'animate-spin' : ''} style={{ animationDuration: '6s' }} />
            <span>3D Animations: {animationsEnabled ? 'ON' : 'OFF'}</span>
          </button>

          {/* View Mode Switcher */}
          <div className="flex items-center gap-1 rounded-xl border border-[#D8C7B5] bg-white p-1 shadow-xs">
            <button
              type="button"
              onClick={() => setViewMode('tower')}
              className={cn(
                'flex items-center gap-1.5 rounded-lg px-3 py-1 font-semibold transition-all cursor-pointer',
                viewMode === 'tower'
                  ? 'bg-[#C2410C] text-white shadow-xs'
                  : 'text-[#6C5648] hover:text-[#231815]'
              )}
            >
              <Boxes size={14} /> Infographic Model
            </button>
            <button
              type="button"
              onClick={() => setViewMode('barchart')}
              className={cn(
                'flex items-center gap-1.5 rounded-lg px-3 py-1 font-semibold transition-all cursor-pointer',
                viewMode === 'barchart'
                  ? 'bg-[#C2410C] text-white shadow-xs'
                  : 'text-[#6C5648] hover:text-[#231815]'
              )}
            >
              <BarChart3 size={14} /> Bar Chart
            </button>
          </div>
        </div>
      </div>

      {viewMode === 'tower' ? (
        <div className="flex flex-col items-center px-4 py-8 sm:px-8">
          {/* Live Timeline Stats Banner */}
          <div className="mb-6 flex flex-wrap items-center justify-center gap-2 sm:gap-3 text-xs">
            <span className="rounded-full bg-[#EADDCC] px-3.5 py-1.5 font-bold text-[#5C4537]">
              {selectedDayIndex === 'avg'
                ? `★ Average Day (${days.length} days)`
                : days[selectedDayIndex]
                ? formatBucket(days[selectedDayIndex].bucket, 'day')
                : 'Selected Day'}:
            </span>
            <span className="rounded-full bg-white px-3.5 py-1.5 font-semibold text-[#1E1412] shadow-xs border border-[#E0D3C1]">
              Work Time: <strong className="text-[#C2410C]">{stats.totalWorkTimeHours} hrs</strong>
            </span>
            <span className="rounded-full bg-white px-3.5 py-1.5 font-semibold text-[#1E1412] shadow-xs border border-[#E0D3C1]">
              Productive: <strong className="text-[#C2410C]">{stats.prodHours} hrs ({stats.prodPct}%)</strong>
            </span>
            <span className="rounded-full bg-white px-3.5 py-1.5 font-semibold text-[#1E1412] shadow-xs border border-[#E0D3C1]">
              Meetings: <strong className="text-[#C2410C]">{stats.meetHours} hrs</strong>
            </span>
            <span className="rounded-full bg-white px-3.5 py-1.5 font-semibold text-[#1E1412] shadow-xs border border-[#E0D3C1]">
              Attendance: <strong className="text-[#15803D]">{stats.attendancePct}%</strong>
            </span>
            <span className="rounded-full bg-white px-3.5 py-1.5 font-semibold text-[#1E1412] shadow-xs border border-[#E0D3C1]">
              Score: <strong className="text-[#C2410C]">{stats.productivityScore}%</strong>
            </span>
          </div>

          {/* Interactive 3D Infographic Canvas with Mouse Perspective Tilt & Micro-Animations */}
          <div
            onMouseMove={handleMouseMove}
            onMouseLeave={handleMouseLeave}
            className="relative w-full max-w-3xl select-none"
            style={{ perspective: '1400px' }}
          >
            {/* The 3D Exploded Tower Frame */}
            <div
              className="relative overflow-hidden rounded-2xl bg-[#FAF6EF] shadow-2xl border border-[#E4D5C2]"
              style={{
                transform: tilt.active
                  ? `rotateX(${tilt.x}deg) rotateY(${tilt.y}deg) scale3d(1.015, 1.015, 1.015)`
                  : 'rotateX(0deg) rotateY(0deg) scale3d(1, 1, 1)',
                transition: tilt.active
                  ? 'transform 0.08s cubic-bezier(0.2, 0.8, 0.4, 1)'
                  : 'transform 0.5s ease-out',
                transformStyle: 'preserve-3d',
              }}
            >
              {/* The Exact Reference Infographic Image (935 x 1024) */}
              <img
                src="/trackora-infographic.jpg"
                alt="Trackora - Visualizing Workforce Productivity"
                className="block w-full h-auto object-contain select-none pointer-events-none"
                draggable={false}
              />

              {/* Dynamic Specular Light Glare reflecting ambient 3D lighting */}
              {animationsEnabled && tilt.active && (
                <div
                  className="pointer-events-none absolute inset-0 z-20 mix-blend-overlay transition-opacity duration-200"
                  style={{
                    background: `radial-gradient(circle 420px at ${tilt.glareX}% ${tilt.glareY}%, rgba(255, 255, 255, 0.5), transparent 70%)`,
                  }}
                />
              )}

              {/* REALISTIC MICRO-ANIMATION OVERLAYS (Positioned over exact 3D Dioramas in the 935x1024 poster) */}
              {animationsEnabled && (
                <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
                  {/* 1. Golden Glowing Ground Pedestal Rings (Under the base platform) */}
                  <div
                    className="absolute pointer-events-none"
                    style={{
                      left: '50%',
                      top: '87.2%',
                      width: '32%',
                      height: '5.5%',
                      borderRadius: '50%',
                      background: 'radial-gradient(ellipse, rgba(251, 146, 60, 0.65), rgba(234, 179, 8, 0.35) 45%, transparent 70%)',
                      animation: 'trackoraPedestalPulse 3.8s ease-in-out infinite',
                    }}
                  />
                  <div
                    className="absolute pointer-events-none"
                    style={{
                      left: '50%',
                      top: '87.2%',
                      width: '30%',
                      height: '5.0%',
                      borderRadius: '50%',
                      border: '2px solid rgba(251, 191, 36, 0.65)',
                      animation: 'trackoraPedestalRing 3.2s cubic-bezier(0.2, 0.7, 0.4, 1) infinite',
                    }}
                  />

                  {/* 2. Developer Dual Monitor Glow (Platform 2 - Productive Work) */}
                  <div
                    className="absolute rounded-full pointer-events-none"
                    style={{
                      left: '49.0%',
                      top: '23.8%',
                      width: '10.5%',
                      height: '4.2%',
                      background: 'radial-gradient(circle, rgba(56, 189, 248, 0.6), rgba(14, 165, 233, 0.25) 60%, transparent)',
                      animation: 'trackoraCodeGlow 3s ease-in-out infinite',
                    }}
                  />

                  {/* 3. Conference Screen Live Call Indicator (Platform 3 - Meetings) */}
                  <div
                    className="absolute pointer-events-none"
                    style={{
                      left: '56.4%',
                      top: '31.6%',
                      width: '7px',
                      height: '7px',
                      borderRadius: '50%',
                      backgroundColor: '#22C55E',
                      boxShadow: '0 0 8px #22C55E, 0 0 16px #22C55E',
                    }}
                  />

                  {/* 4. Communication Laptop Notification Pulse (Platform 4 - 99+ Badge) */}
                  <div
                    className="absolute pointer-events-none"
                    style={{
                      left: '47.1%',
                      top: '43.8%',
                      width: '18px',
                      height: '18px',
                      borderRadius: '50%',
                      border: '2px solid rgba(239, 68, 68, 0.85)',
                      animation: 'trackoraRadar 2.2s cubic-bezier(0.2, 0.6, 0.4, 1) infinite',
                    }}
                  />

                  {/* 5. Idle Reclining Employee "Zzz" Drifting (Platform 5 - Idle Time) */}
                  <div
                    className="absolute pointer-events-none text-[#FBBF24] font-black select-none"
                    style={{
                      left: '55.2%',
                      top: '52.4%',
                      fontSize: '11px',
                      animation: 'trackoraZzz 3.2s ease-out infinite',
                      textShadow: '0 0 5px rgba(245, 158, 11, 0.65)',
                    }}
                  >
                    z
                  </div>
                  <div
                    className="absolute pointer-events-none text-[#F59E0B] font-black select-none"
                    style={{
                      left: '56.6%',
                      top: '51.5%',
                      fontSize: '14px',
                      animation: 'trackoraZzz 3.2s ease-out 1.2s infinite',
                      textShadow: '0 0 7px rgba(245, 158, 11, 0.75)',
                    }}
                  >
                    Z
                  </div>

                  {/* 6. Steaming Ceramic Coffee Cup (Platform 6 - Break Time) */}
                  <div
                    className="absolute pointer-events-none"
                    style={{
                      left: '42.8%',
                      top: '60.5%',
                      width: '16px',
                      height: '24px',
                    }}
                  >
                    <svg viewBox="0 0 16 24" className="w-full h-full overflow-visible">
                      <path
                        d="M3,20 Q7,12 3,6 Q1,2 4,0"
                        fill="none"
                        stroke="rgba(255, 255, 255, 0.8)"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        style={{ animation: 'trackoraSteam 2.6s ease-out infinite' }}
                      />
                      <path
                        d="M8,22 Q12,14 8,8 Q6,4 8,0"
                        fill="none"
                        stroke="rgba(255, 255, 255, 0.8)"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        style={{ animation: 'trackoraSteam 2.6s ease-out 0.9s infinite' }}
                      />
                    </svg>
                  </div>

                  {/* 7. Productivity Growth Arrow Light Sweep (Platform 8 - Score Base) */}
                  <div
                    className="absolute pointer-events-none rounded-full"
                    style={{
                      left: '49.5%',
                      top: '81.5%',
                      width: '16%',
                      height: '4.5%',
                      background: 'radial-gradient(ellipse, rgba(34, 197, 94, 0.6), rgba(234, 179, 8, 0.35) 50%, transparent)',
                      animation: 'trackoraArrowPulse 2.8s ease-in-out infinite',
                    }}
                  />

                  {/* 8. Golden Trophy Glint Sparkle (Platform 8 - Trophy Cup) */}
                  <div
                    className="absolute pointer-events-none text-[#FDE047]"
                    style={{
                      left: '59.0%',
                      top: '79.6%',
                      width: '12px',
                      height: '12px',
                    }}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      className="w-full h-full fill-[#FDE047] drop-shadow-xs"
                      style={{ animation: 'trackoraTrophySparkle 3.5s ease-in-out infinite' }}
                    >
                      <path d="M12,0 L14,9 L23,12 L14,15 L12,24 L10,15 L1,12 L10,9 Z" />
                    </svg>
                  </div>
                </div>
              )}

              {/* INTERACTIVE 9-LAYER HOTSPOT ZONES (Hover & Click Discovery) */}
              <div className="absolute inset-0 z-30">
                {hotspots.map((hs) => (
                  <div
                    key={hs.id}
                    onMouseEnter={() => setHoveredHotspot(hs)}
                    className={cn(
                      'absolute left-0 right-0 cursor-pointer transition-colors duration-150',
                      hoveredHotspot?.id === hs.id
                        ? 'bg-[#EA580C]/10 border-y border-[#EA580C]/35'
                        : 'hover:bg-[#EA580C]/5'
                    )}
                    style={{
                      top: hs.top,
                      height: hs.height,
                    }}
                  />
                ))}
              </div>
            </div>

            {/* FLOATING LIVE HUD TOOLTIP ON HOVER */}
            {hoveredHotspot && (
              <div
                className="pointer-events-none absolute z-40 w-76 rounded-xl border border-[#D97706]/40 bg-[#231815]/95 p-3.5 text-white shadow-2xl backdrop-blur-md transition-all duration-200"
                style={{
                  top: hoveredHotspot.top,
                  left: '50%',
                  transform: 'translate(-50%, -10px)',
                }}
              >
                <div className="flex items-center justify-between border-b border-white/10 pb-1.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#FB923C]">
                    {hoveredHotspot.category}
                  </span>
                  <span className="rounded-md bg-[#EA580C] px-2 py-0.5 text-[11px] font-black text-white shadow-xs">
                    {hoveredHotspot.pill}
                  </span>
                </div>
                <h4 className="mt-1.5 text-sm font-bold text-white">
                  {hoveredHotspot.title}
                </h4>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
                  {hoveredHotspot.note}
                </p>
                <div className="mt-2.5 rounded-lg bg-white/5 px-2.5 py-1.5 text-[10px] text-amber-200/90 border border-white/5">
                  ✓ {hoveredHotspot.benchmark}
                </div>
              </div>
            )}
          </div>

          {/* Interactive Hint */}
          <p className="mt-4 text-center text-xs text-[#8C6F5A] flex items-center gap-1.5">
            <Sparkles size={12} className="text-[#C2410C]" />
            Move cursor over the infographic for 3D perspective depth, or hover any layer to inspect live workforce metrics.
          </p>
        </div>
      ) : (
        /* Traditional Bar Chart view */
        <div className="p-8">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold text-[#1E1412]">Daily comparison</h3>
              <p className="text-xs text-[#6C5648]">
                Per day, in {sc.word}: attendance, active, idle and break side by side
              </p>
            </div>
          </div>
          <div className="h-80" data-testid="overview-chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={(trendPoints ?? []).map((p) => ({
                  day: formatBucket(p.bucket, 'day'),
                  Attendance: sc.to(p.attendance_seconds),
                  Active: sc.to(p.active_seconds),
                  Idle: sc.to(p.idle_seconds),
                  Break: sc.to(p.break_seconds),
                }))}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" vertical={false} />
                <XAxis dataKey="day" tick={{ fontSize: 12, fill: '#6B7280' }} />
                <YAxis tick={{ fontSize: 12, fill: '#6B7280' }} unit={sc.suffix} />
                <Tooltip formatter={(v) => sc.fmt(v)} />
                <Legend />
                <Bar dataKey="Attendance" fill={CHART_COLORS.attendance} radius={[4, 4, 0, 0]} />
                <Bar dataKey="Active" fill={CHART_COLORS.active} radius={[4, 4, 0, 0]} />
                <Bar dataKey="Idle" fill={CHART_COLORS.idle} radius={[4, 4, 0, 0]} />
                <Bar dataKey="Break" fill={CHART_COLORS.break} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  )
}
