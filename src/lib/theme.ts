// Design tokens, taken from the pact canvas designs.
export const color = {
  paper: '#FAF8F4',
  card: '#FFFFFF',
  ink: '#111111',
  // Filled controls and marks: primary buttons, selected chips and days, progress, round action
  // buttons. A muted blue-grey with a touch of sand (4.1:1 against paper text). Sign-in and
  // card/bank use ink instead.
  solid: '#6C7C87',
  // The active Home, People and Ledger tab icons keep the original taupe.
  tab: '#6E6258',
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
  // The one accent: deep gold. Live states only (live rings and dots, the flashing time).
  accent: '#8C6A1F',
  accentHalo: 'rgba(140,106,31,0.18)',
  // The story ring round a friend who's on something right now: gold through amber to rose.
  story: ['#E3B34C', '#D2742F', '#B23F5E'] as const,
  // Values on the right of detail lists (When, On it, Moves left...).
  brown: '#7D6D60',
  // Message text: a deep taupe, calmer than ink (11.6:1 on paper).
  messageInk: '#3A342F',
  danger: '#8C3B32',
  dangerTint: 'rgba(140,59,50,0.05)', // error panels: a light wash...
  dangerLine: 'rgba(140,59,50,0.16)', // ...with a hairline edge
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

// The phone's own font: SF Pro on iPhone, Roboto on Android. Spread into a text style.
export const font = {
  regular: { fontWeight: '400' },
  medium: { fontWeight: '500' },
  semibold: { fontWeight: '600' },
} as const;

// The big page headings (Today, People, Ledger, Activity): Raleway SemiBold, loaded in app/_layout.tsx.
// Weight back to normal so the phone doesn't fake-bolden the one face it has.
export const headingFont = { fontFamily: 'Raleway_600SemiBold', fontWeight: '400' } as const;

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
