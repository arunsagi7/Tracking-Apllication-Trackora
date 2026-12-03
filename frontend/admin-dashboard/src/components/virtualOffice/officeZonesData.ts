export interface OfficeZone {
  id: string
  name: string
  x: number
  y: number
  width: number
  height: number
  type: 'cabin' | 'reception' | 'desk'
}

export const OFFICE_ZONES: OfficeZone[] = [
  { id: 'cabin-2', name: 'Cabin 2', x: 80, y: 60, width: 380, height: 230, type: 'cabin' },
  { id: 'cabin-3', name: 'Cabin 3', x: 500, y: 60, width: 400, height: 220, type: 'cabin' },
  { id: 'war-room', name: 'War Room', x: 940, y: 60, width: 370, height: 390, type: 'cabin' },
  { id: 'cabin-1', name: 'Cabin 1', x: 80, y: 320, width: 380, height: 240, type: 'cabin' },
  { id: 'cabin-4', name: 'Cabin 4', x: 960, y: 480, width: 350, height: 185, type: 'cabin' },
  { id: 'cabin-5', name: 'Cabin 5', x: 960, y: 690, width: 350, height: 185, type: 'cabin' },
  { id: 'reception', name: 'Reception Area', x: 80, y: 590, width: 380, height: 270, type: 'reception' },
  { id: 'desk-1', name: 'Desk 1', x: 500, y: 315, width: 72, height: 50, type: 'desk' },
  { id: 'desk-2', name: 'Desk 2', x: 585, y: 315, width: 72, height: 50, type: 'desk' },
  { id: 'desk-3', name: 'Desk 3', x: 670, y: 315, width: 72, height: 50, type: 'desk' },
  { id: 'desk-4', name: 'Desk 4', x: 755, y: 315, width: 72, height: 50, type: 'desk' },
  { id: 'desk-5', name: 'Desk 5', x: 840, y: 315, width: 72, height: 50, type: 'desk' },
  { id: 'desk-6', name: 'Desk 6', x: 500, y: 415, width: 72, height: 50, type: 'desk' },
  { id: 'desk-7', name: 'Desk 7', x: 585, y: 415, width: 72, height: 50, type: 'desk' },
  { id: 'desk-8', name: 'Desk 8', x: 670, y: 415, width: 72, height: 50, type: 'desk' },
  { id: 'desk-9', name: 'Desk 9', x: 755, y: 415, width: 72, height: 50, type: 'desk' },
  { id: 'desk-10', name: 'Desk 10', x: 840, y: 415, width: 72, height: 50, type: 'desk' },
  { id: 'desk-11', name: 'Desk 11', x: 500, y: 515, width: 72, height: 50, type: 'desk' },
  { id: 'desk-12', name: 'Desk 12', x: 585, y: 515, width: 72, height: 50, type: 'desk' },
  { id: 'desk-13', name: 'Desk 13', x: 670, y: 515, width: 72, height: 50, type: 'desk' },
  { id: 'desk-14', name: 'Desk 14', x: 755, y: 515, width: 72, height: 50, type: 'desk' },
  { id: 'desk-15', name: 'Desk 15', x: 840, y: 515, width: 72, height: 50, type: 'desk' },
  { id: 'desk-16', name: 'Desk 16', x: 500, y: 615, width: 72, height: 50, type: 'desk' },
  { id: 'desk-17', name: 'Desk 17', x: 585, y: 615, width: 72, height: 50, type: 'desk' },
  { id: 'desk-18', name: 'Desk 18', x: 670, y: 615, width: 72, height: 50, type: 'desk' },
  { id: 'desk-19', name: 'Desk 19', x: 755, y: 615, width: 72, height: 50, type: 'desk' },
  { id: 'desk-20', name: 'Desk 20', x: 840, y: 615, width: 72, height: 50, type: 'desk' },
  { id: 'desk-21', name: 'Desk 21', x: 500, y: 715, width: 72, height: 50, type: 'desk' },
  { id: 'desk-22', name: 'Desk 22', x: 585, y: 715, width: 72, height: 50, type: 'desk' },
  { id: 'desk-23', name: 'Desk 23', x: 670, y: 715, width: 72, height: 50, type: 'desk' },
  { id: 'desk-24', name: 'Desk 24', x: 755, y: 715, width: 72, height: 50, type: 'desk' },
  { id: 'desk-25', name: 'Desk 25', x: 840, y: 715, width: 72, height: 50, type: 'desk' },
  { id: 'desk-26', name: 'Desk 26', x: 500, y: 815, width: 72, height: 50, type: 'desk' },
  { id: 'desk-27', name: 'Desk 27', x: 585, y: 815, width: 72, height: 50, type: 'desk' },
  { id: 'desk-28', name: 'Desk 28', x: 670, y: 815, width: 72, height: 50, type: 'desk' },
  { id: 'desk-29', name: 'Desk 29', x: 755, y: 815, width: 72, height: 50, type: 'desk' },
  { id: 'desk-30', name: 'Desk 30', x: 840, y: 815, width: 72, height: 50, type: 'desk' },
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
