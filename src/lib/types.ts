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
  payouts_enabled: boolean;
}

export interface Commitment {
  id: string;
  owner: string;
  title: string;
  start_time: string; // "21:00:00"
  end_time: string;
  repeat_days: number[]; // ISO weekday 1 = Monday ... 7 = Sunday; empty = once
  once_date: string | null;
  stake_kind: StakeKind;
  stake_cents: number;
  stake_partner: string | null;
  stake_status: StakeStatus;
  verifier: string | null; // who confirms "kept" for My money
  punishment: string | null; // what the loser of a duel does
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
  recipient_kind: 'winner' | 'cause' | null;
  recipient_user: string | null;
  payable_after: string | null;
  transfer_status: 'none' | 'pending' | 'paid' | 'blocked';
}

export interface ActivityItem {
  id: string;
  recipient: string;
  actor: string | null;
  kind: 'kept' | 'missed' | 'moved' | 'new' | 'msg' | 'badge' | 'money' | 'stake_invite' | 'stake_reply' | 'confirm_request' | 'confirmed' | 'disputed' | 'punishment';
  occurrence_id: string | null;
  commitment_id: string | null;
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
  money_cents: number; // net this month: positive = won back / received, negative = lost
}

// A row on Today: one occurrence I take part in, with everything the UI needs.
export interface TodayItem {
  occurrence: Occurrence;
  commitment: Commitment;
  mine: Participant;
  viewers: string[]; // viewer display names
  opponent: string | null; // duel opponent display name
  stakeHeld: boolean;
}
