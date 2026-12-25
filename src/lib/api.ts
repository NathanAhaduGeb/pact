// Typed wrappers around the database read models (see supabase/migrations).
import { supabase } from './supabase';
import { must } from './useLoad';
import type { Commitment, Occurrence, Participant, StakeKind, Stats } from './types';
import type { Tier, Tone } from './theme';

export interface DayItem {
  occurrence: Occurrence;
  commitment: Commitment;
  mine: Participant;
  viewers: string[];
  circles: string[]; // names of circles it's shared with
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
    count: number | null; // counter duels: running count, then the locked-in number
  }[];
  viewers: string[];
  circles: { id: string; name: string }[];
  stakes: {
    id: string;
    payer: string;
    amount_cents: number;
    status: string;
    refundable_until: string | null; // a captured stake can be refunded (by correcting the miss) until then
  }[];
  moves_left: number;
  move_until?: string; // the latest it can be moved to (missing on an older database)
}

export interface HistoryRow {
  occurrence_id: string;
  local_date: string;
  title: string;
  starts_at: string;
  status: 'open' | 'moved' | 'resolved';
  result: 'open' | 'claimed' | 'kept' | 'missed';
  moved_to: string | null;
  stake: { id: string; amount_cents: number; status: string; refundable_until: string | null } | null;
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
  duel_mode: 'task' | 'count' | null;
  duel_unit: string | null;
  duel_side: 'winner' | 'loser' | null;
  duel_terms: string | null;
  count: number | null; // counter duels: the number they locked in
}

export interface CircleSummary {
  id: string;
  name: string;
  owner: string;
  mine: boolean; // I started it
  members: { id: string; display_name: string; tone: Tone }[];
  live: number; // people working on something shared here right now
  shared: number; // active commitments shared here
}

export interface CircleDetail {
  id: string;
  name: string;
  owner: string;
  mine: boolean;
  members: {
    id: string;
    display_name: string;
    tone: Tone;
    is_owner: boolean;
    is_partner: boolean;
    tier: Tier;
    live: string | null;
  }[];
  today: {
    occurrence_id: string;
    title: string;
    owner: string;
    owner_name: string;
    tone: Tone;
    starts_at: string;
    ends_at: string;
    status: 'open' | 'moved' | 'resolved';
    result: 'open' | 'claimed' | 'kept' | 'missed';
  }[];
}

export interface StakeInvite {
  commitment: Commitment;
  owner_name: string;
  owner_tone: Tone;
}

// The fields the commitment form sends to edit-commitment, as stored on a waiting change.
export interface EditChanges {
  title: string;
  start: string; // "21:00"
  end: string;
  repeat: number[];
  once: string | null;
  starts_on: string | null;
  viewers: string[];
  circles: string[];
  stake_kind: StakeKind;
  stake_cents: number;
  stake_partner: string | null;
  verifier: string | null;
  duel_mode: 'task' | 'count' | null;
  duel_unit: string | null;
  duel_side: 'winner' | 'loser' | null;
  duel_terms: string | null;
}

// One message in a friend's or a circle's thread. task_title is set when it replies to a task.
export interface Message {
  id: string;
  sender: string;
  body: string;
  task_title: string | null;
  occurrence_id: string | null;
  created_at: string;
  from: { display_name: string; tone: Tone } | null;
  image_path: string | null; // a photo, in the message-images bucket
  image_url?: string | null; // a link to it for the next hour, added by api.messages (null if that failed)
}

// A task a thread can reply to (thread_tasks): a recent or upcoming run of a commitment both sides see.
export interface ThreadTask {
  occurrence_id: string;
  title: string;
  owner: string;
  owner_name: string;
  starts_at: string;
  ends_at: string;
  result: 'open' | 'claimed' | 'kept' | 'missed' | null;
}

// One circle's week for the Ledger (circle_weeks): members best first, last week's leader, and the
// words that leader set for this week.
export interface CircleWeek {
  id: string;
  name: string;
  week: string; // the Monday it started
  members: { id: string; display_name: string; tone: Tone; kept: number; missed: number }[] | null;
  leader: { id: string; display_name: string; tone: Tone } | null;
  words: string | null;
  can_write: boolean; // I led last week
}

// Which kinds of push someone has turned off (profiles.notify). Missing means on.
export type NotifyPrefs = { reminders?: boolean; messages?: boolean; activity?: boolean };

// A change a partner made inside the 4 hours, waiting for me to approve.
export interface EditRequest {
  id: string;
  commitment_id: string;
  changes: EditChanges;
  created_at: string;
  requester: { display_name: string; tone: Tone } | null;
  commitment: Commitment | null; // as it is now
}

export const api = {
  day: (date: string) => must<DayItem[]>(supabase.rpc('day_items', { p_date: date })),
  partners: () => must<PartnerSummary[]>(supabase.rpc('my_partners')),
  stats: (userId?: string) => must<Stats>(supabase.rpc('user_stats', userId ? { p_user: userId } : {})),
  occurrence: (id: string) => must<OccurrenceDetail | null>(supabase.rpc('occurrence_detail', { p_occurrence: id })),
  // The Ledger's history from a local date on (null: all of it), and whether there's anything older.
  history: (since: string | null) => must<{ rows: HistoryRow[]; older: boolean }>(supabase.rpc('my_history_since', { p_since: since })),
  partnerHistory: (id: string) => must<PartnerHistoryRow[]>(supabase.rpc('partner_history', { p_partner: id, p_days: 14 })),
  stakeInvites: () => must<StakeInvite[]>(supabase.rpc('pending_stake_invites')),
  confirmations: () => must<ConfirmRequest[]>(supabase.rpc('pending_confirmations')),
  circles: () => must<CircleSummary[]>(supabase.rpc('my_circles')),
  circle: (id: string) => must<CircleDetail | null>(supabase.rpc('circle_detail', { p_circle: id })),
  editRequests: (userId: string) =>
    must<EditRequest[]>(
      supabase
        .from('commitment_edits')
        .select('id, commitment_id, changes, created_at, requester:profiles!commitment_edits_requested_by_fkey(display_name, tone), commitment:commitments(*)')
        .eq('approver', userId)
        .eq('status', 'pending')
        .order('created_at'),
    ),
  // Newest first, the last 200. A friend thread is either direction between us; a circle's is everyone's.
  messages: (me: string, withId: string | null, circleId: string | null) => {
    const q = supabase.from('messages').select('id, sender, body, task_title, occurrence_id, created_at, image_path, from:profiles!messages_sender_fkey(display_name, tone)');
    const scoped = circleId
      ? q.eq('circle_id', circleId)
      : q.or(`and(sender.eq.${me},recipient.eq.${withId}),and(sender.eq.${withId},recipient.eq.${me})`);
    return must<Message[]>(scoped.order('created_at', { ascending: false }).limit(200)).then(withPhotoLinks);
  },
  threadTasks: (withId: string | null, circleId: string | null) =>
    must<ThreadTask[]>(supabase.rpc('thread_tasks', { p_with: withId, p_circle: circleId })),
  circleWeeks: () => must<CircleWeek[]>(supabase.rpc('circle_weeks')),
  notifyPrefs: async (userId: string) =>
    (await must<{ notify: NotifyPrefs } | null>(supabase.from('profiles').select('notify').eq('id', userId).maybeSingle()))?.notify ?? {},
  myCommitments: (userId: string) => must<Commitment[]>(supabase.from('commitments').select('*').eq('owner', userId).eq('active', true)),
  // Pots I joined. They aren't on my Today, so Settings is where I can leave one.
  myPots: (userId: string) =>
    must<{ id: string; title: string; stake_cents: number; repeat_days: number[]; from: { display_name: string } | null }[]>(
      supabase
        .from('commitments')
        .select('id, title, stake_cents, repeat_days, from:profiles!commitments_owner_fkey(display_name)')
        .eq('stake_partner', userId).eq('stake_kind', 'pot').eq('stake_status', 'accepted').eq('active', true)
        .order('title'),
    ),
  blocked: () => must<{ id: string; display_name: string }[]>(supabase.rpc('my_blocks')),
  unread: async (userId: string) => {
    const { count } = await supabase
      .from('activity')
      .select('id', { count: 'exact', head: true })
      .eq('recipient', userId)
      .is('read_at', null);
    return count ?? 0;
  },
};

// Photos are private, so each gets a link that works for an hour. Links are kept and reused until
// they're close to running out: a new link is a new address, so the phone would download the photo
// again every time a thread reloads. One failing leaves that photo blank.
const photoLinks = new Map<string, { url: string; until: number }>();
async function withPhotoLinks(rows: Message[]): Promise<Message[]> {
  const paths = [...new Set(rows.flatMap((m) => (m.image_path ? [m.image_path] : [])))];
  if (!paths.length) return rows;
  const fresh = Date.now() + 10 * 60000; // at least 10 minutes left
  const missing = paths.filter((p) => (photoLinks.get(p)?.until ?? 0) < fresh);
  if (missing.length) {
    const { data } = await supabase.storage.from('message-images').createSignedUrls(missing, 3600);
    const until = Date.now() + 3600 * 1000 - 60000;
    for (const d of data ?? []) if (d.path && d.signedUrl) photoLinks.set(d.path, { url: d.signedUrl, until });
  }
  return rows.map((m) => (m.image_path ? { ...m, image_url: photoLinks.get(m.image_path)?.url ?? null } : m));
}
