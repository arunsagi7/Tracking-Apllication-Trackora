const paths: Record<string, string> = {
  overview: 'M3 11.5 12 4l9 7.5M5.5 9.5V20h13V9.5M10 20v-5h4v5',
  tree: 'M12 21v-7m0 0c-4.5 0-7-2.6-7-6.2C5 4.7 8 3 12 3s7 1.7 7 4.8C19 11.4 16.5 14 12 14Zm0-4-3-2.5m3 2.5 3-2.5',
  users: 'M16 19v-1.2a3.8 3.8 0 0 0-3.8-3.8H7.8A3.8 3.8 0 0 0 4 17.8V19M10 10.5a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4ZM20 19v-1.2a3.8 3.8 0 0 0-2.6-3.6M15.5 4.3a3.2 3.2 0 0 1 0 6',
  clock: 'M12 21a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17Zm0-13v4.6l3 1.9M4.5 3.5l-2 2m19-2 2 2',
  chart: 'M5 3.5h10l4 4V20.5H5zM8.5 16.5v-3m3.5 3v-6m3.5 6v-4.5',
  report: 'M6 3.5h8.5l4 4v13H6zM14 3.5V8h4.5M9 12.5h6M9 16h6',
  settings: 'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4ZM19.4 13.5l1.6 1.2-2 3.4-1.9-.7a7.6 7.6 0 0 1-2 1.2L14.8 20.5h-3.6l-.3-1.9a7.6 7.6 0 0 1-2-1.2l-1.9.7-2-3.4 1.6-1.2a7.7 7.7 0 0 1 0-2.6L5 9.7l2-3.4 1.9.7a7.6 7.6 0 0 1 2-1.2l.3-1.9h3.6l.3 1.9a7.6 7.6 0 0 1 2 1.2l1.9-.7 2 3.4-1.6 1.2a7.7 7.7 0 0 1 0 2.6Z',
  calendar: 'M4.5 6.5h15v14h-15zM4.5 10.5h15M8.5 3.5v5M15.5 3.5v5',
  chevron: 'm7 10 5 5 5-5',
  leaf: 'M5 19c0-8 5-13 15-14-1 10-6 15-14 15M5 19l7-7',
}

export function Icon({ name, size = 20 }: { name: keyof typeof paths | string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={paths[name]} />
    </svg>
  )
}
