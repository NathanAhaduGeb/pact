// Design tokens, taken from the ledger canvas designs.
export const color = {
  paper: '#FAF8F4',
  card: '#FFFFFF',
  ink: '#111111',
  grey: '#57514A',
  muted: '#8E877C',
  soft: '#8A857E',
  hairline: '#E2DBD0',
  outline: '#D9D2C6',
  ring: '#C9C1B4',
  track: '#EFEBE4',
  fill: 'rgba(17,17,17,0.06)',
  panel: 'rgba(17,17,17,0.04)',
  scrim: 'rgba(17,17,17,0.32)',
  // The one accent. Live states only ("Happening now", live rings and dots).
  accent: '#7D7246',
  accentHalo: 'rgba(125,114,70,0.18)',
  danger: '#8C3B32',
} as const;

// Badge tiers: the word itself carries the level, whitish grey to black.
export const tierColor = {
  Flaky: '#B4AFA7',
  Steady: '#8A857E',
  Solid: '#55514B',
  Ironclad: '#111111',
} as const;
export type Tier = keyof typeof tierColor;

// Monogram avatar gradients.
export const tones = {
  slate: ['#93A3B8', '#62728A'],
  clay: ['#C99A84', '#9A6650'],
  sage: ['#9DB09A', '#667C68'],
} as const;
export type Tone = keyof typeof tones;

export const font = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
} as const;

export const shadow = {
  card: {
    shadowColor: '#111111',
    shadowOpacity: 0.07,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 10 },
    elevation: 3,
  },
  button: {
    shadowColor: '#111111',
    shadowOpacity: 0.18,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 10 },
    elevation: 6,
  },
  dock: {
    shadowColor: '#111111',
    shadowOpacity: 0.1,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 10 },
    elevation: 8,
  },
} as const;

export const radius = { card: 28, small: 20, field: 18 } as const;
