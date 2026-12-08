/** Friendly names for the process names the desktop app reports (e.g. "msedge" → "Microsoft Edge"). */
const FRIENDLY: Record<string, string> = {
  chrome: 'Google Chrome',
  msedge: 'Microsoft Edge',
  firefox: 'Firefox',
  brave: 'Brave',
  opera: 'Opera',
  opera_gx: 'Opera GX',
  explorer: 'File Explorer',
  winword: 'Microsoft Word',
  excel: 'Microsoft Excel',
  powerpnt: 'Microsoft PowerPoint',
  outlook: 'Microsoft Outlook',
  'ms-teams': 'Microsoft Teams',
  teams: 'Microsoft Teams',
  code: 'Visual Studio Code',
  devenv: 'Visual Studio',
}

export function appDisplayName(name: string | null | undefined): string {
  if (!name) return 'Unknown'
  const key = name.trim().toLowerCase().replace(/\.exe$/, '')
  return FRIENDLY[key] ?? name
}
