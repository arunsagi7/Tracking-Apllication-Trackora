export interface CardPalette {
  name: string
  gradient: string
  accent: string
  lightBg: string
  border: string
  chipBg: string
  chipText: string
}

/** Exact HRMS_BillionMedia_Frontend CARD_PALETTES rooted in #D14E9A raspberry orchid. */
export const HRMS_CARD_PALETTES: CardPalette[] = [
  {
    name: 'tech',
    gradient: 'linear-gradient(135deg, #DE5EA8 0%, #D14E9A 60%, #B83681 100%)',
    accent: '#D14E9A',
    lightBg: 'rgba(209, 78, 154, 0.08)',
    border: '#FBCFE8',
    chipBg: '#FDF2F8',
    chipText: '#B83681',
  },
  {
    name: 'campaign',
    gradient: 'linear-gradient(135deg, #9370DB 0%, #A488E4 60%, #BAA2EB 100%)',
    accent: '#9370DB',
    lightBg: 'rgba(147, 112, 219, 0.08)',
    border: '#DDD6FE',
    chipBg: '#F5F3FF',
    chipText: '#6D28D9',
  },
  {
    name: 'design',
    gradient: 'linear-gradient(135deg, #4A90E2 0%, #68A4E9 60%, #8CB9F0 100%)',
    accent: '#4A90E2',
    lightBg: 'rgba(74, 144, 226, 0.08)',
    border: '#BAE6FD',
    chipBg: '#F0F9FF',
    chipText: '#0369A1',
  },
  {
    name: 'marketing',
    gradient: 'linear-gradient(135deg, #38A169 0%, #48BB78 60%, #68D391 100%)',
    accent: '#38A169',
    lightBg: 'rgba(56, 161, 105, 0.08)',
    border: '#A7F3D0',
    chipBg: '#F0FDF4',
    chipText: '#047857',
  },
  {
    name: 'sales',
    gradient: 'linear-gradient(135deg, #DD6B20 0%, #ED8936 60%, #F6AD55 100%)',
    accent: '#ED8936',
    lightBg: 'rgba(237, 137, 54, 0.08)',
    border: '#FED7AA',
    chipBg: '#FFF7ED',
    chipText: '#C2410C',
  },
  {
    name: 'operations',
    gradient: 'linear-gradient(135deg, #9B1C38 0%, #B82548 60%, #CF3D60 100%)',
    accent: '#B82548',
    lightBg: 'rgba(184, 37, 72, 0.08)',
    border: '#FECDD3',
    chipBg: '#FFF1F2',
    chipText: '#9F1239',
  },
  {
    name: 'finance',
    gradient: 'linear-gradient(135deg, #319795 0%, #38B2AC 60%, #4FD1C5 100%)',
    accent: '#319795',
    lightBg: 'rgba(49, 151, 149, 0.08)',
    border: '#99F6E4',
    chipBg: '#F0FDFA',
    chipText: '#0F766E',
  },
  {
    name: 'product',
    gradient: 'linear-gradient(135deg, #D53F8C 0%, #ED64A6 60%, #F687B3 100%)',
    accent: '#D53F8C',
    lightBg: 'rgba(213, 63, 140, 0.08)',
    border: '#FBCFE8',
    chipBg: '#FDF2F8',
    chipText: '#BE185D',
  },
]

export const HRMS_COLORS = {
  accent: '#D14E9A',
  accentDark: '#B83681',
  accentSoft: 'rgba(209, 78, 154, 0.08)',
  bgPage: '#F8F9FA',
  sbBorder: '#F3E8EE',
  border: '#EAECEF',
  textPrimary: '#1F2937',
  textSecondary: '#6B7280',
  textMuted: '#9CA3AF',
} as const
