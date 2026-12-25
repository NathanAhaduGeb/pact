import type { Tier, Tone } from './theme';

export type StakeKind = 'none' | 'solo' | 'pot' | 'duel';
export type StakeStatus = 'none' | 'awaiting' | 'accepted' | 'declined';
export type Result = 'open' | 'claimed' | 'kept' | 'missed';

export interface Profile {
  id: string;
  display_name: string;
  tone: Tone;
  timezone: string;
  has_payment_method: boolean;
  push_enabled: boolean;
  tier: Tier; // badge as of the last settled result
  tier_seen: Tier; // the badge this person has already been shown
}

export interface Commitment {
  id: string;
  owner: string;
  title: string;
  start_time: string; // "21:00:00"
  end_time: string;
  repeat_days: number[]; // ISO weekday 1 = Monday ... 7 = Sunday; empty = once
  once_date: string | null; // a one-off's day
  starts_on: string | null; // a repeating one's first day (null on ones made before dates existed)
  stake_kind: StakeKind;
  stake_cents: number;
  stake_partner: string | null;
  stake_status: StakeStatus;
  invite_version: string;
  verifier: string | null; // who confirms "kept" for My money
  duel_mode: 'task' | 'count' | null; // duels: do it, or most wins
  duel_unit: string | null; // counter duels: what you count ("eggs")
  duel_side: 'winner' | 'loser' | null; // who gets something, if anything's riding on it
  duel_terms: string | null; // what they get
  active: boolean;
}

export interface Occurrence {
  id: string;
  commitment_id: string;
  local_date: string;
  starts_at: string;
  ends_at: string;
  status: 'open' | 'moved' | 'resolved';
  source: 'schedule' | 'move';
}

export interface Participant {
  occurrence_id: string;
  user_id: string;
  result: Result;
  note: string | null;
  checked_at: string | null;
}

export interface Stake {
  id: string;
  occurrence_id: string;
  payer: string;
  amount_cents: number;
  status: 'pending' | 'held' | 'released' | 'captured' | 'refunded' | 'failed' | 'expired';
  refundable_until: string | null; // until then, correcting the miss refunds it
}

export interface ActivityItem {
  id: string;
  recipient: string;
  actor: string | null;
  kind: 'kept' | 'missed' | 'moved' | 'new' | 'msg' | 'badge' | 'money' | 'stake_invite' | 'stake_reply' | 'confirm_request' | 'confirmed' | 'disputed' | 'duel' | 'circle' | 'edited' | 'edit_request' | 'edit_reply';
  occurrence_id: string | null;
  commitment_id: string | null;
  circle_id: string | null;
  title: string | null;
  body: string;
  note: string | null;
  created_at: string;
  read_at: string | null;
}

export interface Stats {
  kept_pct: number | null;
  kept: number;
  missed: number;
  commitments: number;
  streak: number;
  tier: Tier;
  next_tier: Tier | null;
  next_threshold: number | null;
  money_cents: number; // charged for misses this month, as a negative number (0 if none)
  tier_seen: Tier | null; // only for yourself: the badge you've already been shown
}
