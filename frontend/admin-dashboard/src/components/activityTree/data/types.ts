/**
 * Trackora activity data contracts.
 *
 * The 3D tree only consumes `ActivitySnapshot`. Anything that produces one
 * (sample generator, REST API, websocket) can drive the visualisation.
 */

/** Where a snapshot came from. The UI always labels non-live data. */
export type DataSource = 'sample' | 'live'

export type ProductivityClass = 'productive' | 'neutral' | 'unproductive'
export type AppStatus = 'active' | 'inactive'
export type PresenceStatus = 'online' | 'away' | 'offline'

export interface Employee {
  id: string
  name: string
  designation: string
  status: PresenceStatus
  /** Optional photo URL. When missing, initials are rendered. */
  photoUrl?: string
  department?: string
}

export interface TimelineSegment {
  /** 24h clock, e.g. "09:30" */
  start: string
  end: string
  state: 'active' | 'idle'
}

export interface BrowserTab {
  title: string
  domain: string
  duration: string
}

/** Raw application record, matching the Trackora JSON contract. */
export interface ApplicationActivity {
  id: string
  name: string
  /** Human duration string, e.g. "2h 36m" */
  usage: string
  category: string
  status: AppStatus
  /** URL to an official logo (svg/png). Takes priority over `iconSlug`. */
  logo?: string
  /** simple-icons slug fallback, e.g. "googlechrome". */
  iconSlug?: string
  /** Brand colour used for monogram fallback and accents. */
  brandColor?: string
  /** Short text used when no logo is available. */
  monogram?: string
  productivity: ProductivityClass
  activeDuration?: string
  idleDuration?: string
  sessions?: number
  timeline?: TimelineSegment[]
  /** Only populated when the employee/org has authorised tab capture. */
  browserTabs?: BrowserTab[]
  tabsAuthorized?: boolean
}

export interface ActivitySnapshot {
  source: DataSource
  /** ISO timestamp the snapshot was produced. */
  generatedAt: string
  /** ISO date (yyyy-mm-dd) the activity refers to. */
  date: string
  employee: Employee
  applications: ApplicationActivity[]
  /** Hourly productivity %, oldest first (optional). */
  productivityTrend?: number[]
  /** Change vs previous day in percentage points (optional). */
  productivityDelta?: number
  /**
   * Server-computed day summary (optional). When present the dashboard shows these
   * figures instead of deriving them from per-app usage (apps can overlap in time,
   * so tracked time is usually less than the sum of app durations).
   */
  summary?: {
    trackedTime?: string
    productivity?: number
    split?: { category: string; percent: number; color?: string }[]
  }
}
