// Typed wrappers around the database read models (see supabase/migrations).
import { supabase } from './supabase';
import { must } from './useLoad';
import type { Commitment, Occurrence, Participant, Stats } from './types';
import type { Tone } from './theme';

export interface DayItem {
  occurrence: Occurrence;
  commitment: Commitment;
  mine: Participant;
  viewers: string[];
  opponent: string | null;
  owner_name: string;
  stakeHeld: boolean;
}

export interface PartnerSummary {
  id: string;
  display_name: string;
  tone: Tone;
  since: string;
  live: string | null;
  today_open: number;
  today_kept: number;
  sees: string | null;
  stats: Stats;
}

export interface OccurrenceDetail {
  occurrence: Occurrence;
  commitment: Commitment;
  owner_name: string;
  partner_name: string | null;
  verifier_name: string | null;
  participants: {
    user_id: string;
    name: string;
    result: 'open' | 'claimed' | 'kept' | 'missed';
    note: string | null;
    checked_at: string | null;
    confirmed_by: string | null;
    confirmed_at: string | null;
    disputed: boolean;
  }[];
  viewers: string[];
  stakes: {
    id: string;
    payer: string;
    amount_cents: number;
    status: string;
    recipient_kind: 'winner' | 'cause' | null;
    recipient_user: string | null;
    payable_after: string | null;
    transfer_status: string;
  }[];
  moves_left: number;
}

export interface HistoryRow {
  occurrence_id: string;
  local_date: string;
  title: string;
  starts_at: string;
  status: 'open' | 'moved' | 'resolved';
  result: 'open' | 'claimed' | 'kept' | 'missed';
  moved_to: string | null;
  stake: { id: string; amount_cents: number; status: string; recipient_kind: string | null; payable_after: string | null; transfer_status: string } | null;
  won_cents: number;
}

export interface PartnerHistoryRow {
  occurrence_id: string;
  local_date: string;
  title: string;
  starts_at: string;
  ends_at: string;
  status: 'open' | 'moved' | 'resolved';
  result: 'open' | 'claimed' | 'kept' | 'missed';
  note: string | null;
  stake_kind: string;
  stake_cents: number;
  stake_partner: string | null;
}

export interface ConfirmRequest {
  occurrence_id: string;
  user_id: string;
  name: string;
  tone: Tone;
  title: string;
  starts_at: string;
  ends_at: string;
  checked_at: string;
  note: string | null;
  stake_kind: string;
  stake_cents: number;
  punishment: string | null;
}

export interface StakeInvite {
  commitment: Commitment;
  owner_name: string;
  owner_tone: Tone;
}

export const api = {
  day: (date: string) => must<DayItem[]>(supabase.rpc('day_items', { p_date: date })),
  partners: () => must<PartnerSummary[]>(supabase.rpc('my_partners')),
  stats: (userId?: string) => must<Stats>(supabase.rpc('user_stats', userId ? { p_user: userId } : {})),
  occurrence: (id: string) => must<OccurrenceDetail | null>(supabase.rpc('occurrence_detail', { p_occurrence: id })),
  history: () => must<HistoryRow[]>(supabase.rpc('my_history', { p_limit: 40 })),
  partnerHistory: (id: string) => must<PartnerHistoryRow[]>(supabase.rpc('partner_history', { p_partner: id, p_days: 14 })),
  stakeInvites: () => must<StakeInvite[]>(supabase.rpc('pending_stake_invites')),
  confirmations: () => must<ConfirmRequest[]>(supabase.rpc('pending_confirmations')),
  unread: async (userId: string) => {
    const { count } = await supabase
      .from('activity')
      .select('id', { count: 'exact', head: true })
      .eq('recipient', userId)
      .is('read_at', null);
    return count ?? 0;
  },
};
