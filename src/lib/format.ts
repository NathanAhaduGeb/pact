import { MONEY_ON } from './flags';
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

// "2026-12-04" -> that day at local midnight (new Date("2026-12-04") would be UTC midnight).
export function fromIso(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

// Local calendar date as "YYYY-MM-DD".
export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// "Today" / "Yesterday" / "3 Dec" for a timestamp, by the phone's calendar (not the UTC date in the string).
export function dayLabel(iso: string): string {
  const day = isoDate(new Date(iso));
  const y = new Date();
  y.setDate(y.getDate() - 1);
  if (day === isoDate(new Date())) return 'Today';
  if (day === isoDate(y)) return 'Yesterday';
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

const allStakeOptions: { id: StakeKind; label: string; sub: string }[] = [
  { id: 'none', label: 'Just my word', sub: 'No money' },
  { id: 'solo', label: 'My money', sub: 'I lose it if I miss' },
  { id: 'pot', label: 'Shared pot', sub: 'We both put in' },
  { id: 'duel', label: 'Duel', sub: 'Compete with a friend' },
];

export const stakeOptions = allStakeOptions.filter((o) => MONEY_ON || (o.id !== 'solo' && o.id !== 'pot'));

// Duels carry no money. Two ways to win, and optionally something riding on it.
export type DuelMode = 'task' | 'count';
export type DuelSide = 'winner' | 'loser';
export interface DuelSpec {
  mode: DuelMode;
  unit: string; // counter duels: what you count, plural ("eggs")
  side: DuelSide | null; // who gets something, or nothing riding on it
  terms: string; // what they get
}

export const DUEL_MODES: { id: DuelMode; label: string; sub: string }[] = [
  { id: 'count', label: 'Most wins', sub: 'Count it up, like eggs eaten' },
  { id: 'task', label: 'Get it done', sub: 'Whoever skips it loses' },
];
export const DUEL_UNITS = ['eggs', 'push-ups', 'pages', 'laps'];
export const WINNER_GETS = ['Coffee', 'Dinner', 'Bragging rights'];
export const LOSER_GETS = ['50 push-ups', 'A cold shower', 'The coffee bill'];

// "7 eggs", "1 egg".
export function amount(n: number, unit: string | null | undefined): string {
  const u = unit ?? '';
  return `${n} ${n === 1 && u.endsWith('s') ? u.slice(0, -1) : u}`.trim();
}

// "Winner gets: dinner" / "Loser gets: 50 push-ups" / null when nothing's riding on it.
export function duelTerms(side: DuelSide | null | undefined, terms: string | null | undefined): string | null {
  if (!side || !terms) return null;
  return `${side === 'winner' ? 'Winner' : 'Loser'} gets: ${terms}`;
}

type DuelFields = { duel_mode: DuelMode | null; duel_unit: string | null; duel_side: DuelSide | null; duel_terms: string | null };

export function duelSpec(c: DuelFields): DuelSpec {
  return { mode: c.duel_mode ?? 'task', unit: c.duel_unit ?? '', side: c.duel_side, terms: c.duel_terms ?? '' };
}

// "Most eggs wins" / "Duel".
export function duelShort(c: DuelFields): string {
  return c.duel_mode === 'count' && c.duel_unit ? `Most ${c.duel_unit} wins` : 'Duel';
}

export function duelRule(d: DuelSpec, other: string): string {
  const how = d.mode === 'count'
    ? `You and ${other} each count ${d.unit || 'it'} while it’s on, and each of you confirms the other’s number. Most ${d.unit || 'wins'}${d.unit ? ' wins' : ''}.`
    : `You and ${other} both do it, and each of you confirms the other did. If only one of you does it, they win.`;
  const riding = duelTerms(d.side, d.terms.trim());
  return `${how} ${riding ? `${riding}.` : 'Just for the win.'}`;
}

// What a stake can cost: "$10 each time, up to $70 a week". One that runs once is just "$10".
export function upTo(cents: number, timesAWeek: number): string {
  if (timesAWeek === 0) return money(cents);
  return timesAWeek === 1 ? `${money(cents)} each week` : `${money(cents)} each time, up to ${money(cents * timesAWeek)} a week`;
}

// confirmer: who has to confirm a "kept" (the partner for a pot or duel, the chosen person for My money).
export function stakeRule(kind: StakeKind, cents: number, timesAWeek: number, confirmer: string, duel?: DuelSpec): string {
  const m = money(cents);
  switch (kind) {
    case 'none':
      return 'No money on it. Just your word, and the people who see it.';
    case 'solo':
      return `You put in ${upTo(cents, timesAWeek)}. Missed: you’re charged ${m}. ${confirmer} confirms you did it before it counts.`;
    case 'pot':
      return `You and ${confirmer} each put in ${upTo(cents, timesAWeek)}. Kept: you both get it back. Missed: you both lose it. ${confirmer} confirms you did it before it counts.`;
    case 'duel':
      return duelRule(duel ?? { mode: 'task', unit: '', side: null, terms: '' }, confirmer);
  }
}

// Where the money goes, said plainly, plus the way back if a miss was marked by mistake.
export function refundLine(confirmer: string): string {
  return `Made a mistake? ${confirmer} can correct it within 24 hours for a full refund.`;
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

// Who sees a commitment, as short labels: circles by name, people by first name.
export function audience(viewers: string[], circles: (string | { name: string })[] = []): string[] {
  return [...circles.map((c) => (typeof c === 'string' ? c : c.name)), ...viewers.map(firstName)];
}

export function joinNames(names: string[]): string {
  if (names.length === 0) return 'Only you';
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]} +${names.length - 1}`;
}
