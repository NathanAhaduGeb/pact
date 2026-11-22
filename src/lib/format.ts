import type { Commitment, StakeKind } from './types';

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// "9:00pm" from a Date.
export function clock(d: Date): string {
  let h = d.getHours();
  const m = d.getMinutes();
  const suffix = h >= 12 ? 'pm' : 'am';
  h = h % 12 || 12;
  return `${h}:${String(m).padStart(2, '0')}${suffix}`;
}

// "9:00pm" from "21:00:00".
export function clockFromTime(t: string): string {
  const [h, m] = t.split(':').map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return clock(d);
}

// "6:00 – 8:00pm" (drops the first suffix when both share it).
export function range(startIso: string, endIso: string): string {
  const a = clock(new Date(startIso));
  const b = clock(new Date(endIso));
  if (a.slice(-2) === b.slice(-2)) return `${a.slice(0, -2)} – ${b}`;
  return `${a} – ${b}`;
}

// "1:12" hours:minutes left, or "12m".
export function countdown(ms: number): string {
  const total = Math.max(0, Math.round(ms / 60000));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}` : `${m}m`;
}

export function money(cents: number, opts: { sign?: boolean } = {}): string {
  const abs = Math.abs(cents);
  const s = abs % 100 === 0 ? `$${abs / 100}` : `$${(abs / 100).toFixed(2)}`;
  if (!opts.sign || cents === 0) return s;
  return cents < 0 ? `−${s}` : `+${s}`;
}

export function longDate(d: Date): string {
  return `${DAY_NAMES[(d.getDay() + 6) % 7]} ${d.getDate()} ${LONG_MONTHS[d.getMonth()]}`;
}

export function shortDate(d: Date): string {
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

// Local calendar date as "YYYY-MM-DD".
export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function dayLabel(iso: string): string {
  const today = isoDate(new Date());
  const y = new Date();
  y.setDate(y.getDate() - 1);
  if (iso.slice(0, 10) === today) return 'Today';
  if (iso.slice(0, 10) === isoDate(y)) return 'Yesterday';
  return shortDate(new Date(iso));
}

// Repeat days are ISO weekdays: 1 = Monday ... 7 = Sunday.
export function repeatLabel(days: number[]): string {
  const set = [...new Set(days)].sort();
  if (set.length === 0) return 'Just once';
  if (set.length === 7) return 'Every day';
  const key = set.join('');
  if (key === '12345') return 'Weekdays';
  if (key === '67') return 'Weekends';
  return set.map((d) => DAY_NAMES[d - 1].slice(0, 3)).join(', ');
}

// Short cadence for list rows: "Every day", "Every night", "Weekdays", "Mon, Wed".
export function cadence(c: Commitment): string | null {
  if (c.repeat_days.length === 0) return null;
  const label = repeatLabel(c.repeat_days);
  const startHour = Number(c.start_time.slice(0, 2));
  if (label === 'Every day' && startHour >= 20) return 'Every night';
  return label;
}

export const stakeOptions: { id: StakeKind; label: string; sub: string }[] = [
  { id: 'none', label: 'Just my word', sub: 'No money' },
  { id: 'solo', label: 'My money', sub: 'I lose it if I miss' },
  { id: 'pot', label: 'Shared pot', sub: 'We both put in' },
  { id: 'duel', label: 'Duel', sub: 'Loser gets a punishment' },
];

// Duels carry no money. The loser does one of these (or something you write).
export const PUNISHMENTS = [
  { id: 'coffee', label: 'Buys coffee', phrase: 'buys the other a coffee' },
  { id: 'pushups', label: '50 push-ups', phrase: 'does 50 push-ups on video' },
  { id: 'shower', label: 'Cold shower', phrase: 'takes a cold shower' },
  { id: 'custom', label: 'Write your own', phrase: '' },
] as const;

export const CAUSE = process.env.EXPO_PUBLIC_CAUSE_NAME || '[YOUR CHOSEN CAUSE]';

// confirmer: who has to confirm a "kept" (the partner for a pot or duel, the chosen person for My money).
export function stakeRule(kind: StakeKind, cents: number, confirmer: string, punishment = ''): string {
  const m = money(cents);
  switch (kind) {
    case 'none':
      return 'No money on it. Just your word, and the people who see it.';
    case 'solo':
      return `You put in ${m}. Kept: nothing is charged. Missed: it goes to ${CAUSE}. ${confirmer} confirms you did it before it counts.`;
    case 'pot':
      return `You and ${confirmer} each put in ${m}. Kept: you both get it back. Missed: you both lose it to ${CAUSE}. ${confirmer} confirms you did it before it counts.`;
    case 'duel':
      return `You and ${confirmer} both do it, and each of you confirms the other did. Whoever misses ${punishment || 'does the punishment'}. No money changes hands.`;
  }
}

export function refundLine(confirmer: string): string {
  return `ledger never keeps any of this money. Made a mistake? ${confirmer} can correct it within 24 hours and you’re refunded.`;
}

export function stakeShort(kind: StakeKind, cents: number): string {
  switch (kind) {
    case 'none':
      return 'Just my word';
    case 'solo':
      return `${money(cents)} · my money`;
    case 'pot':
      return `${money(cents * 2)} pot (${money(cents)} each)`;
    case 'duel':
      return 'Duel';
  }
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '·';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

export function joinNames(names: string[]): string {
  if (names.length === 0) return 'Only you';
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]} +${names.length - 1}`;
}
