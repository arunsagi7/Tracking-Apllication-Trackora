export interface OfficeZone {
  id: string
  name: string
  x: number
  y: number
  width: number
  height: number
  type: 'cabin' | 'reception' | 'desk'
}

export const FLOOR_WIDTH = 1360
export const FLOOR_HEIGHT = 880

const DESK_XS = [462, 554, 646, 738, 830]
const DESK_YS = [294, 386, 478, 570, 662, 754]

const DESK_ZONES: OfficeZone[] = DESK_YS.flatMap((y, row) =>
  DESK_XS.map((x, col) => {
    const num = row * 5 + col + 1
    return {
      id: `desk-${num}`,
      name: `Desk ${num}`,
      x,
      y,
      width: 74,
      height: 64,
      type: 'desk' as const,
    }
  }),
)

export const OFFICE_ZONES: OfficeZone[] = [
  // Left Column (x: 50..420)
  { id: 'cabin-2', name: 'Cabin 2', x: 50, y: 44, width: 370, height: 240, type: 'cabin' },
  { id: 'cabin-1', name: 'Cabin 1', x: 50, y: 308, width: 370, height: 240, type: 'cabin' },
  { id: 'reception', name: 'Reception Area', x: 50, y: 572, width: 370, height: 264, type: 'reception' },

  // Center Column (x: 455..905)
  { id: 'cabin-3', name: 'Cabin 3', x: 455, y: 44, width: 450, height: 224, type: 'cabin' },
  ...DESK_ZONES,

  // Right Column (x: 940..1310)
  { id: 'war-room', name: 'War Room', x: 940, y: 44, width: 370, height: 344, type: 'cabin' },
  { id: 'cabin-4', name: 'Cabin 4', x: 940, y: 412, width: 370, height: 200, type: 'cabin' },
  { id: 'cabin-5', name: 'Cabin 5', x: 940, y: 636, width: 370, height: 200, type: 'cabin' },
]

export const SIDEBAR_ROOMS = [
  { name: 'Cabin 1', icon: '🚪', id: 'cabin-1' },
  { name: 'Cabin 2', icon: '🚪', id: 'cabin-2' },
  { name: 'Cabin 3', icon: '🚪', id: 'cabin-3' },
  { name: 'Cabin 4', icon: '🚪', id: 'cabin-4' },
  { name: 'Cabin 5', icon: '🚪', id: 'cabin-5' },
  { name: 'War Room', icon: '👥', id: 'war-room' },
  { name: 'Reception Area', icon: '🛎️', id: 'reception' },
]
