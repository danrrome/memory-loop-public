// Палитра повторяет public/styles.css, поэтому мобильный клиент узнаваем.
export const colors = {
  page: '#080916', surface: '#121029', surfaceMuted: '#191633',
  ink: '#f7f4ff', muted: '#aaa4b9', line: 'rgba(196,151,255,0.27)',
  transcription: '#a6d6a0',
  accent: '#74b8ff', accentPressed: '#4b8fdc',
  new: '#74b8ff', learn: '#facc15', review: '#4ade80',
  successSurface: '#173b31', successInk: '#8be0a5', danger: '#fb7185',
} as const;

export const spacing = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 } as const;
export const radius = { control: 12, panel: 20 } as const;
export const typography = {
  title: { fontSize: 30, lineHeight: 38, fontWeight: '700' },
  heading: { fontSize: 21, lineHeight: 29, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400' },
  caption: { fontSize: 13, lineHeight: 20, fontWeight: '400' },
} as const;
