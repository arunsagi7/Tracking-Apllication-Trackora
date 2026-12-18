import type { OfficeZone } from './officeZonesData'

export function OfficeZoneItem({
  zone,
  isCurrentZone,
  isLocked = false,
  lockedByName = null,
  onSelect,
}: {
  zone: OfficeZone
  isCurrentZone: boolean
  isLocked?: boolean
  lockedByName?: string | null
  onSelect: (zone: OfficeZone) => void
}) {
  if (zone.type === 'cabin') {
    const isWarRoom = zone.id === 'war-room'
    const numChairs = isWarRoom ? 5 : zone.width > 360 ? 4 : 3
    const tableHeight = isWarRoom ? 124 : Math.min(zone.height - 118, 62)
    const tableWidth = isWarRoom ? 250 : Math.min(zone.width - 104, 236)
    return (
      <div
        onClick={(e) => {
          e.stopPropagation()
          onSelect(zone)
        }}
        title={isLocked ? `${zone.name} is locked${lockedByName ? ` by ${lockedByName}` : ''} — click to knock` : `Click to enter ${zone.name}`}
        style={{
          position: 'absolute',
          left: zone.x,
          top: zone.y,
          width: zone.width,
          height: zone.height,
          border: isCurrentZone ? '2px solid #2563eb' : isLocked ? '2px solid #f59e0b' : '1.5px dashed #93c5fd',
          borderRadius: 16,
          backgroundColor: isCurrentZone ? 'rgba(37, 99, 235, 0.06)' : isLocked ? 'rgba(254, 243, 199, 0.35)' : 'rgba(239, 246, 255, 0.45)',
          cursor: 'pointer',
          transition: 'all 0.2s ease',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          boxShadow: isCurrentZone ? '0 0 16px rgba(37, 99, 235, 0.15)' : isLocked ? '0 0 12px rgba(245, 158, 11, 0.18)' : 'none',
        }}
      >
        <div style={{ position: 'absolute', top: 0, left: 20, right: 20, height: 3, backgroundColor: isLocked ? '#f59e0b' : '#93c5fd', borderRadius: '0 0 2px 2px', opacity: 0.8 }} />
        <div style={{ position: 'absolute', left: 14, top: 12, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <div style={{ width: 14, height: 8, backgroundColor: '#fef08a', border: '1px solid #facc15', borderRadius: '4px 4px 0 0' }} />
          <div style={{ width: 2, height: 14, backgroundColor: '#94a3b8' }} />
          <div style={{ width: 10, height: 3, backgroundColor: '#64748b', borderRadius: 2 }} />
        </div>
        <div
          style={{
            position: 'absolute',
            top: 10,
            width: Math.min(156, zone.width - 104),
            height: 22,
            border: isLocked ? '1.5px solid #f59e0b' : '1.5px solid #93c5fd',
            borderRadius: 6,
            backgroundColor: isLocked ? '#fffbeb' : '#ffffff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
            fontSize: 11,
            color: isLocked ? '#b45309' : '#2563eb',
            fontWeight: 700,
            boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          }}
        >
          <span>{isLocked ? '🔒' : '🖥️'}</span>
          <span>{zone.name}</span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, marginTop: 18, marginBottom: 8 }}>
          <div style={{ display: 'flex', gap: 14 }}>
            {Array.from({ length: numChairs }).map((_, i) => (
              <div key={i} style={{ width: 20, height: 16, border: '1.5px solid #bfdbfe', borderRadius: '50% 50% 4px 4px', backgroundColor: '#eff6ff' }} />
            ))}
          </div>
          <div
            style={{
              width: tableWidth,
              height: tableHeight,
              border: '1.5px solid #93c5fd',
              borderRadius: 14,
              backgroundColor: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-around',
              padding: '0 16px',
              boxShadow: '0 2px 8px rgba(147, 197, 253, 0.3)',
            }}
          >
            {isWarRoom ? (
              <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', alignItems: 'center', width: '100%', height: '100%', padding: '12px 4px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-around', width: '100%' }}>
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div key={`t${i}`} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                      <div style={{ width: 24, height: 15, border: '1px solid #93c5fd', backgroundColor: '#dbeafe', borderRadius: 2 }} />
                      <div style={{ width: 20, height: 3, backgroundColor: '#bfdbfe', borderRadius: 1 }} />
                    </div>
                  ))}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                  <div style={{ width: 14, height: 14, borderRadius: '50%', backgroundColor: '#86efac', border: '1.5px solid #22c55e' }} />
                  <span style={{ fontSize: 9, fontWeight: 800, letterSpacing: 1, color: '#64748b' }}>CONFERENCE</span>
                  <div style={{ width: 14, height: 14, borderRadius: '50%', backgroundColor: '#86efac', border: '1.5px solid #22c55e' }} />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-around', width: '100%' }}>
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div key={`b${i}`} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                      <div style={{ width: 20, height: 3, backgroundColor: '#bfdbfe', borderRadius: 1 }} />
                      <div style={{ width: 24, height: 15, border: '1px solid #cbd5e1', backgroundColor: '#f8fafc', borderRadius: 2 }} />
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  <div style={{ width: 18, height: 12, border: '1px solid #93c5fd', backgroundColor: '#dbeafe', borderRadius: 2 }} />
                  <div style={{ width: 22, height: 3, backgroundColor: '#bfdbfe', borderRadius: 1 }} />
                </div>
                <div style={{ width: 14, height: 14, borderRadius: '50%', backgroundColor: '#86efac', border: '1.5px solid #22c55e' }} />
                <div style={{ width: 16, height: 12, border: '1px solid #cbd5e1', backgroundColor: '#f8fafc', borderRadius: 2 }} />
              </>
            )}
          </div>
          <div style={{ display: 'flex', gap: 14 }}>
            {Array.from({ length: numChairs }).map((_, i) => (
              <div key={i} style={{ width: 20, height: 16, border: '1.5px solid #bfdbfe', borderRadius: '4px 4px 50% 50%', backgroundColor: '#eff6ff' }} />
            ))}
          </div>
        </div>
        <div style={{ position: 'absolute', right: 14, bottom: 12, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <div style={{ width: 14, height: 14, borderRadius: '50%', backgroundColor: '#86efac', border: '1.5px solid #22c55e' }} />
          <div style={{ width: 10, height: 8, backgroundColor: '#fde68a', border: '1px solid #d97706', borderRadius: '0 0 4px 4px' }} />
        </div>
        <div
          style={{
            position: 'absolute',
            left: 10,
            bottom: 8,
            backgroundColor: '#0f172a',
            color: '#ffffff',
            fontSize: 10,
            fontWeight: 700,
            padding: '2px 8px',
            borderRadius: 4,
            borderLeft: '3px solid #10b981',
            display: 'flex',
            alignItems: 'center',
            gap: 5,
            boxShadow: '0 2px 6px rgba(0,0,0,0.25)',
          }}
        >
          <span>{isWarRoom ? '👥' : '🚪'}</span>
          <span>{zone.name}</span>
        </div>
      </div>
    )
  }

  if (zone.type === 'reception') {
    return (
      <div
        onClick={(e) => {
          e.stopPropagation()
          onSelect(zone)
        }}
        style={{
          position: 'absolute',
          left: zone.x,
          top: zone.y,
          width: zone.width,
          height: zone.height,
          border: isCurrentZone ? '2px solid #2563eb' : '1.5px dashed #cbd5e1',
          borderRadius: 16,
          backgroundColor: isCurrentZone ? 'rgba(37, 99, 235, 0.05)' : 'rgba(248, 250, 252, 0.5)',
          cursor: 'pointer',
          transition: 'all 0.2s ease',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-around',
          padding: '10px 18px',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <div
            style={{
              width: 80,
              height: 38,
              border: '1.5px solid #94a3b8',
              borderRadius: 6,
              backgroundColor: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              boxShadow: '0 2px 6px rgba(0,0,0,0.06)',
            }}
          >
            <span style={{ fontSize: 13 }}>🛎️</span>
            <div style={{ width: 18, height: 12, border: '1px solid #93c5fd', backgroundColor: '#dbeafe', borderRadius: 2 }} />
          </div>
          <div style={{ fontSize: 9, fontWeight: 700, color: '#64748b', marginTop: 4 }}>FRONT DESK</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
          <div
            style={{
              width: 170,
              height: 52,
              border: '1.5px solid #d97706',
              borderRadius: 10,
              backgroundColor: '#fef3c7',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '0 8px',
              boxShadow: '0 4px 10px rgba(217, 119, 6, 0.15)',
            }}
          >
            <div style={{ width: 14, height: '80%', backgroundColor: '#fde68a', border: '1px solid #f59e0b', borderRadius: 4 }} />
            <div style={{ flex: 1, height: '80%', margin: '0 6px', display: 'flex', gap: 4 }}>
              <div style={{ flex: 1, backgroundColor: '#ffffff', border: '1px solid #fcd34d', borderRadius: 4 }} />
              <div style={{ flex: 1, backgroundColor: '#ffffff', border: '1px solid #fcd34d', borderRadius: 4 }} />
              <div style={{ flex: 1, backgroundColor: '#ffffff', border: '1px solid #fcd34d', borderRadius: 4 }} />
            </div>
            <div style={{ width: 14, height: '80%', backgroundColor: '#fde68a', border: '1px solid #f59e0b', borderRadius: 4 }} />
          </div>
          <div style={{ width: 100, height: 22, border: '1.5px solid #93c5fd', borderRadius: 6, backgroundColor: '#eff6ff', boxShadow: '0 1px 4px rgba(147, 197, 253, 0.3)' }} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <div style={{ width: 26, height: 26, borderRadius: '50%', backgroundColor: '#dcfce7', border: '2px solid #16a34a', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, boxShadow: '0 2px 6px rgba(22, 163, 74, 0.25)' }}>
            🌿
          </div>
          <div style={{ width: 6, height: 10, backgroundColor: '#78350f' }} />
          <div style={{ width: 18, height: 12, backgroundColor: '#fed7aa', border: '1px solid #ea580c', borderRadius: '0 0 4px 4px' }} />
        </div>
        <div
          style={{
            position: 'absolute',
            left: 12,
            bottom: 8,
            backgroundColor: '#0f172a',
            color: '#ffffff',
            fontSize: 10,
            fontWeight: 700,
            padding: '2px 8px',
            borderRadius: 4,
            borderLeft: '3px solid #10b981',
            display: 'flex',
            alignItems: 'center',
            gap: 5,
            boxShadow: '0 2px 6px rgba(0,0,0,0.25)',
          }}
        >
          <span>🛎️</span>
          <span>{zone.name}</span>
        </div>
      </div>
    )
  }

  return (
    <div
      onClick={(e) => {
        e.stopPropagation()
        onSelect(zone)
      }}
      title={`Click to sit at ${zone.name}`}
      style={{
        position: 'absolute',
        left: zone.x,
        top: zone.y,
        width: zone.width,
        height: zone.height,
        cursor: 'pointer',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        transition: 'all 0.2s ease',
      }}
    >
      <div
        style={{
          width: zone.width - 4,
          height: 32,
          border: isCurrentZone ? '2px solid #2563eb' : '1.5px solid #bfdbfe',
          borderRadius: 6,
          backgroundColor: isCurrentZone ? '#eff6ff' : '#ffffff',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          position: 'relative',
          boxShadow: isCurrentZone ? '0 0 10px rgba(37, 99, 235, 0.25)' : '0 1px 3px rgba(0,0,0,0.04)',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <div style={{ width: 22, height: 13, border: '1.5px solid #93c5fd', backgroundColor: '#ffffff', borderRadius: 2 }} />
          <div style={{ width: 8, height: 2, backgroundColor: '#cbd5e1' }} />
        </div>
        {(zone.id === 'desk-1' || zone.id === 'desk-5' || zone.id === 'desk-26' || zone.id === 'desk-30') && (
          <div style={{ position: 'absolute', left: 3, top: 3, width: 8, height: 8, borderRadius: '50%', backgroundColor: '#86efac', border: '1px solid #22c55e' }} />
        )}
      </div>
      <div style={{ width: 22, height: 18, border: '1.5px solid #bfdbfe', borderRadius: '50% 50% 4px 4px', backgroundColor: '#eff6ff', marginTop: -4, zIndex: 1 }} />
      <div
        style={{
          marginTop: 2,
          backgroundColor: '#0f172a',
          color: '#ffffff',
          fontSize: 8,
          fontWeight: 700,
          padding: '1px 5px',
          borderRadius: 3,
          borderLeft: '2px solid #10b981',
          boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
          whiteSpace: 'nowrap',
          zIndex: 2,
        }}
      >
        {zone.name}
      </div>
    </div>
  )
}
