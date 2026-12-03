export interface VoProfilePrefs {
  name?: string
  country?: string
  city?: string
  time_zone?: string
  language?: string
  community_groups?: string
  about?: string
  interests?: string
  avatar_seed?: string
  avatar_url?: string
  status_mode?: 'Available' | 'Listening' | 'Away'
  custom_status?: string
}

export interface AvatarPreset {
  id: string
  name: string
  gender: 'female' | 'male'
  seed: string
  url: string
}

export const AVATAR_PRESETS: AvatarPreset[] = [
  { id: 'avatar-1', name: 'Coral Bob', gender: 'female', seed: 'avatar-1', url: '/avatars/avatar-1.png' },
  { id: 'avatar-2', name: 'Sky Blue', gender: 'male', seed: 'avatar-2', url: '/avatars/avatar-2.png' },
  { id: 'avatar-3', name: 'Auburn Long', gender: 'female', seed: 'avatar-3', url: '/avatars/avatar-3.png' },
  { id: 'avatar-4', name: 'Amber Beard', gender: 'male', seed: 'avatar-4', url: '/avatars/avatar-4.png' },
  { id: 'avatar-5', name: 'Dark Bob', gender: 'female', seed: 'avatar-5', url: '/avatars/avatar-5.png' },
  { id: 'avatar-6', name: 'Classic Blue', gender: 'male', seed: 'avatar-6', url: '/avatars/avatar-6.png' },
  { id: 'avatar-8', name: 'Curly Orange', gender: 'male', seed: 'avatar-8', url: '/avatars/avatar-8.png' },
  { id: 'avatar-9', name: 'Platinum Lavender', gender: 'female', seed: 'avatar-9', url: '/avatars/avatar-9.png' },
  { id: 'avatar-10', name: 'Purple Classic', gender: 'male', seed: 'avatar-10', url: '/avatars/avatar-10.png' },
]

const FEMALE_NAMES = [
  'charu', 'charulatha', 'uma', 'swathi', 'swati', 'priya', 'divya', 'anita', 'pooja',
  'deepa', 'kavita', 'kavitha', 'sneha', 'lakshmi', 'sarah', 'sara', 'emma', 'anna',
  'olivia', 'sophia', 'emily', 'mia', 'chloe', 'maya', 'grace', 'lily', 'claire',
  'mary', 'jessica', 'latha', 'devi', 'shree', 'sree', 'kumari', 'amrita', 'aishwarya',
  'meera', 'radha', 'shreya', 'shruthi', 'shruti', 'ananya', 'aarti', 'neha', 'preeti',
  'rashmi', 'sunita', 'geeta', 'rekha', 'bhavana', 'sandhya', 'vidya', 'monica', 'monika',
  'jenny', 'jennifer', 'rachel', 'laura', 'helen', 'rose', 'victoria', 'eva',
  'nisha', 'meena', 'rani', 'revathi', 'kala', 'kamala', 'anusha', 'malathi', 'bhanu',
  'gayathri', 'gayu', 'soundarya', 'pavithra', 'keerthi', 'abirami', 'sharmila', 'janani',
]

const MALE_NAMES = [
  'vishnu', 'jagan', 'alex', 'alexander', 'vinoth', 'kumar', 'vijay', 'rahul', 'ram',
  'arun', 'karthik', 'suresh', 'raj', 'john', 'david', 'michael', 'daniel', 'robert',
  'sam', 'samuel', 'prem', 'manoj', 'pradeep', 'anand', 'dinesh',
]

const FEMALE_ENDINGS = ['tha', 'thi', 'ya', 'na', 'la', 'ka', 'ri', 'ni', 'ee', 'sha']
const MALE_EXCEPTIONS = ['shiva', 'krishna', 'ravi', 'hari', 'muthu', 'bala', 'chandra', 'rama', 'surya', 'joshua', 'luca', 'ezra']

export function isFemaleName(inputName: string): boolean {
  if (!inputName) return false
  const name = inputName.trim().toLowerCase().split(/[\s@._-]+/)[0]
  if (FEMALE_NAMES.some((f) => name.includes(f))) return true
  if (MALE_NAMES.some((m) => name.includes(m))) return false
  if (MALE_EXCEPTIONS.includes(name)) return false
  if (FEMALE_ENDINGS.some((ending) => name.endsWith(ending))) return true
  return name.endsWith('a') && name.length > 3
}

const FEMALE_AVATARS = ['/avatars/avatar-1.png', '/avatars/avatar-3.png', '/avatars/avatar-5.png', '/avatars/avatar-9.png']
const MALE_AVATARS = ['/avatars/avatar-2.png', '/avatars/avatar-4.png', '/avatars/avatar-6.png', '/avatars/avatar-8.png', '/avatars/avatar-10.png']

export function getAvatarUrl(
  subject?: { name?: string; email?: string; avatar_seed?: string; avatar_url?: string } | null,
  customSeed?: string,
): string {
  if (subject?.avatar_url && subject.avatar_url.startsWith('/avatars/') && subject.avatar_url !== '/avatars/avatar-7.png') {
    return subject.avatar_url
  }
  const requestedSeed = customSeed || subject?.avatar_seed
  const preset = AVATAR_PRESETS.find((p) => p.id === requestedSeed || p.seed === requestedSeed || p.url === requestedSeed)
  if (preset) return preset.url

  const rawName = (subject?.name || subject?.email || customSeed || 'Member').trim()
  const clean = rawName.toLowerCase().replace(/[^a-z0-9]/g, '')
  const female = isFemaleName(rawName)
  let hash = 0
  for (let i = 0; i < clean.length; i++) hash = (hash * 31 + clean.charCodeAt(i)) >>> 0

  if (female) {
    if (clean.includes('charulatha')) return '/avatars/avatar-3.png'
    if (clean.includes('charu')) return '/avatars/avatar-1.png'
    if (clean.includes('uma')) return '/avatars/avatar-5.png'
    return FEMALE_AVATARS[hash % FEMALE_AVATARS.length]
  }
  if (clean.includes('vishnu')) return '/avatars/avatar-2.png'
  if (clean.includes('jagan')) return '/avatars/avatar-6.png'
  if (clean.includes('vinoth')) return '/avatars/avatar-4.png'
  return MALE_AVATARS[hash % MALE_AVATARS.length]
}

export function displayNameFromEmail(email?: string | null, fallback = 'You'): string {
  if (!email) return fallback
  const local = email.split('@')[0] ?? fallback
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ') || fallback
}

export function loadVoProfile(userId?: string | null): VoProfilePrefs {
  if (!userId) return {}
  try {
    const raw = localStorage.getItem(`trackora_vo_profile_${userId}`)
    return raw ? (JSON.parse(raw) as VoProfilePrefs) : {}
  } catch {
    return {}
  }
}

export function saveVoProfile(userId: string | undefined, patch: Partial<VoProfilePrefs>): VoProfilePrefs {
  const current = loadVoProfile(userId)
  const next = { ...current, ...patch }
  if (userId) {
    try {
      localStorage.setItem(`trackora_vo_profile_${userId}`, JSON.stringify(next))
    } catch {
      /* ignore storage quota errors */
    }
  }
  return next
}
